import AppKit
import Foundation
import TooleryCore

// The seams between the three parts of the app, so they can be written and
// tested apart:
//
//   AppShell      the shell: menu bar item, panel, tool list, web view, toolbar
//   HostServices  reads the selection, writes back, takes screenshots, runs OCR,
//                 reads text aloud
//   SettingsUI    the main window, the tool list settings and the hotkeys
//
// The shell only knows these protocols. Every completion handler is called on
// the main thread, exactly once.

// MARK: - Selection and write-back

/// The text the user had selected when a tool was invoked.
public struct SelectionSnapshot {
    public var text: String
    /// The app the text came from.
    public var app: AppInfo?
    /// Whatever the service needs to write back to the same place. Opaque to the shell.
    public var token: Any?

    public init(text: String, app: AppInfo? = nil, token: Any? = nil) {
        self.text = text
        self.app = app
        self.token = token
    }
}

public protocol SelectionService: AnyObject {
    /// Whether Accessibility access is granted. Does not prompt.
    var isTrusted: Bool { get }
    /// Shows the system prompt that leads the user to the Accessibility settings.
    func requestTrust()

    /// Reads the selection of the frontmost app. `nil` means nothing is selected.
    /// The shell calls this before it shows the panel, while the source app
    /// still has the keyboard.
    func capture(completion: @escaping (Result<SelectionSnapshot?, ErrorInfo>) -> Void)

    /// Replaces the selection `capture` returned with `text`. The shell has
    /// already closed the panel; the service makes sure the source app is in
    /// front before it writes.
    func replace(_ selection: SelectionSnapshot, with text: String, completion: @escaping (Result<Void, ErrorInfo>) -> Void)

    /// Inserts `text` right after that selection, leaving the selected text in place.
    func insert(_ text: String, after selection: SelectionSnapshot, completion: @escaping (Result<Void, ErrorInfo>) -> Void)

    /// Puts `text` on the general clipboard, as the user's own copy would.
    func copy(_ text: String)
}

// MARK: - Screenshots and OCR

public protocol CaptureService: AnyObject {
    /// Whether Screen Recording access is granted. Does not prompt.
    var hasPermission: Bool { get }
    /// Shows the system prompt for Screen Recording access (the system shows it once per process).
    func requestPermission()

    /// Gets the first screenshot ready ahead of time, in the background, when
    /// the permission is granted. Called once, a moment after launch.
    func prepare()

    /// Lets the user pick a region of the screen with the system's own picker.
    /// PNG data, or `nil` when the user cancelled.
    func captureRegion(completion: @escaping (Result<Data?, ErrorInfo>) -> Void)

    /// Recognises the text in an image. The value is an `OcrResult` of the
    /// protocol (`packages/protocol/src/core.ts`), ready for `PipelineInput.text(ocr:)`.
    func recognizeText(in image: Data, completion: @escaping (Result<JSONValue, ErrorInfo>) -> Void)
}

extension CaptureService {
    public func prepare() {}
}

// MARK: - Speech

/// Reads text aloud with the voices on this Mac, offline. Used on the main thread.
public protocol SpeechService: AnyObject {
    /// Starts reading `text`, in place of whatever is being read, and returns
    /// at once. `language` is a BCP 47 tag; nil lets the service detect the
    /// language. Text of only whitespace just stops.
    func speak(_ text: String, language: String?)
    /// Stops reading immediately. Does nothing when nothing is being read.
    func stop()
}

// MARK: - Tools and hotkeys

/// One row of the user's tool list.
public struct ToolEntry: Equatable {
    public var toolId: String
    public var enabled: Bool

    public init(toolId: String, enabled: Bool = true) {
        self.toolId = toolId
        self.enabled = enabled
    }
}

public protocol ToolSettings: AnyObject {
    /// The tools in the order the user wants them, for the tools given.
    /// A tool the user has never arranged comes last and is enabled.
    func tools(for tools: [ToolSummary]) -> [ToolEntry]
    /// Called on the main thread when the list, a hotkey or any other setting changed.
    var onChange: (() -> Void)? { get set }
    /// The loaded tools, which the main window lists, installs into and
    /// removes from. The shell sets it once the core runs.
    var library: ToolLibrary? { get set }
    /// What the main window's "Check" button uses. The shell sets it once the core runs.
    var providerChecker: ProviderChecker? { get set }
    /// Opens the main window (tools, AI providers, settings) and makes the
    /// app a regular one with a Dock icon until the window closes.
    func showMainWindow()
    /// Opens the setup guide (moving the app to Applications, permissions,
    /// an AI provider, the panel's hotkey) when the user has not finished it
    /// yet. Returns whether it opened.
    func showSetupGuideIfNeeded() -> Bool
}

/// Checks that an AI provider answers.
public protocol ProviderChecker: AnyObject {
    /// Sends one short message to the provider `providerId` of the current settings.
    func check(_ providerId: String, completion: @escaping (Result<ProviderCheck, ErrorInfo>) -> Void)
}

public protocol HotkeyCenter: AnyObject {
    /// The global hotkey of the unified panel was pressed.
    var onPanel: (() -> Void)? { get set }
    /// The global hotkey of one tool was pressed (tool id).
    var onTool: ((String) -> Void)? { get set }
    /// The screenshot hotkey of one tool was pressed (tool id): take a
    /// region screenshot and give it to the tool, whatever is selected.
    var onToolScreenshot: ((String) -> Void)? { get set }
    /// Listens for the hotkeys and screenshot hotkeys of exactly these tools.
    /// Call again when the list changes.
    func setTools(_ toolIds: [String])
    /// Shows a hotkey on a menu item the way macOS shows shortcuts, at the
    /// item's right edge: the tool's, or the panel's when `toolId` is nil.
    /// Nothing when none is recorded; it follows later recordings.
    func showHotkey(forTool toolId: String?, in item: NSMenuItem)
    /// The shortcut that undoes the last follow-up revision while the panel
    /// has the keyboard (⌥⌘Z unless the user recorded another), `nil` when
    /// the user cleared it. Not a global hotkey: the shell matches it itself.
    var followUpUndo: KeyCombo? { get }
}
