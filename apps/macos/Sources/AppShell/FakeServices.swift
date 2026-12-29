import AppContracts
import AppKit
import TooleryCore

// Stand-ins for the real services, so the shell runs and can be tried on its
// own: no permissions, no global hotkeys, nothing touched in other apps.
// `TooleryShell.runWithFakeServices()` starts the app with them.

extension TooleryShell {
    /// Runs the app with the fake services. The settings file is
    /// `$TOOLERY_SETTINGS` when set, otherwise the usual one; installed tools
    /// are in "Tools" next to it. `tools`, when given, makes the real tool
    /// settings and main window on that file; the provider check stays fake
    /// either way.
    public static func runWithFakeServices(tools: ((SettingsStore) -> ToolSettings)? = nil) -> Never {
        let environment = ProcessInfo.processInfo.environment
        let settings = environment["TOOLERY_SETTINGS"].map { SettingsStore(url: URL(fileURLWithPath: $0)) } ?? SettingsStore()
        runApp(settings: settings) {
            var services = ShellServices.fake()
            if let tools {
                services.tools = tools(settings)
                services.tools.providerChecker = FakeProviderChecker()
            }
            return services
        }
    }
}

extension ShellServices {
    public static func fake() -> ShellServices {
        ShellServices(
            selection: FakeSelectionService(), capture: FakeCaptureService(), tools: FakeToolSettings(), hotkeys: FakeHotkeyCenter(),
            speech: FakeSpeechService())
    }
}

/// "Selects" a fixed text: `$TOOLERY_FAKE_SELECTION` when set (empty means
/// nothing selected), otherwise two lines of English. Write-back only logs;
/// copy really puts the text on the clipboard.
public final class FakeSelectionService: SelectionService {
    public var text: String?

    public init(text: String? = FakeSelectionService.defaultText) { self.text = text }

    public static var defaultText: String? {
        guard let value = ProcessInfo.processInfo.environment["TOOLERY_FAKE_SELECTION"] else {
            return "The quick brown fox jumps over the lazy dog.\nIt was the best of times, it was the worst of times."
        }
        return value.isEmpty ? nil : value
    }

    public var isTrusted: Bool { true }
    public func requestTrust() { NSLog("Toolery (fake): requestTrust") }

    public func capture(completion: @escaping (Result<SelectionSnapshot?, ErrorInfo>) -> Void) {
        let snapshot = text.map { SelectionSnapshot(text: $0, app: AppInfo(bundleId: "dev.toolery.fake", name: "Fake")) }
        DispatchQueue.main.async { completion(.success(snapshot)) }
    }

    public func replace(_ selection: SelectionSnapshot, with text: String, completion: @escaping (Result<Void, ErrorInfo>) -> Void) {
        NSLog("Toolery (fake): replace %@ with %@", selection.text, text)
        DispatchQueue.main.async { completion(.success(())) }
    }

    public func insert(_ text: String, after selection: SelectionSnapshot, completion: @escaping (Result<Void, ErrorInfo>) -> Void) {
        NSLog("Toolery (fake): insert %@ after %@", text, selection.text)
        DispatchQueue.main.async { completion(.success(())) }
    }

    public func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }
}

/// "Captures" a picture of a formula drawn on the spot, and "recognises" its text.
public final class FakeCaptureService: CaptureService {
    public static let formula = "E = mc² + ∑ 1/n²"

    public init() {}

    public var hasPermission: Bool { true }
    public func requestPermission() { NSLog("Toolery (fake): requestPermission") }

    public func captureRegion(completion: @escaping (Result<Data?, ErrorInfo>) -> Void) {
        let png = Self.testImage()
        DispatchQueue.main.async { completion(.success(png)) }
    }

    public func recognizeText(in image: Data, completion: @escaping (Result<JSONValue, ErrorInfo>) -> Void) {
        let line: JSONValue = ["text": .string(Self.formula), "box": ["x": 0.05, "y": 0.3, "width": 0.9, "height": 0.4], "confidence": 0.9]
        DispatchQueue.main.async { completion(.success(["text": .string(Self.formula), "lines": [line], "languages": ["en"]])) }
    }

    /// A 360×120 PNG with the formula in black on white.
    public static func testImage() -> Data? {
        guard let bitmap = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: 360, pixelsHigh: 120, bitsPerSample: 8, samplesPerPixel: 4,
            hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
        else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        NSColor.white.setFill()
        NSRect(x: 0, y: 0, width: 360, height: 120).fill()
        (formula as NSString).draw(at: NSPoint(x: 24, y: 40), withAttributes: [.font: NSFont.systemFont(ofSize: 32), .foregroundColor: NSColor.black])
        NSGraphicsContext.restoreGraphicsState()
        return bitmap.representation(using: .png, properties: [:])
    }
}

/// Makes no sound: remembers what it was asked to read, and "reads" it until it is stopped.
public final class FakeSpeechService: SpeechService {
    /// What is being read; nil after a stop.
    public private(set) var speaking: String?
    /// The language given with it.
    public private(set) var language: String?

    public init() {}

    public func speak(_ text: String, language: String?) {
        stop()
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        NSLog("Toolery (fake): speak %@ (%@)", text, language ?? "no language")
        speaking = text
        self.language = language
    }

    public func stop() {
        speaking = nil
        language = nil
    }
}

/// Every tool enabled, in the order the core lists them.
public final class FakeToolSettings: ToolSettings {
    public var onChange: (() -> Void)?
    public var library: ToolLibrary?
    public var providerChecker: ProviderChecker? = FakeProviderChecker()

    public init() {}

    public func tools(for tools: [ToolSummary]) -> [ToolEntry] { tools.map { ToolEntry(toolId: $0.id) } }

    public func showMainWindow() {
        NSLog("Toolery (fake): main window for %@", (library?.tools ?? []).map(\.id).joined(separator: ", "))
    }

    public func showSetupGuideIfNeeded() -> Bool { false }
}

/// Every provider "answers" after a moment, without any request.
public final class FakeProviderChecker: ProviderChecker {
    public init() {}

    public func check(_ providerId: String, completion: @escaping (Result<ProviderCheck, ErrorInfo>) -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
            completion(.success(ProviderCheck(provider: providerId, model: "fake", latencyMs: 600, text: "OK")))
        }
    }
}

/// No global hotkeys: a second menu bar item ("Toolery Debug") whose items stand in for them.
public final class FakeHotkeyCenter: NSObject, HotkeyCenter {
    public var onPanel: (() -> Void)?
    public var onTool: ((String) -> Void)?
    public var onToolScreenshot: ((String) -> Void)?
    private var toolIds: [String] = []
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)

    public override init() {
        super.init()
        item.button?.title = "Toolery Debug"
        rebuildMenu()
    }

    public func setTools(_ toolIds: [String]) {
        self.toolIds = toolIds
        rebuildMenu()
    }

    /// ⌃⌥Space for the panel, ⌃⌥1… for the tools, like the debug menu.
    public func showHotkey(forTool toolId: String?, in item: NSMenuItem) {
        guard let toolId else {
            item.keyEquivalent = " "
            item.keyEquivalentModifierMask = [.control, .option]
            return
        }
        guard let index = toolIds.firstIndex(of: toolId), index < 9 else { return }
        item.keyEquivalent = "\(index + 1)"
        item.keyEquivalentModifierMask = [.control, .option]
    }

    /// ⌥⌘Z, the default.
    public var followUpUndo: KeyCombo? { KeyCombo(keyCode: 6, modifiers: KeyCombo.command | KeyCombo.option, label: "⌥⌘Z") }

    /// Fires the panel hotkey, as the menu item does.
    public func pressPanel() { onPanel?() }
    /// Fires a tool's hotkey, as its menu item does.
    public func pressTool(_ toolId: String) { onTool?(toolId) }
    /// Fires a tool's screenshot hotkey, as its menu item does.
    public func pressToolScreenshot(_ toolId: String) { onToolScreenshot?(toolId) }

    private func rebuildMenu() {
        let menu = NSMenu()
        let panel = menu.addItem(withTitle: "Panel hotkey", action: #selector(panelItem), keyEquivalent: "")
        panel.target = self
        for id in toolIds {
            let tool = menu.addItem(withTitle: "Tool hotkey: \(id)", action: #selector(toolItem(_:)), keyEquivalent: "")
            tool.target = self
            tool.representedObject = id
        }
        for id in toolIds {
            let shot = menu.addItem(withTitle: "Screenshot hotkey: \(id)", action: #selector(screenshotItem(_:)), keyEquivalent: "")
            shot.target = self
            shot.representedObject = id
        }
        item.menu = menu
    }

    @objc private func panelItem() { pressPanel() }

    @objc private func toolItem(_ sender: NSMenuItem) {
        if let id = sender.representedObject as? String { pressTool(id) }
    }

    @objc private func screenshotItem(_ sender: NSMenuItem) {
        if let id = sender.representedObject as? String { pressToolScreenshot(id) }
    }
}
