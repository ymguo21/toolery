import AppContracts
import AppKit
import SwiftUI
import TooleryCore
import WebKit
import os

/// The five services the shell is given. Everything else (the core, the
/// settings file, credentials, the tools, images) the shell sets up itself.
public struct ShellServices {
    public var selection: SelectionService
    public var capture: CaptureService
    public var tools: ToolSettings
    public var hotkeys: HotkeyCenter
    public var speech: SpeechService

    public init(selection: SelectionService, capture: CaptureService, tools: ToolSettings, hotkeys: HotkeyCenter, speech: SpeechService) {
        self.selection = selection
        self.capture = capture
        self.tools = tools
        self.hotkeys = hotkeys
        self.speech = speech
    }
}

/// The app shell: the menu bar item, the panel with the tool list and the
/// result of a tool, and the actions views ask for.
///
/// Three ways in, one panel:
///   - a tool's hotkey: read the selection, then show that tool's result.
///     It never takes a screenshot: with nothing selected the panel opens
///     with the tool picked, to type the text into;
///   - a tool's screenshot hotkey: take a region screenshot, then show that
///     tool's result on it (its recognised text for a text tool);
///   - the panel hotkey (or "Open Panel"): read the selection, then show the
///     tool list. Picking a tool does what one of its own entries does, as
///     its manifest's `panel` says: "hotkey" works on the selection (or the
///     text typed into the panel), "screenshot" takes a region screenshot
///     first. The same panel then turns into the tool's result.
///
/// Everything here runs on the main thread.
public final class TooleryShell: NSObject, NSMenuDelegate {
    /// Runs the app: a menu bar item only (no Dock icon), until the user quits.
    /// `services` is called once the application has finished launching.
    public static func runApp(settings: SettingsStore = SettingsStore(), services: @escaping () -> ShellServices) -> Never {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let delegate = AppDelegate(settings: settings, services: services)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
        exit(0)
    }

    private let services: ShellServices
    private let settings: SettingsStore
    private var core: CoreHost!
    private var library: ToolLibrary!
    private let panel = PanelController()
    private let list = ToolListModel()
    private lazy var listView = NSHostingView(rootView: ToolListView(model: list))
    private var statusItem: NSStatusItem?
    private var schemeHandler: ViewSchemeHandler!
    private var networkBlock: WKContentRuleList?
    private let coreInputs = CoreInputs()
    private var appearanceObservation: NSKeyValueObservation?
    /// The interface language the menus and open views were made in.
    private var shownLanguage = ""
    /// The display settings the core and the open panel were given.
    private var shownDisplay = DisplaySettings()

    /// What this opening of the panel works on; nil while the panel is closed.
    private var invocation: Invocation?
    /// The session shown in the panel.
    private var result: ResultController?
    /// The tool whose result is shown, for remembering its panel size.
    private var resultToolId: String?
    /// The user pinned the result panel: it stays open when another app gets the keyboard.
    private var pinned = false
    /// The selection is being read; hotkeys wait.
    private var capturing = false

    /// What the selection was when the hotkey was pressed, and the screenshot once one is taken.
    private struct Invocation {
        var selection: SelectionSnapshot?
        var screenshot: Screenshot?

        /// The text a text tool gets, and where it came from.
        var text: (String, InputSource)? { selection.map { ($0.text, .selection) } }
    }

    private struct Screenshot {
        var image: ImageRef
        /// The image file as captured, for OCR.
        var png: Data
    }

    public init(services: ShellServices, settings: SettingsStore = SettingsStore()) {
        self.services = services
        self.settings = settings
        super.init()
    }

    /// Starts the core, loads the tools and installs the menu bar item and the hotkeys.
    public func start() throws {
        guard let viewsRoot = ViewFiles.coreDirectory else {
            throw ErrorInfo(code: "not_configured", message: "The views are missing from the AppShell resources; run apps/macos/scripts/bundle-resources.sh")
        }
        schemeHandler = ViewSchemeHandler(coreViews: viewsRoot)
        coreInputs.theme = Self.systemTheme()
        let store = settings
        let inputs = coreInputs
        core = try CoreHost.bundled(
            // The interface language and the languages as CoreSettings.make
            // says; the panel follows the system's light or dark appearance.
            settings: { CoreSettings.make(store.current(), theme: inputs.theme) },
            credentials: ChainedCredentialStore([EnvironmentCredentialStore(), FileCredentialStore(settings: settings.url)]),
            actions: ShellActions(shell: self))
        // The user's tools live next to the settings file, in "Tools".
        let userTools = settings.url.deletingLastPathComponent().appendingPathComponent("Tools", isDirectory: true)
        library = ToolLibrary(host: core, discovery: ToolDiscovery(bundledDirectory: CoreHost.Bundled.toolsDirectory, userDirectory: userTools))
        schemeHandler.toolViews = ViewSchemeHandler.toolViews(library.tools, folders: core.folders)
        library.onChange = { [weak self] in self?.toolsLoaded() }
        services.tools.library = library
        // The fake services bring their own checker.
        if services.tools.providerChecker == nil {
            services.tools.providerChecker = CoreProviderChecker(core: core)
        }

        NetworkBlock.compile { [weak self] in self?.networkBlock = $0 }
        appearanceObservation = NSApp.observe(\.effectiveAppearance) { [weak self] _, _ in
            DispatchQueue.main.async { self?.appearanceChanged() }
        }

        panel.panel.keyHandler = { [weak self] in self?.handleKey($0) ?? false }
        panel.onResignKey = { [weak self] in
            guard let self, !self.pinned else { return }
            self.closePanel()
        }
        panel.onUserResize = { [weak self] in self?.panelResized($0) }
        list.choose = { [weak self] in self?.chooseRow($0) }
        list.typedChanged = { [weak self] in self?.updateRows() }
        list.takeScreenshot = { [weak self] in self?.takeScreenshot { self?.showList() } }
        list.grantTrust = { [weak self] in self?.services.selection.requestTrust() }
        list.grantScreen = { [weak self] in self?.services.capture.requestPermission() }

        services.hotkeys.onPanel = { [weak self] in self?.panelHotkey() }
        services.hotkeys.onTool = { [weak self] in self?.toolHotkey($0) }
        services.hotkeys.onToolScreenshot = { [weak self] in self?.toolScreenshotHotkey($0) }
        services.tools.onChange = { [weak self] in self?.toolsChanged() }
        services.hotkeys.setTools(enabledTools.map(\.id))

        shownLanguage = language
        shownDisplay = DisplaySettings.load()
        core.setAppearance(textSize: shownDisplay.textSize, markRevisions: shownDisplay.markRevisions, palette: shownDisplay.palette)
        applyZones()
        installMainMenu()
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = BrandIcon.menuBarImage()
        let menu = NSMenu()
        menu.delegate = self
        item.menu = menu
        statusItem = item

        // The first screenshot's crosshair would otherwise wait for `screencapture` to start up.
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.services.capture.prepare() }

        // A new user gets the setup guide (moving the app, permissions, an AI
        // provider); nothing works without a provider, so without one the
        // main window opens where it is set up.
        if !services.tools.showSetupGuideIfNeeded(), settings.current().ai.providers.isEmpty { showMainWindow() }
    }

    /// Opens the main window (also when the app is opened again while it runs).
    public func showMainWindow() {
        closePanel()
        services.tools.showMainWindow()
    }

    public func shutdown() {
        closePanel()
        core?.shutdown()
    }

    /// The interface language the user chose, or the system's (Chinese or
    /// English); the core gets the same one as `locale`.
    private var language: String { CoreSettings.interfaceLanguage(settings.current()) }
    private var strings: Strings { Strings(locale: language) }
    private var tools: [ToolSummary] { library.tools }
    private var enabledTools: [ToolSummary] { ToolList.enabled(tools, entries: services.tools.tools(for: tools)) }

    // MARK: - Menus

    public func menuNeedsUpdate(_ menu: NSMenu) {
        let strings = self.strings
        let symbolConfig = NSImage.SymbolConfiguration(pointSize: 13, weight: .regular)
        menu.removeAllItems()
        let open = menu.addItem(withTitle: strings.openPanel, action: #selector(openPanelFromMenu), keyEquivalent: "")
        open.target = self
        open.image = NSImage(systemSymbolName: "macwindow", accessibilityDescription: nil)?.withSymbolConfiguration(symbolConfig)
        services.hotkeys.showHotkey(forTool: nil, in: open)

        let activeTools = enabledTools
        if !activeTools.isEmpty {
            menu.addItem(.separator())
            menu.addItem(.sectionHeader(title: strings.quickLaunch))
            let lang = language
            for tool in activeTools {
                let name = localizedText(tool.name, locale: lang) ?? tool.displayName
                let badge = ToolBadge(tool)
                let item = menu.addItem(withTitle: name, action: #selector(openToolFromMenu(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = tool.id
                item.image = NSImage(systemSymbolName: badge.symbol, accessibilityDescription: nil)?.withSymbolConfiguration(symbolConfig)
                services.hotkeys.showHotkey(forTool: tool.id, in: item)
            }
        }

        menu.addItem(.separator())
        let settingsItem = menu.addItem(withTitle: strings.settings, action: #selector(openSettings), keyEquivalent: ",")
        settingsItem.target = self
        settingsItem.image = NSImage(systemSymbolName: "gearshape", accessibilityDescription: nil)?.withSymbolConfiguration(symbolConfig)
        menu.addItem(.separator())
        let quitItem = menu.addItem(withTitle: strings.quit, action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        quitItem.image = NSImage(systemSymbolName: "power", accessibilityDescription: nil)?.withSymbolConfiguration(symbolConfig)
    }

    @objc private func openPanelFromMenu() { if invocation == nil { invoke(tool: nil) } }

    @objc private func openToolFromMenu(_ sender: NSMenuItem) {
        guard let toolId = sender.representedObject as? String else { return }
        toolHotkey(toolId)
    }

    @objc private func openSettings() { showMainWindow() }

    /// The application menu (Settings ⌘,, Quit ⌘Q) and an Edit menu, so ⌘C,
    /// ⌘V, ⌘A and ⌘Z work in the page and the fields; what every Mac app has,
    /// and nothing more (no Window menu). The menu bar shows only while the
    /// main window is open (the app is regular then); key equivalents go
    /// through it always. ⌘Q never quits from the panel: the panel sits over
    /// another app, and the shell swallows it there (`handleKey`).
    private func installMainMenu() {
        let strings = self.strings
        let main = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu(title: "Toolery")
        appMenu.addItem(withTitle: strings.settings, action: #selector(openSettings), keyEquivalent: ",").target = self
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: strings.quit, action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)
        let editItem = NSMenuItem()
        let edit = NSMenu(title: strings.edit)
        edit.addItem(withTitle: strings.undo, action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: strings.redo, action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: strings.cut, action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: strings.copy, action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: strings.paste, action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: strings.selectAll, action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        main.addItem(editItem)
        NSApp.mainMenu = main
    }

    // MARK: - Hotkeys

    private func panelHotkey() {
        if invocation != nil { closePanel() } else { invoke(tool: nil) }
    }

    private func toolHotkey(_ toolId: String) {
        closePanel()
        invoke(tool: toolId)
    }

    /// A tool's screenshot hotkey. Nothing is read from the selection: the invocation starts empty and
    /// gets the screenshot, which `choose` hands on (through OCR for a tool
    /// that takes only text). Cancelling closes everything; without
    /// permission the list shows, with the hint that leads to it.
    private func toolScreenshotHotkey(_ toolId: String) {
        closePanel()
        guard !capturing, let tool = tools.first(where: { $0.id == toolId }) else { return }
        invocation = Invocation()
        takeScreenshot { [weak self] in self?.choose(tool) }
    }

    /// The tools were loaded again (a tool was installed or removed): serve
    /// their views, listen to their hotkeys, and refresh an open list.
    private func toolsLoaded() {
        schemeHandler.toolViews = ViewSchemeHandler.toolViews(tools, folders: core.folders)
        services.hotkeys.setTools(enabledTools.map(\.id))
        if invocation != nil && result == nil { showList() }
    }

    /// Something changed in the main window: the tool list, a hotkey, or the
    /// interface language, which applies at once to the menus and to views
    /// that are open (the status menu is built each time it opens).
    private func toolsChanged() {
        services.hotkeys.setTools(enabledTools.map(\.id))
        let now = language
        if now != shownLanguage {
            shownLanguage = now
            installMainMenu()
            core.setAppearance(locale: now)
        }
        let display = DisplaySettings.load()
        if display != shownDisplay {
            shownDisplay = display
            core.setAppearance(textSize: display.textSize, markRevisions: display.markRevisions, palette: display.palette)
            result?.setTextScale(CGFloat(display.textScale))
            applyZones()
        }
        if invocation != nil && result == nil { showList() }
    }

    /// Paints the panel, and what is open in it, in the chosen palette. A page gets it from the core.
    private func applyZones() {
        let zones = Zones(shownDisplay.palette)
        panel.zones = zones
        list.zones = zones
        result?.zones = zones
    }

    /// Reads the selection first, while the app the user was in still has the
    /// keyboard, and only then shows anything.
    private func invoke(tool toolId: String?) {
        guard invocation == nil, !capturing else { return }
        capturing = true
        services.selection.capture { [weak self] outcome in
            guard let self else { return }
            self.capturing = false
            var selection: SelectionSnapshot?
            var failure: String?
            switch outcome {
            case .success(let snapshot): selection = snapshot
            case .failure(let error):
                Logger(subsystem: "dev.toolery.app", category: "selection").error("reading the selection failed: \(String(describing: error), privacy: .public)")
                failure = error.message
            }
            self.invocation = Invocation(selection: selection)
            if let toolId, let tool = self.tools.first(where: { $0.id == toolId }),
               InputChoice.hotkey(inputs: tool.input, text: self.invocation?.text) != nil {
                self.choose(tool)
            } else {
                // The panel, or a tool's hotkey with nothing to work on: the
                // list with that tool picked, saying why the selection could not be read.
                if let toolId { self.list.selected = self.enabledTools.firstIndex { $0.id == toolId } }
                self.list.message = failure
                self.showList()
            }
        }
    }

    // MARK: - Tool list

    private func showList() {
        guard let invocation else { return }
        let strings = self.strings
        list.strings = strings
        if let screenshot = invocation.screenshot {
            list.inputKind = .image
            list.input = strings.screenshot
            list.inputMeta = "\(screenshot.image.width)×\(screenshot.image.height)"
            list.inputThumbnail = NSImage(data: screenshot.png)
        } else {
            let selectedText = invocation.text?.0
            list.input = selectedText.flatMap { ToolList.preview($0) }
            list.inputMeta = selectedText.map { strings.charCount($0.trimmingCharacters(in: .whitespacesAndNewlines).count) }
            list.inputThumbnail = nil
            list.inputKind = selectedText == nil ? .typing : .selection
        }
        list.typing = invocation.text == nil && invocation.screenshot == nil
        list.trustHint = !services.selection.isTrusted
        updateRows()
        display(listView, size: CGSize(width: PanelGeometry.width, height: list.height), focus: list.typing ? list.field : nil)
    }

    /// The rows; every one of them can be picked.
    private func updateRows() {
        let language = self.language
        list.rows = enabledTools.map { tool in
            let title = localizedText(tool.name, locale: language) ?? tool.displayName
            let subtitle = localizedText(tool.description, locale: language) ?? ""
            return ToolRow(id: tool.id, name: title, subtitle: subtitle, badge: ToolBadge(tool))
        }
        list.selected = ToolList.normalize(selected: list.selected, count: list.rows.count)
    }

    private func chooseRow(_ index: Int?) {
        let tools = enabledTools
        guard let index, tools.indices.contains(index) else { return }
        list.selected = index
        choose(tools[index], fromPanel: true)
    }

    private func moveSelection(_ step: Int) {
        list.didMoveWithKeyboard()
        list.selected = ToolList.move(from: list.selected, by: step, count: list.rows.count)
    }

    // MARK: - Starting a tool

    /// `fromPanel`: the tool was picked in the panel, where it does what the entry its manifest names does.
    private func choose(_ tool: ToolSummary, fromPanel: Bool = false) {
        guard let invocation else { return }
        list.message = nil
        let picked = fromPanel
            ? InputChoice.panel(entry: tool.panel, inputs: tool.input, text: invocation.text, typed: list.typed, screenshot: invocation.screenshot?.image)
            : InputChoice.choose(inputs: tool.input, text: invocation.text, typed: list.typed, screenshot: invocation.screenshot?.image)
        // Nothing to work on yet: stay in the list, with the keyboard in the input field.
        guard let choice = picked else { return showList() }
        switch choice {
        case .captureRegion:
            takeScreenshot { [weak self] in self?.choose(tool) }
        case .image(let image):
            startSession(tool, input: .image(image, source: .screenshot))
        case .recognize(let image):
            recognize(image, for: tool)
        case .text(let text, let source):
            startSession(tool, input: .text(text, source: source, app: invocation.selection?.app))
        }
    }

    /// Lets the user pick a region with the panel out of the way, then calls
    /// `then` with the screenshot in the invocation. Cancelling goes back to
    /// the list when the screenshot was started from the panel, and closes
    /// everything when a hotkey started it (no panel was showing).
    private func takeScreenshot(then: @escaping () -> Void) {
        guard invocation != nil else { return }
        let fromPanel = panel.isShown
        guard services.capture.hasPermission else {
            list.screenHint = true
            return showList()
        }
        list.screenHint = false
        if panel.isShown { panel.suspend() }
        services.capture.captureRegion { [weak self] outcome in
            guard let self, self.invocation != nil else { return }
            switch outcome {
            case .success(let data?):
                do {
                    self.invocation?.screenshot = Screenshot(image: try self.core.images.put(data), png: data)
                    then()
                } catch {
                    self.fail(error)
                }
            case .success(nil):
                if fromPanel { self.showList() } else { self.closePanel() }
            case .failure(let error):
                self.fail(error)
            }
        }
    }

    private func recognize(_ image: ImageRef, for tool: ToolSummary) {
        guard let png = invocation?.screenshot?.png else { return }
        services.capture.recognizeText(in: png) { [weak self] outcome in
            guard let self, self.invocation != nil else { return }
            switch outcome {
            case .success(let ocr):
                self.startSession(tool, input: .text(ocr["text"]?.stringValue ?? "", source: .screenshot, ocr: ocr, image: image))
            case .failure(let error):
                self.fail(error)
            }
        }
    }

    /// Back to the list, saying what went wrong.
    private func fail(_ error: Error) {
        list.message = (error as? ErrorInfo)?.message ?? "\(error)"
        showList()
    }

    private func startSession(_ tool: ToolSummary, input: PipelineInput) {
        endSession()
        guard let location = ViewFiles.location(tool.view.use), let page = ViewFiles.pageURL(toolId: tool.id, location: location),
              location.isCore || schemeHandler.toolViews[tool.id] != nil
        else {
            return fail(ErrorInfo(code: "not_configured", message: "\(tool.id): the view \"\(tool.view.use)\" cannot be shown"))
        }
        let session = "panel-\(UUID().uuidString)"
        let controller = ResultController(
            session: session, tool: tool, core: core, schemeHandler: schemeHandler, networkBlock: networkBlock,
            locale: language,
            onPin: { [weak self] in self?.pinned = $0 })
        controller.setTextScale(CGFloat(shownDisplay.textScale))
        controller.zones = Zones(shownDisplay.palette)
        controller.load(page)
        do {
            _ = try core.start(StartRequest(sessionId: session, toolId: tool.id, input: input, view: .init(nativeToolbar: true)), view: controller.channel)
        } catch {
            controller.teardown()
            return fail(error)
        }
        result = controller
        resultToolId = tool.id
        let size = PanelGeometry.resultSize(saved: savedPanelSize(tool.id), visible: panel.visibleFrame.size)
        display(controller.view, size: size, resizable: true)
    }

    private func display(_ view: NSView, size: CGSize, resizable: Bool = false, focus: NSView? = nil) {
        panel.setContent(view, size: size, resizable: resizable, focus: focus)
        if !panel.isShown { panel.show() }
    }

    // MARK: - Result panel size

    /// Each tool's result panel keeps the size the user dragged it to, in
    /// `UserDefaults` under "panelSize.<tool id>" as [width, height].
    private func savedPanelSize(_ toolId: String) -> CGSize? {
        guard let pair = UserDefaults.standard.array(forKey: "panelSize." + toolId) as? [Double], pair.count == 2 else { return nil }
        return CGSize(width: pair[0], height: pair[1])
    }

    private func panelResized(_ size: CGSize) {
        guard result != nil, let toolId = resultToolId else { return }
        UserDefaults.standard.set([Double(size.width), Double(size.height)], forKey: "panelSize." + toolId)
    }

    // MARK: - Closing

    /// Closes the session shown in the panel, if any, and stops what it was reading aloud.
    private func endSession() {
        services.speech.stop()
        guard let result else { return }
        self.result = nil
        core.close(session: result.session)
        result.teardown()
    }

    /// Hides the panel and forgets this invocation. Never activates anything.
    private func closePanel() {
        guard let invocation else { return }
        self.invocation = nil
        pinned = false
        endSession()
        panel.hide()
        if let screenshot = invocation.screenshot { core.images.remove(screenshot.image.id) }
        list.message = nil
        list.screenHint = false
        list.selected = nil
        list.field.stringValue = ""
    }

    // MARK: - Keys

    private func handleKey(_ event: NSEvent) -> Bool {
        guard invocation != nil else { return false }
        let press = KeyPress(event)
        // ⌘Q in the panel would quit Toolery while the user is in another app: nothing happens.
        if PanelKeys.isQuit(press) { return true }
        if let result {
            let responder = panel.panel.firstResponder
            // The follow-up undo has a shortcut of its own (⌥⌘Z unless changed in Settings), apart from ⌘Z.
            // It works wherever the keyboard is in the panel, the page included.
            if let undo = services.hotkeys.followUpUndo,
               undo.matches(keyCode: event.keyCode, modifiers: event.modifierFlags.intersection(.deviceIndependentFlagsMask).rawValue) {
                _ = result.undoFollowUp()
                return true
            }
            if result.pageHasFocus(responder) { return false }
            let editor = responder as? NSTextView
            if editor?.hasMarkedText() == true { return false }
            // Tab outside any text field (a field keeps its own key-view loop) goes to the follow-up field.
            if press.key == "Tab" && !press.hasModifiers && editor == nil, let field = result.followUpFieldToFocus(responder) {
                panel.panel.makeFirstResponder(field)
                return true
            }
            // In the follow-up field, as in any text field, only shortcuts with Command (and Escape) count,
            // and the editing ones (⌘Z ⌘C …) stay the field's.
            if let command = ShortcutRouter.command(for: press, in: result.commands, inTextInput: editor != nil) {
                core.command(session: result.session, id: command.id)
                return true
            }
            if press.key == "Escape" && !press.hasModifiers {
                closePanel()
                return true
            }
            return false
        }
        // In the input field: nothing is taken from an input method that is composing.
        let editor = panel.panel.firstResponder as? NSTextView
        if editor?.hasMarkedText() == true { return false }
        // ⌘1 … ⌘9 run the first nine tools, also while typing.
        if let index = PanelKeys.toolIndex(press) {
            chooseRow(index)
            return true
        }
        if press.command || press.control || press.option { return false }
        switch press.key {
        case "ArrowUp": moveSelection(-1)
        case "ArrowDown": moveSelection(1)
        case "Enter": chooseRow(list.selected)
        case "Escape": closePanel()
        default: return false
        }
        return true
    }

    // MARK: - Appearance

    private static func systemTheme() -> Theme {
        NSApp.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? .dark : .light
    }

    private func appearanceChanged() {
        let now = Self.systemTheme()
        guard now != coreInputs.theme else { return }
        coreInputs.theme = now
        core.setAppearance(theme: now)
    }

    // MARK: - Actions

    /// The session shown in the panel.
    var shownSession: String? { result?.session }

    /// Carries out what the view of `sessionId` asked for (`ActionPerformer`, on the main thread).
    func perform(_ action: String, payload: JSONValue, sessionId: String, completion: @escaping (Result<String, ErrorInfo>) -> Void) {
        switch action {
        case "copy":
            completion(ActionPayload.text(payload).map { text in
                services.selection.copy(text)
                return "null"
            })
        case "replace-selection", "insert-after-selection":
            switch ActionPayload.text(payload) {
            case .success(let text): writeBack(text, replacing: action == "replace-selection", completion: completion)
            case .failure(let error): completion(.failure(error))
            }
        case "speak":
            completion(ActionPayload.speech(payload).map { speech in
                // A request that arrives after its panel closed must not read or stop anything for the next one.
                if shownSession == sessionId { services.speech.speak(speech.text, language: speech.language) }
                return "null"
            })
        case "close":
            closePanel()
            completion(.success("null"))
        case "open-url":
            switch ActionPayload.webURL(payload) {
            case .success(let url): confirmOpen(url, completion: completion)
            case .failure(let error): completion(.failure(error))
            }
        default:
            completion(.failure(ErrorInfo(code: "not_configured", message: "This host cannot perform \"\(action)\"")))
        }
    }

    /// Shows the address and opens it only when the user says so (packages/protocol/src/view.ts).
    /// Declining is an answer, not a failure: the action succeeds either way.
    private func confirmOpen(_ url: URL, completion: @escaping (Result<String, ErrorInfo>) -> Void) {
        let strings = self.strings
        let alert = NSAlert()
        alert.messageText = strings.openLinkTitle
        alert.informativeText = url.absoluteString
        alert.addButton(withTitle: strings.open)
        alert.addButton(withTitle: strings.cancel)
        panel.ask(alert) { response in
            if response == .alertFirstButtonReturn { NSWorkspace.shared.open(url) }
            completion(.success("null"))
        }
    }

    /// Closes the panel first (while it has the keyboard, pasted text would land
    /// in the panel itself), then writes. On failure the panel comes back with
    /// the result still in it and the view shows the error.
    private func writeBack(_ text: String, replacing: Bool, completion: @escaping (Result<String, ErrorInfo>) -> Void) {
        guard let selection = invocation?.selection else {
            return completion(.failure(ErrorInfo(code: "unsupported_input", message: "Nothing was selected when the tool started, so there is nothing to write back to")))
        }
        panel.suspend()
        let done: (Result<Void, ErrorInfo>) -> Void = { [weak self] outcome in
            switch outcome {
            case .success:
                completion(.success("null"))
                self?.closePanel()
            case .failure(let error):
                self?.panel.show()
                completion(.failure(error))
            }
        }
        if replacing {
            services.selection.replace(selection, with: text, completion: done)
        } else {
            services.selection.insert(text, after: selection, completion: done)
        }
    }
}

/// `ActionPerformer` for the core: hops from the core queue to the shell on the main thread.
private final class ShellActions: ActionPerformer {
    weak var shell: TooleryShell?

    init(shell: TooleryShell) { self.shell = shell }

    func perform(_ action: String, payload: JSONValue, context: ActionContext, completion: @escaping (Result<String, ErrorInfo>) -> Void) {
        DispatchQueue.main.async { [weak shell] in
            guard let shell else { return completion(.failure(ErrorInfo(code: "cancelled", message: "The app is quitting"))) }
            shell.perform(action, payload: payload, sessionId: context.sessionId, completion: completion)
        }
    }
}

/// What the core's settings are made with besides the file, read on the core's own queue.
private final class CoreInputs {
    private let lock = NSLock()
    private var storedTheme = Theme.light

    var theme: Theme {
        get { lock.withLock { storedTheme } }
        set { lock.withLock { storedTheme = newValue } }
    }
}

/// `ProviderChecker` on the core; answers on the main thread.
private final class CoreProviderChecker: ProviderChecker {
    private weak var core: CoreHost?

    init(core: CoreHost) { self.core = core }

    func check(_ providerId: String, completion: @escaping (Result<ProviderCheck, ErrorInfo>) -> Void) {
        guard let core else { return completion(.failure(ErrorInfo(code: "cancelled", message: "The app is quitting"))) }
        core.checkProvider(providerId) { result in DispatchQueue.main.async { completion(result) } }
    }
}

private final class AppDelegate: NSObject, NSApplicationDelegate {
    private let settings: SettingsStore
    private let services: () -> ShellServices
    private var shell: TooleryShell?

    init(settings: SettingsStore, services: @escaping () -> ShellServices) {
        self.settings = settings
        self.services = services
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let shell = TooleryShell(services: services(), settings: settings)
        do {
            try shell.start()
        } catch {
            let alert = NSAlert()
            alert.messageText = "Toolery could not start"
            alert.informativeText = "\(error)"
            NSApp.forceActivate()
            alert.runModal()
            NSApp.terminate(nil)
        }
        self.shell = shell
    }

    /// The user opened the app again while it runs (Finder, Spotlight, `open`).
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        shell?.showMainWindow()
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        shell?.shutdown()
    }
}
