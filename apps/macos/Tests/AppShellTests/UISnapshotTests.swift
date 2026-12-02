import AppKit
import TooleryCore
import WebKit
import XCTest

@testable import AppShell

/// Renders the result views and the follow-up bar to PNG files for a design
/// review, into the folder named by TOOLERY_UI_SNAPSHOTS. Skipped without it:
/// they check nothing, they only draw. The views are the real bundled ones in
/// a real WKWebView, fed the messages of UISnapshotFixtures.swift.
final class UISnapshotTests: XCTestCase {
    private var output: URL!

    override func setUpWithError() throws {
        guard let path = ProcessInfo.processInfo.environment["TOOLERY_UI_SNAPSHOTS"], !path.isEmpty else {
            throw XCTSkip("set TOOLERY_UI_SNAPSHOTS to a folder to render the UI snapshots")
        }
        output = URL(fileURLWithPath: path, isDirectory: true)
        try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    }

    // MARK: - Web views

    func testRenderTheResultViews() throws {
        let core = try XCTUnwrap(ViewFiles.coreDirectory)
        let tools = try XCTUnwrap(CoreHost.Bundled.toolsDirectory)
        let handler = ViewSchemeHandler(coreViews: core)
        handler.toolViews = [
            "translate": tools.appendingPathComponent("translate/view", isDirectory: true),
            "formula-latex": tools.appendingPathComponent("formula-latex/view", isDirectory: true),
        ]
        for scene in UISnapshotFixtures.scenes {
            try renderPage(scene, handler: handler)
        }
    }

    private func renderPage(_ scene: UISnapshotFixtures.Scene, handler: ViewSchemeHandler) throws {
        let parts = scene.page.split(separator: ":").map(String.init)
        let location: ViewFiles.Location = parts[0] == "core" ? .core(parts[1]) : .tool(directory: "view", page: "index.html")
        let page = try XCTUnwrap(ViewFiles.pageURL(toolId: parts[1], location: location))

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.setURLSchemeHandler(handler, forURLScheme: ViewFiles.scheme)
        configuration.userContentController.add(SilentMessages(), name: "toolery")
        let size = NSSize(width: 500, height: scene.height)
        let webView = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: configuration)
        webView.setValue(false, forKey: "drawsBackground")
        let window = Self.offscreenWindow(size: size, dark: scene.name.hasSuffix("-dark"))
        window.contentView = webView

        let loaded = expectation(description: "\(scene.name) loaded")
        let delegate = LoadDelegate { loaded.fulfill() }
        webView.navigationDelegate = delegate
        webView.load(URLRequest(url: page))
        wait(for: [loaded], timeout: 20)

        for message in scene.messages {
            let sent = expectation(description: "\(scene.name) message")
            webView.evaluateJavaScript("window.__tooleryReceive(\(message)); true") { _, error in
                if let error { XCTFail("\(scene.name): \(error)") }
                sent.fulfill()
            }
            wait(for: [sent], timeout: 10)
            Self.settle(0.25)
        }
        // Fonts (KaTeX) and the last layout.
        Self.settle(1.0)

        let shot = expectation(description: "\(scene.name) snapshot")
        var image: NSImage?
        webView.takeSnapshot(with: nil) { result, error in
            if let error { XCTFail("\(scene.name): \(error)") }
            image = result
            shot.fulfill()
        }
        wait(for: [shot], timeout: 10)
        try Self.writePNG(try XCTUnwrap(image), to: output.appendingPathComponent("web-\(scene.name).png"))
        window.orderOut(nil)
        withExtendedLifetime(delegate) {}
    }

    // MARK: - The follow-up bar

    func testRenderTheFollowUpBar() throws {
        let declared = ToolSummary.FollowUp(step: "answer", placeholder: nil)
        for dark in [false, true] {
            let suffix = dark ? "dark" : "light"
            let states: [(String, FollowUpState, String, Bool)] = [
                ("empty", FollowUpState(available: true), "", false),
                ("focused", FollowUpState(available: true, undoable: 1), "把第二段改得更口语一些，\n并且去掉最后一句。\n保留标题。", true),
                ("running", FollowUpState(available: true, pending: FollowUpState.Pending(instruction: "x", status: "running", kind: "revision"), undoable: 1), "", false),
                ("disabled", FollowUpState(available: false), "", false),
            ]
            for (name, state, text, focus) in states {
                let bar = FollowUpBar(declared: declared, strings: Strings(locale: "zh-Hans"))
                bar.update(state)
                bar.text = text
                let size = NSSize(width: 500, height: bar.wantedHeight)
                bar.frame = NSRect(origin: .zero, size: size)
                let window = Self.offscreenWindow(size: size, dark: dark)
                window.contentView = bar
                if focus { window.makeFirstResponder(bar.textView) }
                try Self.renderNative(bar, name: "native-followup-\(name)-\(suffix)", into: output)
                window.orderOut(nil)
            }
        }
    }

    // MARK: - Helpers

    /// A borderless window far off screen, with a plain stand-in for the panel's material.
    static func offscreenWindow(size: NSSize, dark: Bool) -> NSWindow {
        let window = NSWindow(contentRect: NSRect(origin: NSPoint(x: -20000, y: -20000), size: size), styleMask: [.borderless], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        window.backgroundColor = dark ? NSColor(white: 0.17, alpha: 1) : NSColor(white: 0.93, alpha: 1)
        window.isReleasedWhenClosed = false
        window.orderFrontRegardless()
        return window
    }

    static func settle(_ seconds: TimeInterval) {
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
    }

    /// Draws `view` twice (AppKit's cached display, and its layer tree) so the
    /// review can use whichever shows the layer-drawn parts faithfully.
    static func renderNative(_ view: NSView, name: String, into folder: URL) throws {
        view.layoutSubtreeIfNeeded()
        view.displayIfNeeded()
        settle(0.3)
        view.displayIfNeeded()
        let bounds = view.bounds
        if let rep = view.bitmapImageRepForCachingDisplay(in: bounds) {
            view.cacheDisplay(in: bounds, to: rep)
            if let data = rep.representation(using: .png, properties: [:]) {
                try data.write(to: folder.appendingPathComponent("\(name).png"))
            }
        }
        guard let layer = view.layer else { return }
        let scale: CGFloat = 2
        let width = Int(bounds.width * scale)
        let height = Int(bounds.height * scale)
        guard width > 0, height > 0,
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return }
        if let background = view.window?.backgroundColor.cgColor {
            context.setFillColor(background)
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        }
        context.scaleBy(x: scale, y: scale)
        if !view.isFlipped {
            // CALayer draws top-down; AppKit's unflipped views have their origin at the bottom.
            context.translateBy(x: 0, y: bounds.height)
            context.scaleBy(x: 1, y: -1)
        }
        layer.render(in: context)
        if let image = context.makeImage() {
            let rep = NSBitmapImageRep(cgImage: image)
            try rep.representation(using: .png, properties: [:])?.write(to: folder.appendingPathComponent("\(name)-layer.png"))
        }
    }

    static func writePNG(_ image: NSImage, to url: URL) throws {
        guard let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
              let data = rep.representation(using: .png, properties: [:]) else {
            throw NSError(domain: "UISnapshot", code: 1)
        }
        try data.write(to: url)
    }
}

/// Takes the view's messages and drops them.
private final class SilentMessages: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {}
}

private final class LoadDelegate: NSObject, WKNavigationDelegate {
    let done: () -> Void
    init(done: @escaping () -> Void) { self.done = done }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { done() }
}
