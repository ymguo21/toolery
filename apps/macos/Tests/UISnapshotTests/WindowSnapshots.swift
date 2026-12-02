import AppContracts
import AppKit
import SwiftUI
import TooleryCore
import XCTest

@testable import SettingsUI

/// The main window's three pages, the setup guide's steps and the helper
/// that is dragged into System Settings, in light and dark appearance. The
/// app is made active first, so the windows draw as they do in use.
final class WindowSnapshots: XCTestCase {
    private var directory: URL!
    private var scratch: ScratchDefaults!
    private var host: CoreHost?

    override func tearDownWithError() throws {
        host?.shutdown()
        scratch?.dispose()
        if let directory { try? FileManager.default.removeItem(at: directory) }
    }

    func testTheWindows() throws {
        let folder = try Snapshot.folder()
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("toolery-snapshots-\(UUID().uuidString.prefix(8))", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        scratch = ScratchDefaults()
        let settingsURL = directory.appendingPathComponent("settings.json")
        let keys = MemoryKeyStore()
        keys.keys["ai-1a2b3c4d"] = "sk-snapshot"
        let host = try CoreHost.bundled(settings: { HostSettings() }, credentials: MemoryCredentialStore(), logger: RecordingLogger())
        self.host = host
        let library = ToolLibrary(host: host, discovery: ToolDiscovery(bundledDirectory: CoreHost.Bundled.toolsDirectory, userDirectory: directory.appendingPathComponent("Tools", isDirectory: true)))

        NSApp.setActivationPolicy(.accessory)
        let previousPage = UserDefaults.standard.string(forKey: "mainWindowPage")
        defer { UserDefaults.standard.set(previousPage, forKey: "mainWindowPage") }

        for locale in Snapshot.locales {
            // The interface language comes from the settings file.
            let settingsText = Self.settings.replacingOccurrences(of: #""locale": "zh-Hans""#, with: #""locale": "\#(locale)""#)
            try Data(settingsText.utf8).write(to: settingsURL)
            let prefix = Snapshot.code(locale)

            for dark in [false, true] {
                let suffix = dark ? "dark" : "light"
                NSApp.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
                let backdrop = Snapshot.backdrop(dark: dark)
                defer { backdrop.orderOut(nil) }

                // The page shown comes from the defaults when the window's state is made.
                for page in MainPage.allCases {
                    UserDefaults.standard.set(page.rawValue, forKey: "mainWindowPage")
                    let controller = SettingsController(store: SettingsStore(url: settingsURL), keys: keys, defaults: scratch.defaults, hotkeys: SilentHotkeys())
                    controller.library = library
                    controller.model.reload()
                    let window = controller.makeWindow()
                    let name = "window-\(prefix)-\(page.rawValue)-\(suffix)"
                    Snapshot.attempt(name) { try show(window, name: name, backdrop: backdrop, into: folder, settle: 1.2) }
                }

                let settings = SettingsController(store: SettingsStore(url: settingsURL), keys: keys, defaults: scratch.defaults, hotkeys: SilentHotkeys())
                settings.library = library
                settings.model.reload()
                for step in SetupGuideModel.Step.allCases {
                    let guide = SetupGuideModel(settings: settings.model, defaults: scratch.defaults)
                    guide.step = step
                    // Like the guide's window in SettingsController.
                    let window = NSWindow(contentViewController: NSHostingController(rootView: SetupGuideView(model: guide)))
                    window.styleMask = [.titled, .closable, .fullSizeContentView]
                    window.titlebarAppearsTransparent = true
                    window.titleVisibility = .hidden
                    window.isReleasedWhenClosed = false
                    let name = "guide-\(prefix)-\(step.rawValue)-\(step)-\(suffix)"
                    Snapshot.attempt(name) { try show(window, name: name, backdrop: backdrop, into: folder, settle: 0.8) }
                }

                // Like PermissionDragHelper.show.
                let helper = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 300, height: 76), styleMask: [.nonactivatingPanel, .borderless], backing: .buffered, defer: false)
                helper.backgroundColor = .clear
                helper.isOpaque = false
                helper.hasShadow = true
                helper.isReleasedWhenClosed = false
                helper.contentView = PermissionDragHelper.makeContent(hint: Strings(language: locale).guideDragHint)
                let name = "draghelper-\(prefix)-\(suffix)"
                Snapshot.attempt(name) { try show(helper, name: name, backdrop: backdrop, into: folder, settle: 0.6) }
            }
        }
    }

    /// Shows the window on the stage, waits, captures, hides it.
    private func show(_ window: NSWindow, name: String, backdrop: NSWindow, into folder: URL, settle: TimeInterval) throws {
        Snapshot.place(window)
        activate()
        window.makeKeyAndOrderFront(nil)
        Snapshot.settle(settle)
        // SwiftUI sizes a window once it is on screen; place it again at its final size.
        Snapshot.place(window)
        Snapshot.settle(0.2)
        if !NSApp.isActive || !window.isKeyWindow {
            print("Snapshot: \(name): drawn inactive (app active: \(NSApp.isActive), key window: \(window.isKeyWindow))")
        }
        defer { window.orderOut(nil) }
        try Snapshot.capture([window], backdrop: backdrop, area: Snapshot.area(around: window, margin: 48), name: name, into: folder, test: self)
    }

    /// Makes the test process the active app, as Toolery is while its windows are open; waits up to two seconds.
    private func activate() {
        guard !NSApp.isActive else { return }
        NSApp.forceActivate()
        let deadline = Date().addingTimeInterval(2)
        while !NSApp.isActive && Date() < deadline { Snapshot.settle(0.1) }
    }

    /// Two providers, Chinese interface.
    private static let settings = #"""
    {
      "ai": {
        "providers": [
          { "id": "ai-1a2b3c4d", "name": "OpenAI", "kind": "openai-compatible", "baseUrl": "https://api.openai.com/v1", "model": "gpt-6-luna" },
          { "id": "ai-5e6f7a8b", "name": "Claude", "kind": "anthropic", "baseUrl": "https://api.anthropic.com", "model": "claude-haiku-5-5" }
        ]
      },
      "locale": "zh-Hans",
      "toolProviders": { "grammar-review": "ai-5e6f7a8b" }
    }
    """#
}
