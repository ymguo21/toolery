import AppContracts
import AppKit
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

    /// Undo the last follow-up revision, inside the panel. Recorded like the
    /// hotkeys but never registered with the system: the shell matches it.
    static let followUpUndo = "followUpUndo"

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
    /// The recorded shortcut as a key code and modifiers, for shortcuts the shell matches itself.
    func combo(_ name: String) -> KeyCombo?
    /// Shows the shortcut recorded under `name` on a menu item, as its key equivalent, and keeps it up to date.
    func showShortcut(_ name: String, in item: NSMenuItem)
    /// Records ⌥⌘Z for the follow-up undo the first time the app runs; a
    /// shortcut the user cleared later stays cleared.
    func installFollowUpUndoDefault(defaults: UserDefaults)
}

extension HotkeyBackend {
    func combo(_ name: String) -> KeyCombo? { nil }
    func showShortcut(_ name: String, in item: NSMenuItem) {}
    func installFollowUpUndoDefault(defaults: UserDefaults) {}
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

    func showShortcut(_ name: String, in item: NSMenuItem) {
        MainActor.assumeIsolated {
            item.setShortcut(for: KeyboardShortcuts.Name(name))
        }
    }

    func combo(_ name: String) -> KeyCombo? {
        MainActor.assumeIsolated {
            guard let shortcut = KeyboardShortcuts.getShortcut(for: KeyboardShortcuts.Name(name)) else { return nil }
            let modifiers = shortcut.modifiers.intersection([.command, .option, .control, .shift]).rawValue
            return KeyCombo(keyCode: UInt16(shortcut.carbonKeyCode), modifiers: modifiers, label: shortcut.description)
        }
    }

    func installFollowUpUndoDefault(defaults: UserDefaults) {
        let flag = "followUpUndo.defaultInstalled"
        guard !defaults.bool(forKey: flag) else { return }
        defaults.set(true, forKey: flag)
        MainActor.assumeIsolated {
            let name = KeyboardShortcuts.Name(HotkeyNames.followUpUndo)
            if KeyboardShortcuts.getShortcut(for: name) == nil {
                KeyboardShortcuts.setShortcut(KeyboardShortcuts.Shortcut(.z, modifiers: [.command, .option]), for: name)
            }
        }
    }
}
