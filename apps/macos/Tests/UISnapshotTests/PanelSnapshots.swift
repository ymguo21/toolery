import AppContracts
import AppKit
import SwiftUI
import TooleryCore
import WebKit
import XCTest

@testable import AppShell

/// The panel as the app shows it: the tool list for each kind of input, and
/// each fixture scene in a real result panel (the native toolbar, the tool's
/// view in a web view, the follow-up bar), in light and dark appearance.
final class PanelSnapshots: XCTestCase {
    private var base: URL!
    private var host: CoreHost!

    override func tearDownWithError() throws {
        host?.shutdown()
        if let base { try? FileManager.default.removeItem(at: base) }
    }

    func testThePanel() throws {
        let folder = try Snapshot.folder()
        base = FileManager.default.temporaryDirectory.appendingPathComponent("toolery-snapshots-\(UUID().uuidString.prefix(8))", isDirectory: true)
        try writeSummarizeTool(into: base.appendingPathComponent("Tools/summarize", isDirectory: true))
        // Manifests come back in the interface language, as in the app.
        host = try CoreHost.bundled(settings: { HostSettings(locale: "zh-Hans") }, credentials: MemoryCredentialStore(), logger: RecordingLogger())
        let library = ToolLibrary(host: host, discovery: ToolDiscovery(bundledDirectory: CoreHost.Bundled.toolsDirectory, userDirectory: base.appendingPathComponent("Tools", isDirectory: true)))
        XCTAssertEqual(library.loaded.problems, [])
        let tools = Dictionary(uniqueKeysWithValues: library.tools.map { ($0.id, $0) })
        let handler = ViewSchemeHandler(coreViews: try XCTUnwrap(ViewFiles.coreDirectory))
        handler.toolViews = ViewSchemeHandler.toolViews(library.tools, folders: host.folders)

        for dark in [false, true] {
            let suffix = dark ? "dark" : "light"
            NSApp.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
            let backdrop = Snapshot.backdrop(dark: dark)
            defer { backdrop.orderOut(nil) }

            for kind in [QuickInputKind.selection, .typing, .image] {
                try snapshotToolList(library.tools, input: kind, name: "panel-list-\(kind)-\(suffix)", backdrop: backdrop, into: folder)
            }
            for scene in UISnapshotFixtures.scenes where scene.name.hasSuffix("-\(suffix)") {
                let toolId = Self.toolId(of: scene)
                let tool = try XCTUnwrap(tools[toolId], "no tool \(toolId)")
                try snapshotResult(scene, tool: tool, handler: handler, backdrop: backdrop, into: folder)
            }
        }
    }

    // MARK: - The tool list

    private func snapshotToolList(_ tools: [ToolSummary], input: QuickInputKind, name: String, backdrop: NSWindow, into folder: URL) throws {
        let locale = "zh-Hans"
        let model = ToolListModel()
        model.strings = Strings(locale: locale)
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
        panel.setContent(view, size: CGSize(width: PanelGeometry.width, height: model.height), resizable: false, focus: input == .typing ? model.field : nil)
        try show(panel, name: name, backdrop: backdrop, into: folder, settle: 0.8)
    }

    // MARK: - Result panels

    private func snapshotResult(_ scene: UISnapshotFixtures.Scene, tool: ToolSummary, handler: ViewSchemeHandler, backdrop: NSWindow, into folder: URL) throws {
        let controller = ResultController(
            session: "snapshot-\(scene.name)", tool: tool, core: host, schemeHandler: handler, networkBlock: nil,
            locale: "zh-Hans", onPin: { _ in })
        defer { controller.teardown() }
        let location = try XCTUnwrap(ViewFiles.location(tool.view.use))
        controller.load(try XCTUnwrap(ViewFiles.pageURL(toolId: tool.id, location: location)))
        let panel = PanelController()
        panel.setContent(controller.view, size: PanelGeometry.defaultResultSize, resizable: true)
        Snapshot.place(panel.panel)
        panel.panel.orderFrontRegardless()
        // The page loads, then gets its messages as the core would send them.
        let webView = try XCTUnwrap(controller.view.subviews.compactMap { $0 as? WKWebView }.first)
        waitForBridge(webView, name: scene.name)
        if let spec = Self.toolbars[tool.id] { controller.channel.toolbarChanged(spec) }
        for message in scene.messages {
            controller.channel.deliver(message)
            if let followUp = Self.followUp(in: message) { controller.channel.followUpChanged(followUp) }
            Snapshot.settle(0.4)
        }
        Snapshot.settle(0.8)
        let page = evaluate(webView, Self.pageReport)
        print("Snapshot: panel-\(scene.name): \(page ?? "the page did not answer")")
        try savePageSnapshot(webView, name: "page-\(scene.name)", into: folder)
        try show(panel, name: "panel-\(scene.name)", backdrop: backdrop, into: folder, settle: 0.8)
    }

    /// What the page shows, for the report: its text, size, visibility, and where its view sits.
    private static let pageReport = """
        (() => {
          const view = document.querySelector('.tb-view');
          const box = view ? view.getBoundingClientRect() : null;
          const style = view ? getComputedStyle(view) : null;
          return [
            document.body.innerText.trim().length + ' characters',
            innerWidth + '×' + innerHeight + ' window, scroll ' + document.documentElement.scrollTop + '/' + document.documentElement.scrollHeight,
            document.visibilityState,
            box ? 'view ' + [box.x, box.y, box.width, box.height].map(Math.round).join(',') : 'no .tb-view',
            style ? 'opacity ' + style.opacity + ', visibility ' + style.visibility + ', color ' + style.color : '',
          ].join(' | ');
        })()
        """

    /// WebKit's own picture of the page, to tell a page that draws nothing from a capture that misses it.
    private func savePageSnapshot(_ webView: WKWebView, name: String, into folder: URL) throws {
        let done = expectation(description: "page snapshot \(name)")
        let box = PageImage()
        webView.takeSnapshot(with: nil) { image, _ in
            box.image = image
            done.fulfill()
        }
        wait(for: [done], timeout: 10)
        guard let tiff = box.image?.tiffRepresentation, let data = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { return }
        try data.write(to: folder.appendingPathComponent("\(name).png"))
    }

    /// Waits up to ten seconds for the page to set up its side of the bridge.
    private func waitForBridge(_ webView: WKWebView, name: String) {
        let deadline = Date().addingTimeInterval(10)
        while Date() < deadline {
            if evaluate(webView, "typeof window.__tooleryReceive") == "function" { return }
            Snapshot.settle(0.2)
        }
        let state = evaluate(webView, "document.readyState + ' ' + location.href")
        print("Snapshot: panel-\(name): no bridge after 10 s (\(state ?? "the page did not answer"), loading: \(webView.isLoading), url: \(webView.url?.absoluteString ?? "none"))")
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

    /// The toolbar each view declares once it shows a finished result
    /// (the commands on the toolbar, as the core passes them on).
    private static let toolbars: [String: String] = [
        "grammar-review": #"{"params":["strength"],"commands":[{"id":"accept-all","label":"接受全部","icon":"accept-all","group":"all"},{"id":"explain-all","label":"解释全部","icon":"explain-all","group":"all"},{"id":"replace","label":"替换","icon":"replace","primary":true,"group":"output","shortcut":{"key":"Enter","mod":true}}]}"#,
        "translate": #"{"params":["target"],"commands":[{"id":"swap","label":"互换","icon":"swap","group":"source"},{"id":"replace","label":"替换","icon":"replace","primary":true,"group":"output","shortcut":{"key":"Enter","mod":true}}]}"#,
        "formula-latex": #"{"params":[],"commands":[]}"#,
        "summarize": #"{"params":[],"commands":[{"id":"copy","label":"复制","icon":"copy","primary":true,"group":"output","shortcut":{"key":"c","mod":true}},{"id":"replace","label":"替换","icon":"replace","group":"output","shortcut":{"key":"Enter","mod":true}}]}"#,
    ]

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

/// The page picture WebKit hands back.
private final class PageImage: @unchecked Sendable {
    var image: NSImage?
}
