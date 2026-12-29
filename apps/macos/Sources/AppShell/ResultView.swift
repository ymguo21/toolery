import AppContracts
import AppKit
import TooleryCore
import WebKit

/// The page takes the first click even when the panel is not key, so a click
/// into the result acts at once instead of only focusing the panel.
final class ViewWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// `CoreHost`'s side of one result page. Called on the core queue; everything
/// that touches the interface hops to the main thread.
final class WebViewChannel: ViewChannel {
    weak var owner: ResultController?

    func deliver(_ messageJSON: String) {
        // Parsed here, off the main thread: the toolbar shows the parameter values of each snapshot.
        let params = (try? JSONValue.parse(messageJSON))?["snapshot"]?["state"]?["params"]?.objectValue
        DispatchQueue.main.async { [weak owner] in owner?.deliver(messageJSON, params: params) }
    }

    func toolbarChanged(_ toolbarJSON: String) {
        guard let spec = ToolbarSpec.parse(toolbarJSON) else { return }
        DispatchQueue.main.async { [weak owner] in owner?.toolbarChanged(spec) }
    }

    func resized(_ height: Double) {
        DispatchQueue.main.async { [weak owner] in owner?.onHeight(CGFloat(height)) }
    }

    func followUpChanged(_ followUpJSON: String) {
        guard let state = FollowUpState.parse(followUpJSON) else { return }
        DispatchQueue.main.async { [weak owner] in owner?.followUpChanged(state) }
    }
}

/// The result's root view: tells the controller when the panel was resized,
/// so a tall follow-up bar is clamped again to the new height.
private final class ResultContainerView: NSView {
    var onLayout: () -> Void = {}
    override func layout() {
        super.layout()
        onLayout()
    }
}

/// One session's result: the native toolbar and, for a tool with `followUp`,
/// the input bar as the panel's frame, and between them the web view with the
/// tool's view, which draws its zones itself.
final class ResultController: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    let session: String
    let tool: ToolSummary
    let view: NSView = ResultContainerView()
    let channel = WebViewChannel()
    /// The commands the view declared last, for the shell's shortcut handling.
    private(set) var commands: [ToolbarCommand] = []
    var onHeight: (CGFloat) -> Void = { _ in }

    private let core: CoreHost
    private let toolbar: ToolbarView
    private let webView: ViewWebView
    /// The canvas under the page, seen until the page has drawn its own.
    private let canvas = ZoneFill(Zones().canvas)
    /// The input bar at the bottom, for a tool with `followUp`; nil otherwise.
    private let followUpBar: FollowUpBar?
    /// The first follow-up of the panel pins it, so the conversation survives a click elsewhere.
    private var sentFollowUp = false
    private let fields: [String: ParamField]
    /// The colours of the native parts; the page gets the palette in its snapshots.
    var zones = Zones() {
        didSet {
            toolbar.zones = zones
            followUpBar?.zones = zones
            canvas.color = zones.canvas
        }
    }
    /// The page's own address; nothing else may load in the panel.
    private var page: URL?

    init(session: String, tool: ToolSummary, core: CoreHost, schemeHandler: ViewSchemeHandler, networkBlock: WKContentRuleList?, locale: String, onPin: @escaping (Bool) -> Void) {
        self.session = session
        self.tool = tool
        self.core = core
        let strings = Strings(locale: locale)
        let toolTitle = localizedText(tool.name, locale: locale) ?? tool.displayName
        toolbar = ToolbarView(strings: strings, toolTitle: toolTitle, badge: ToolBadge(tool))
        followUpBar = tool.followUp.map { FollowUpBar(declared: $0, strings: strings) }
        fields = Dictionary(uniqueKeysWithValues: tool.params.compactMap { name, spec in
            ParamField.parse(name: name, spec: spec, locale: locale).map { (name, $0) }
        })

        let configuration = WKWebViewConfiguration()
        // Nothing of the views is kept on disk.
        configuration.websiteDataStore = .nonPersistent()
        configuration.setURLSchemeHandler(schemeHandler, forURLScheme: ViewFiles.scheme)
        if let networkBlock { configuration.userContentController.add(networkBlock) }
        webView = ViewWebView(frame: .zero, configuration: configuration)
        super.init()

        channel.owner = self
        configuration.userContentController.add(self, name: "toolery")
        webView.navigationDelegate = self
        // A page is white until it has drawn itself; transparent, it shows the
        // palette's canvas instead. `drawsBackground` is not public API on
        // macOS; through key-value coding it is the one setting for this.
        if webView.responds(to: NSSelectorFromString("_setDrawsBackground:")) || webView.responds(to: NSSelectorFromString("setDrawsBackground:")) {
            webView.setValue(false, forKey: "drawsBackground")
        }

        let width = PanelGeometry.defaultResultSize.width
        let height = PanelGeometry.defaultResultSize.height
        view.frame = NSRect(x: 0, y: 0, width: width, height: height)
        toolbar.frame = NSRect(x: 0, y: height - PanelGeometry.toolbarHeight, width: width, height: PanelGeometry.toolbarHeight)
        toolbar.autoresizingMask = [.width, .minYMargin]
        // The bar, when there is one, takes the bottom; the page fills what is between.
        let barHeight = followUpBar == nil ? 0 : PanelGeometry.followUpBarHeight
        webView.frame = NSRect(x: 0, y: barHeight, width: width, height: height - PanelGeometry.toolbarHeight - barHeight)
        webView.autoresizingMask = [.width, .height]
        canvas.frame = webView.frame
        canvas.autoresizingMask = [.width, .height]
        view.addSubview(canvas)
        view.addSubview(webView)
        view.addSubview(toolbar)
        if let followUpBar {
            followUpBar.frame = NSRect(x: 0, y: 0, width: width, height: barHeight)
            followUpBar.autoresizingMask = [.width, .maxYMargin]
            view.addSubview(followUpBar)
            followUpBar.onSend = { [weak self] instruction in self?.sendFollowUp(instruction) ?? false }
            followUpBar.onStop = { [weak self] in
                guard let self else { return }
                self.core.cancel(session: self.session)
            }
            followUpBar.onUndo = { [weak self] in
                guard let self else { return }
                do {
                    try self.core.followUpUndo(session: self.session)
                } catch {
                    NSLog("Toolery: undo refused: \(error)")
                }
            }
            followUpBar.onHeightChange = { [weak self] height in self?.setBarHeight(height) }
            (view as? ResultContainerView)?.onLayout = { [weak self] in
                guard let self, let bar = self.followUpBar else { return }
                self.setBarHeight(bar.wantedHeight)
            }
        }

        toolbar.onPin = onPin
        toolbar.onCommand = { [weak self] id in
            guard let self else { return }
            self.core.command(session: self.session, id: id)
        }
        toolbar.onParam = { [weak self] name, value in
            guard let self else { return }
            do {
                _ = try self.core.rerun(session: self.session, params: [name: value])
            } catch {
                NSLog("Toolery: rerun with \(name) failed: \(error)")
            }
        }
    }

    func load(_ url: URL) {
        page = url
        webView.load(URLRequest(url: url))
    }

    /// Whether keyboard focus is inside the page; the page then handles keys itself.
    func pageHasFocus(_ responder: NSResponder?) -> Bool {
        guard let view = responder as? NSView else { return false }
        return view.isDescendant(of: webView)
    }

    /// The follow-up field to give keyboard focus to (Tab), when the tool has
    /// one, it can be typed in now, and it does not have focus already.
    func followUpFieldToFocus(_ responder: NSResponder?) -> NSView? {
        guard let followUpBar, !followUpBar.hasFocus(responder) else { return nil }
        return followUpBar.focusTarget
    }

    /// Undoes the last follow-up revision (the follow-up undo shortcut). False when there is none to undo now.
    func undoFollowUp() -> Bool {
        followUpBar?.undoIfPossible() ?? false
    }

    /// The result text size from Settings: the follow-up field follows it (the page gets it in its snapshots).
    func setTextScale(_ scale: CGFloat) {
        followUpBar?.setTextScale(scale)
    }

    /// The follow-up field grew or shrank: the bar takes that height at the bottom, the page the rest.
    private func setBarHeight(_ height: CGFloat) {
        guard let followUpBar else { return }
        let bounds = view.bounds
        // Never more than half the panel: the result stays readable.
        let barHeight = min(height, max(PanelGeometry.followUpBarHeight, (bounds.height - PanelGeometry.toolbarHeight) / 2)).rounded()
        // Nothing to do during a live resize that does not change it.
        guard abs(followUpBar.frame.height - barHeight) > 0.5 || abs(followUpBar.frame.width - bounds.width) > 0.5 else { return }
        followUpBar.frame = NSRect(x: 0, y: 0, width: bounds.width, height: barHeight)
        webView.frame = NSRect(x: 0, y: barHeight, width: bounds.width, height: max(0, bounds.height - PanelGeometry.toolbarHeight - barHeight))
        canvas.frame = webView.frame
    }

    /// Sends a follow-up the user typed. True when the core accepted it.
    private func sendFollowUp(_ instruction: String) -> Bool {
        do {
            try core.followUp(session: session, instruction: instruction)
        } catch {
            NSLog("Toolery: follow-up refused: \(error)")
            return false
        }
        if !sentFollowUp {
            sentFollowUp = true
            // As if the pin button had been pressed: clicking into another app keeps the panel.
            toolbar.setPinned(true)
        }
        return true
    }

    /// Stops the page and lets go of it. The session itself is closed by the shell.
    func teardown() {
        channel.owner = nil
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "toolery")
        webView.stopLoading()
        webView.navigationDelegate = nil
        view.removeFromSuperview()
    }

    // MARK: - Core to page

    fileprivate func deliver(_ json: String, params: [String: JSONValue]?) {
        // JSON text is a JavaScript expression; "; true" keeps the result a type evaluateJavaScript can return.
        webView.evaluateJavaScript("window.__tooleryReceive(\(json)); true") { _, error in
            if let error { NSLog("Toolery: a message did not reach the view: \(error)") }
        }
        if let params { toolbar.setValues(params) }
    }

    fileprivate func toolbarChanged(_ spec: ToolbarSpec) {
        commands = spec.commands
        toolbar.update(spec, fields: fields)
    }

    fileprivate func followUpChanged(_ state: FollowUpState) {
        followUpBar?.update(state)
    }

    // MARK: - Page to core

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard JSONSerialization.isValidJSONObject(message.body),
              let data = try? JSONSerialization.data(withJSONObject: message.body) else { return }
        core.viewMessage(session: session, json: String(decoding: data, as: UTF8.self))
    }

    // MARK: - Navigation

    /// Only pages of the view's own origin load; links never navigate the
    /// panel (a view opens them through "open-url").
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        let ownOrigin = url?.scheme == ViewFiles.scheme && url?.host != nil && url?.host == page?.host
        decisionHandler(ownOrigin && action.navigationType != .linkActivated ? .allow : .cancel)
    }
}
