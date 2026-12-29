import AppKit
import ScreenCaptureKit
import XCTest

/// How the UI snapshots are taken: real windows on the main screen, in front
/// of a backdrop of our own, captured with ScreenCaptureKit so that the
/// translucent frame looks as it does on screen. Only the backdrop and the windows under
/// test are in a capture, never anything else that is on the screen.
///
/// The snapshots check nothing; they draw the interface for a design review.
/// They run only when TOOLERY_UI_SNAPSHOTS names a folder for the PNG files
/// and the app that runs the tests (a terminal, say) may record the screen.
/// While they run, their windows come to the front for about a minute.
enum Snapshot {
    /// The folder for the PNG files. Throws XCTSkip when the snapshots cannot run.
    static func folder() throws -> URL {
        guard let path = ProcessInfo.processInfo.environment["TOOLERY_UI_SNAPSHOTS"], !path.isEmpty else {
            throw XCTSkip("set TOOLERY_UI_SNAPSHOTS to a folder to render the UI snapshots")
        }
        guard CGPreflightScreenCaptureAccess() else {
            throw XCTSkip("the UI snapshots need Screen Recording for the app that runs the tests")
        }
        _ = NSApplication.shared
        // While the screen is locked, windows cannot become active: they are drawn inactive.
        let session = CGSessionCopyCurrentDictionary() as? [String: Any]
        print("Snapshot: screen locked: \((session?["CGSSessionScreenIsLocked"] as? Bool) ?? false)")
        let url = URL(fileURLWithPath: path, isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    /// The interface languages to draw: TOOLERY_UI_SNAPSHOTS_LOCALES (comma-separated), else Chinese and English.
    static var locales: [String] {
        let value = ProcessInfo.processInfo.environment["TOOLERY_UI_SNAPSHOTS_LOCALES"] ?? ""
        let listed = value.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        return listed.isEmpty ? ["zh-Hans", "en"] : listed
    }

    /// The palettes to draw: TOOLERY_UI_SNAPSHOTS_PALETTES (comma-separated), else the default one.
    static var palettes: [String] {
        let value = ProcessInfo.processInfo.environment["TOOLERY_UI_SNAPSHOTS_PALETTES"] ?? ""
        let listed = value.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        return listed.isEmpty ? ["neutral"] : listed
    }

    /// The end of a file name: the appearance, and the palette unless it is the default one.
    static func suffix(dark: Bool, palette: String) -> String {
        (dark ? "dark" : "light") + (palette == "neutral" ? "" : "-\(palette)")
    }

    static func isChinese(_ locale: String) -> Bool { locale.hasPrefix("zh") }

    /// The language in file names: "zh" or "en".
    static func code(_ locale: String) -> String { isChinese(locale) ? "zh" : "en" }

    /// The part of the main screen the snapshots use, in screen coordinates:
    /// the top left of its visible frame (below the menu bar, beside the Dock).
    static let stage: NSRect = {
        let visible = NSScreen.screens.first?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        let size = NSSize(width: min(1000, visible.width - 40), height: min(860, visible.height - 20))
        return NSRect(x: visible.minX + 20, y: visible.maxY - 10 - size.height, width: size.width, height: size.height)
    }()

    /// Places `window` with its top-left corner `inset` points inside the stage's top-left corner.
    static func place(_ window: NSWindow, inset: CGFloat = 70) {
        window.setFrameTopLeftPoint(NSPoint(x: stage.minX + inset, y: stage.maxY - inset))
    }

    /// The area to capture around `window`: its frame and room for its shadow.
    static func area(around window: NSWindow, margin: CGFloat = 36) -> NSRect {
        window.frame.insetBy(dx: -margin, dy: -margin).intersection(stage)
    }

    /// Lets the run loop work (layout, web content, the window server) for a while.
    static func settle(_ seconds: TimeInterval) {
        RunLoop.current.run(until: Date().addingTimeInterval(seconds))
    }

    /// Runs one scene; a failure is reported and the other scenes still run.
    static func attempt(_ name: String, file: StaticString = #filePath, line: UInt = #line, _ scene: () throws -> Void) {
        do {
            try scene()
        } catch {
            print("Snapshot: \(name): failed: \(error)")
            XCTFail("\(name): \(error)", file: file, line: line)
        }
    }

    /// A borderless window over the stage with a wallpaper-like gradient,
    /// behind the windows under test, for the frame to show something.
    static func backdrop(dark: Bool) -> NSWindow {
        let window = NSWindow(contentRect: stage, styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.hasShadow = false
        window.contentView = WallpaperView(frame: NSRect(origin: .zero, size: stage.size), dark: dark)
        window.orderFrontRegardless()
        return window
    }

    /// Captures the backdrop and `windows` inside `area` (screen coordinates) to `<name>.png` in `folder`.
    static func capture(_ windows: [NSWindow], backdrop: NSWindow, area: NSRect, name: String, into folder: URL, test: XCTestCase) throws {
        let ids = Set(([backdrop] + windows).map { CGWindowID($0.windowNumber) })
        // ScreenCaptureKit measures from the top left of the display, AppKit from the bottom left of the main screen.
        let mainHeight = NSScreen.screens.first?.frame.height ?? 0
        let source = CGRect(x: area.minX, y: mainHeight - area.maxY, width: area.width, height: area.height)
        let box = CaptureBox()
        let done = test.expectation(description: "capture \(name)")
        Task {
            do {
                // The window server may list a window that was just ordered in a moment later.
                var content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                for _ in 0..<10 where content.windows.filter({ ids.contains($0.windowID) }).count < ids.count {
                    try await Task.sleep(nanoseconds: 200_000_000)
                    content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                }
                guard let display = content.displays.first(where: { $0.displayID == CGMainDisplayID() }) else {
                    throw SnapshotError("no main display to capture")
                }
                let included = content.windows.filter { ids.contains($0.windowID) }
                guard included.count == ids.count else { throw SnapshotError("\(name): only \(included.count) of \(ids.count) windows are on screen") }
                let filter = SCContentFilter(display: display, including: included)
                let configuration = SCStreamConfiguration()
                let scale = CGFloat(filter.pointPixelScale)
                configuration.sourceRect = source
                configuration.width = Int((area.width * scale).rounded())
                configuration.height = Int((area.height * scale).rounded())
                configuration.showsCursor = false
                box.image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
            } catch {
                box.error = error
            }
            done.fulfill()
        }
        test.wait(for: [done], timeout: 30)
        if let error = box.error { throw error }
        guard let image = box.image else { throw SnapshotError("\(name): no image") }
        let data = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
        try XCTUnwrap(data).write(to: folder.appendingPathComponent("\(name).png"))
    }
}

struct SnapshotError: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

/// What a capture task hands back to the waiting test.
private final class CaptureBox: @unchecked Sendable {
    var image: CGImage?
    var error: Error?
}

/// A soft diagonal gradient with a few blurred colour fields, like the system wallpapers.
private final class WallpaperView: NSView {
    private let dark: Bool

    init(frame: NSRect, dark: Bool) {
        self.dark = dark
        super.init(frame: frame)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func draw(_ dirtyRect: NSRect) {
        let base: [NSColor] = dark
            ? [NSColor(calibratedRed: 0.06, green: 0.08, blue: 0.20, alpha: 1), NSColor(calibratedRed: 0.17, green: 0.10, blue: 0.30, alpha: 1), NSColor(calibratedRed: 0.05, green: 0.20, blue: 0.30, alpha: 1)]
            : [NSColor(calibratedRed: 0.80, green: 0.87, blue: 0.99, alpha: 1), NSColor(calibratedRed: 0.93, green: 0.84, blue: 0.96, alpha: 1), NSColor(calibratedRed: 0.99, green: 0.89, blue: 0.80, alpha: 1)]
        NSGradient(colors: base)?.draw(in: bounds, angle: -35)
        let fields: [(CGFloat, CGFloat, CGFloat, NSColor)] = dark
            ? [(0.25, 0.70, 0.35, .systemIndigo), (0.80, 0.30, 0.30, .systemTeal), (0.60, 0.85, 0.25, .systemPink)]
            : [(0.20, 0.75, 0.35, .systemBlue), (0.85, 0.25, 0.30, .systemOrange), (0.60, 0.80, 0.25, .systemPink)]
        for (x, y, radius, color) in fields {
            let center = NSPoint(x: bounds.width * x, y: bounds.height * y)
            NSGradient(starting: color.withAlphaComponent(dark ? 0.45 : 0.35), ending: color.withAlphaComponent(0))?
                .draw(fromCenter: center, radius: 0, toCenter: center, radius: bounds.width * radius, options: [])
        }
    }
}
