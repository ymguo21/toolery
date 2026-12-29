import AppContracts
import AppKit
import SwiftUI
import TooleryCore
import WebKit
import XCTest

@testable import AppShell

/// The panel as the app shows it: the tool list for each kind of input, and
/// each fixture scene in a real result panel (the native toolbar, the tool's
/// view in a web view, the follow-up bar), in light and dark appearance, for
/// each interface language in `Snapshot.locales`.
final class PanelSnapshots: XCTestCase {
    private var base: URL!
    private var hosts: [CoreHost] = []

    override func tearDownWithError() throws {
        hosts.forEach { $0.shutdown() }
        if let base { try? FileManager.default.removeItem(at: base) }
    }

    func testThePanel() throws {
        let folder = try Snapshot.folder()
        base = FileManager.default.temporaryDirectory.appendingPathComponent("toolery-snapshots-\(UUID().uuidString.prefix(8))", isDirectory: true)
        try writeSummarizeTool(into: base.appendingPathComponent("Tools/summarize", isDirectory: true))

        for locale in Snapshot.locales {
            // Manifests come back in the interface language, as in the app.
            let host = try CoreHost.bundled(settings: { HostSettings(locale: locale) }, credentials: MemoryCredentialStore(), logger: RecordingLogger())
            hosts.append(host)
            let library = ToolLibrary(host: host, discovery: ToolDiscovery(bundledDirectory: CoreHost.Bundled.toolsDirectory, userDirectory: base.appendingPathComponent("Tools", isDirectory: true)))
            XCTAssertEqual(library.loaded.problems, [])
            let tools = Dictionary(uniqueKeysWithValues: library.tools.map { ($0.id, $0) })
            let handler = ViewSchemeHandler(coreViews: try XCTUnwrap(ViewFiles.coreDirectory))
            handler.toolViews = ViewSchemeHandler.toolViews(library.tools, folders: host.folders)
            let scenes = Snapshot.isChinese(locale) ? UISnapshotFixtures.scenes : UISnapshotFixtures.englishScenes
            let prefix = "panel-\(Snapshot.code(locale))"

            for palette in Snapshot.palettes {
                for dark in [false, true] {
                    let theme = dark ? "dark" : "light"
                    let suffix = Snapshot.suffix(dark: dark, palette: palette)
                    NSApp.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
                    let backdrop = Snapshot.backdrop(dark: dark)
                    defer { backdrop.orderOut(nil) }

                    for kind in [QuickInputKind.selection, .typing, .image] {
                        let name = "\(prefix)-list-\(kind)-\(suffix)"
                        Snapshot.attempt(name) {
                            try snapshotToolList(library.tools, locale: locale, zones: Zones(palette), input: kind, name: name, backdrop: backdrop, into: folder)
                        }
                    }
                    for scene in scenes where scene.name.hasSuffix("-\(theme)") {
                        let name = "\(prefix)-\(scene.name.dropLast(theme.count))\(suffix)"
                        Snapshot.attempt(name) {
                            let toolId = Self.toolId(of: scene)
                            let tool = try XCTUnwrap(tools[toolId], "no tool \(toolId)")
                            try snapshotResult(scene, tool: tool, locale: locale, palette: palette, host: host, handler: handler, name: name, backdrop: backdrop, into: folder)
                        }
                    }
                }
            }
        }
    }

    // MARK: - The tool list

    private func snapshotToolList(_ tools: [ToolSummary], locale: String, zones: Zones, input: QuickInputKind, name: String, backdrop: NSWindow, into folder: URL) throws {
        let model = ToolListModel()
        model.strings = Strings(locale: locale)
        model.zones = zones
        model.rows = tools.map { tool in
            ToolRow(
                id: tool.id,
                name: localizedText(tool.name, locale: locale) ?? tool.displayName,
                subtitle: localizedText(tool.description, locale: locale) ?? "",
                badge: ToolBadge(tool))
        }
        model.selected = 0
        model.inputKind = input
        switch input {
        case .selection:
            model.input = "The quick brown fox jumps over the lazy dog, and then it naps."
            model.inputMeta = model.strings.charCount(62)
        case .image:
            model.input = model.strings.screenshot
            model.inputMeta = "360×120"
            model.inputThumbnail = FakeCaptureService.testImage().flatMap(NSImage.init(data:))
        case .typing:
            model.typing = true
        }
        let view = NSHostingView(rootView: ToolListView(model: model))
        let panel = PanelController()
        panel.zones = zones
        panel.setContent(view, size: CGSize(width: PanelGeometry.width, height: model.height), resizable: false, focus: input == .typing ? model.field : nil)
        try show(panel, name: name, backdrop: backdrop, into: folder, settle: 0.8)
    }

    // MARK: - Result panels

    private func snapshotResult(_ scene: UISnapshotFixtures.Scene, tool: ToolSummary, locale: String, palette: String, host: CoreHost, handler: ViewSchemeHandler, name: String, backdrop: NSWindow, into folder: URL) throws {
        let controller = ResultController(
            session: "snapshot-\(name)", tool: tool, core: host, schemeHandler: handler, networkBlock: nil,
            locale: locale, onPin: { _ in })
        // After the panel is ordered out (in `show`), let AppKit finish before the page goes.
        defer {
            Snapshot.settle(0.2)
            controller.teardown()
        }
        let webView = try XCTUnwrap(controller.view.subviews.compactMap { $0 as? WKWebView }.first)
        // WebKit stops putting a page on screen while macOS thinks its window
        // is covered, as it does all the time while the screen is locked or
        // asleep and the runner works. Test-only WebKit SPI.
        if webView.responds(to: NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")) {
            webView.setValue(false, forKey: "windowOcclusionDetectionEnabled")
        }
        let location = try XCTUnwrap(ViewFiles.location(tool.view.use))
        controller.load(try XCTUnwrap(ViewFiles.pageURL(toolId: tool.id, location: location)))
        controller.zones = Zones(palette)
        let panel = PanelController()
        panel.zones = Zones(palette)
        panel.setContent(controller.view, size: PanelGeometry.defaultResultSize, resizable: true)
        Snapshot.place(panel.panel)
        panel.panel.orderFrontRegardless()
        // The page loads, then gets its messages as the core would send them.
        waitForBridge(webView, name: name)
        if let spec = Self.toolbar(tool.id, locale: locale) { controller.channel.toolbarChanged(spec) }
        for message in scene.messages {
            // The core adds the palette to every snapshot.
            controller.channel.deliver(message.replacingOccurrences(of: #""nativeToolbar":true"#, with: #""nativeToolbar":true,"palette":"\#(palette)""#))
            if let followUp = Self.followUp(in: message) { controller.channel.followUpChanged(followUp) }
            Snapshot.settle(0.4)
        }
        Snapshot.settle(0.8)
        print("Snapshot: \(name): \(evaluate(webView, Self.pageReport) ?? "the page did not answer")")
        try show(panel, name: name, backdrop: backdrop, into: folder, settle: 0.8)
    }

    /// What the page shows, for the report: its text, its size and whether WebKit thinks it is visible.
    private static let pageReport = """
        document.body.innerText.trim().length + ' characters, ' + document.documentElement.scrollHeight + ' px, ' + document.visibilityState
        """

    /// Waits up to ten seconds for the page to set up its side of the bridge.
    private func waitForBridge(_ webView: WKWebView, name: String) {
        let deadline = Date().addingTimeInterval(10)
        while Date() < deadline {
            if evaluate(webView, "typeof window.__tooleryReceive") == "function" { return }
            Snapshot.settle(0.2)
        }
        print("Snapshot: \(name): no bridge after 10 s (loading: \(webView.isLoading), url: \(webView.url?.absoluteString ?? "none"))")
    }

    /// The result of a script in the page as text, or nil when it gives none within three seconds.
    private func evaluate(_ webView: WKWebView, _ script: String) -> String? {
        let answer = Answer()
        webView.evaluateJavaScript(script) { result, error in
            answer.text = result.map { "\($0)" } ?? error.map { "error: \($0.localizedDescription)" }
            answer.done = true
        }
        let deadline = Date().addingTimeInterval(3)
        while !answer.done && Date() < deadline { Snapshot.settle(0.05) }
        return answer.text
    }

    /// Shows the panel on the stage as the key window (as the app does), waits, captures, hides it.
    private func show(_ panel: PanelController, name: String, backdrop: NSWindow, into folder: URL, settle: TimeInterval) throws {
        Snapshot.place(panel.panel)
        panel.panel.orderFrontRegardless()
        panel.panel.makeKey()
        Snapshot.settle(settle)
        defer { panel.panel.orderOut(nil) }
        try Snapshot.capture([panel.panel], backdrop: backdrop, area: Snapshot.area(around: panel.panel), name: name, into: folder, test: self)
    }

    // MARK: - Fixtures

    /// The tool a scene's snapshots are for.
    private static func toolId(of scene: UISnapshotFixtures.Scene) -> String {
        guard let first = scene.messages.first,
              let object = try? JSONSerialization.jsonObject(with: Data(first.utf8)) as? [String: Any],
              let snapshot = object["snapshot"] as? [String: Any],
              let state = snapshot["state"] as? [String: Any],
              let toolId = state["toolId"] as? String
        else { return "" }
        return toolId
    }

    /// The snapshot's `followUp`, as the core passes it to `followUpChanged`.
    private static func followUp(in message: String) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: Data(message.utf8)) as? [String: Any],
              let snapshot = object["snapshot"] as? [String: Any],
              let followUp = snapshot["followUp"], !(followUp is NSNull),
              let data = try? JSONSerialization.data(withJSONObject: followUp)
        else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    /// The toolbar each view declares once it shows a finished result (the
    /// commands on the toolbar, as the core passes them on), in `locale`.
    private static func toolbar(_ toolId: String, locale: String) -> String? {
        let zh = Snapshot.isChinese(locale)
        let replace = #"{"id":"replace","label":"\#(zh ? "替换" : "Replace")","icon":"replace","primary":true,"group":"output","shortcut":{"key":"Enter","mod":true}}"#
        let copy = #"{"id":"copy","label":"\#(zh ? "复制" : "Copy")","icon":"copy","primary":true,"group":"output","shortcut":{"key":"c","mod":true}}"#
        switch toolId {
        case "grammar-review":
            return #"{"params":["strength"],"commands":[{"id":"accept-all","label":"\#(zh ? "接受全部" : "Accept all")","icon":"accept-all","group":"all"},{"id":"explain-all","label":"\#(zh ? "解释全部" : "Explain all")","icon":"explain-all","group":"all"},\#(replace)]}"#
        case "translate":
            return #"{"params":["target"],"commands":[{"id":"swap","label":"\#(zh ? "互换" : "Swap")","icon":"swap","group":"source"},\#(replace)]}"#
        case "explain":
            return #"{"params":["level"],"commands":[\#(copy)]}"#
        case "formula-latex", "table-extract":
            return #"{"params":[],"commands":[\#(copy)]}"#
        case "summarize":
            return #"{"params":[],"commands":[\#(copy),{"id":"replace","label":"\#(zh ? "替换" : "Replace")","icon":"replace","group":"output","shortcut":{"key":"Enter","mod":true}}]}"#
        default:
            return #"{"params":[],"commands":[]}"#
        }
    }

    /// A tool like the one `toolery new` writes, for the core Markdown view.
    private func writeSummarizeTool(into folder: URL) throws {
        try FileManager.default.createDirectory(at: folder.appendingPathComponent("prompts", isDirectory: true), withIntermediateDirectories: true)
        let manifest = #"""
        {"api":0,"id":"summarize","name":{"en":"Summarize","zh-Hans":"总结"},"version":"0.1.0",
         "description":{"en":"Sums up the text in a few points","zh-Hans":"用几条要点总结文字"},
         "icon":{"symbol":"text.bubble","color":"teal"},"input":["text"],
         "steps":[{"id":"answer","use":"core/llm","with":{"systemFile":"prompts/system.md","promptFile":"prompts/user.md","vars":{"text":"$input.text"}}}],
         "view":{"use":"core/markdown","with":{"text":"$steps.answer.text","reasoning":"$steps.answer.reasoning"}},
         "actions":["copy","replace-selection","close"],"followUp":{"step":"answer"}}
        """#
        try Data(manifest.utf8).write(to: folder.appendingPathComponent("tool.json"))
        try Data("Sum up the text.\n".utf8).write(to: folder.appendingPathComponent("prompts/system.md"))
        try Data("{{text}}\n".utf8).write(to: folder.appendingPathComponent("prompts/user.md"))
    }
}

/// What a script in the page answered, filled in by its completion handler.
private final class Answer: @unchecked Sendable {
    var text: String?
    var done = false
}
