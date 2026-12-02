import AppContracts
import AppKit
import SwiftUI
import TooleryCore
import XCTest

@testable import SettingsUI

/// Renders the setup guide, the Settings page and the drag helper to PNG files
/// for a design review, into the folder named by TOOLERY_UI_SNAPSHOTS.
/// Skipped without it: they check nothing, they only draw. Window materials
/// (vibrancy) draw flat here.
final class SettingsUISnapshotTests: XCTestCase {
    private var output: URL!
    private var directory: URL!
    private var scratch: ScratchDefaults!

    override func setUpWithError() throws {
        guard let path = ProcessInfo.processInfo.environment["TOOLERY_UI_SNAPSHOTS"], !path.isEmpty else {
            throw XCTSkip("set TOOLERY_UI_SNAPSHOTS to a folder to render the UI snapshots")
        }
        _ = NSApplication.shared
        output = URL(fileURLWithPath: path, isDirectory: true)
        try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
        directory = try makeTemporaryDirectory()
        scratch = ScratchDefaults()
    }

    override func tearDownWithError() throws {
        scratch?.dispose()
        if let directory { try? FileManager.default.removeItem(at: directory) }
    }

    private func controller(language: String = "zh-Hans") throws -> SettingsController {
        let store = SettingsStore(url: directory.appendingPathComponent("settings.json"))
        var settings = store.current()
        settings.locale = language
        try store.save(settings)
        return SettingsController(store: store, keys: MemoryKeyStore(), defaults: scratch.defaults, hotkeys: RecordingHotkeys())
    }

    func testRenderTheSetupGuide() throws {
        let settings = try controller()
        settings.model.reload()
        for dark in [false, true] {
            for step in SetupGuideModel.Step.allCases {
                let model = SetupGuideModel(settings: settings.model, defaults: scratch.defaults)
                model.step = step
                let view = NSHostingView(rootView: SetupGuideView(model: model))
                view.frame = NSRect(x: 0, y: 0, width: 600, height: 520)
                try render(view, name: "native-guide-\(step.rawValue)-\(step)-\(dark ? "dark" : "light")", dark: dark)
            }
        }
    }

    func testRenderTheSettingsPage() throws {
        let settings = try controller()
        settings.model.reload()
        let previous = UserDefaults.standard.string(forKey: "mainWindowPage")
        UserDefaults.standard.set("settings", forKey: "mainWindowPage")
        defer { UserDefaults.standard.set(previous, forKey: "mainWindowPage") }
        for dark in [false, true] {
            let view = NSHostingView(rootView: MainView(model: settings.model))
            view.frame = NSRect(x: 0, y: 0, width: 880, height: 760)
            try render(view, name: "native-settings-\(dark ? "dark" : "light")", dark: dark)
        }
    }

    func testRenderTheDragHelper() throws {
        for dark in [false, true] {
            let view = PermissionDragHelper.makeContent(hint: Strings(language: "zh-Hans").guideDragHint)
            try render(view, name: "native-draghelper-\(dark ? "dark" : "light")", dark: dark)
        }
    }

    // MARK: - Drawing

    private func render(_ view: NSView, name: String, dark: Bool) throws {
        let window = NSWindow(contentRect: NSRect(origin: NSPoint(x: -20000, y: -20000), size: view.frame.size), styleMask: [.borderless], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        window.backgroundColor = .windowBackgroundColor
        window.isReleasedWhenClosed = false
        window.contentView = view
        window.orderFrontRegardless()
        defer { window.orderOut(nil) }
        view.layoutSubtreeIfNeeded()
        RunLoop.current.run(until: Date().addingTimeInterval(0.5))
        view.layoutSubtreeIfNeeded()
        view.displayIfNeeded()

        let bounds = view.bounds
        if let rep = view.bitmapImageRepForCachingDisplay(in: bounds) {
            view.cacheDisplay(in: bounds, to: rep)
            try rep.representation(using: .png, properties: [:])?.write(to: output.appendingPathComponent("\(name).png"))
        }
        guard let layer = view.layer else { return }
        let scale: CGFloat = 2
        guard let context = CGContext(data: nil, width: Int(bounds.width * scale), height: Int(bounds.height * scale), bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return }
        window.appearance?.performAsCurrentDrawingAppearance {
            context.setFillColor(NSColor.windowBackgroundColor.cgColor)
        }
        context.fill(CGRect(x: 0, y: 0, width: bounds.width * scale, height: bounds.height * scale))
        context.scaleBy(x: scale, y: scale)
        if !view.isFlipped {
            context.translateBy(x: 0, y: bounds.height)
            context.scaleBy(x: 1, y: -1)
        }
        layer.render(in: context)
        if let image = context.makeImage() {
            try NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])?.write(to: output.appendingPathComponent("\(name)-layer.png"))
        }
    }
}
