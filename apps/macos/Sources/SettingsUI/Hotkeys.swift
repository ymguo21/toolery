import Foundation
import KeyboardShortcuts
import TooleryCore

/// The names under which KeyboardShortcuts stores the shortcuts
/// (`UserDefaults` key `KeyboardShortcuts_<name>`). None has a default: the
/// user records every one of them.
enum HotkeyNames {
    /// The unified panel.
    static let panel = "panel"

    /// One tool. Tool ids are `[a-z0-9][a-z0-9-]*`, so the name never
    /// contains the dot KeyboardShortcuts forbids, and the prefix keeps it
    /// apart from `panel`.
    static func tool(_ toolId: String) -> String { "tool-" + toolId }

    /// One tool's screenshot hotkey: a region screenshot, recognised, for the tool.
    static func screenshot(_ toolId: String) -> String { "shot-" + toolId }

    /// Only tools that take text get a screenshot hotkey: for an image-only
    /// tool the plain hotkey already takes a screenshot when nothing is selected.
    static func hasScreenshot(_ tool: ToolSummary) -> Bool { tool.input.contains("text") }
}

/// The few calls into KeyboardShortcuts, behind a protocol so tests can check
/// which names are listened to without registering real global hotkeys.
protocol HotkeyBackend: AnyObject {
    /// Calls `action` when the shortcut recorded under `name` is pressed. The
    /// library registers the hotkey with the system only once a shortcut is
    /// recorded, and follows later recordings by itself.
    func listen(_ name: String, action: @escaping () -> Void)
    func stopListening(_ name: String)
    /// The recorded shortcut as text, e.g. "⌥T".
    func label(_ name: String) -> String?
}

/// KeyboardShortcuts is main-actor isolated; every call here comes from the
/// main thread (the shell and the settings window), which `assumeIsolated`
/// states and checks.
final class KeyboardShortcutsBackend: HotkeyBackend {
    func listen(_ name: String, action: @escaping () -> Void) {
        MainActor.assumeIsolated {
            KeyboardShortcuts.onKeyDown(for: KeyboardShortcuts.Name(name), action: action)
        }
    }

    func stopListening(_ name: String) {
        MainActor.assumeIsolated {
            KeyboardShortcuts.removeHandler(for: KeyboardShortcuts.Name(name))
        }
    }

    func label(_ name: String) -> String? {
        MainActor.assumeIsolated {
            KeyboardShortcuts.getShortcut(for: KeyboardShortcuts.Name(name))?.description
        }
    }
}
