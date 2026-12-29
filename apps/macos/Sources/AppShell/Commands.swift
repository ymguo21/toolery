import AppKit
import Carbon.HIToolbox
import TooleryCore

// The view's toolbar as the shell draws it: the `ViewToolbar` JSON of
// packages/protocol/src/view.ts parsed into Swift, the grouping and overflow
// rules, the icon names, and the keyboard shortcuts.

/// `CommandShortcut`.
struct Shortcut: Equatable {
    /// A `KeyboardEvent.key` value: "c", "Enter", "Escape", "?".
    var key: String
    /// Command.
    var mod = false
    /// Nil: not stated. For a character other than a letter, Shift is then
    /// part of typing it ("?") and is not compared.
    var shift: Bool?
    var alt = false
}

/// `ViewCommand`.
struct ToolbarCommand: Equatable {
    var id: String
    var label: String
    var icon: String?
    var enabled = true
    var primary = false
    var shortcut: Shortcut?
    var group: String?
    /// False: no button; the shortcut still works.
    var toolbar = true
}

/// `ViewToolbar`.
struct ToolbarSpec: Equatable {
    var commands: [ToolbarCommand]
    var params: [String]

    /// Parses the JSON the core passes to `ViewChannel.toolbarChanged`. The
    /// core has already checked it, so a malformed command is simply left out.
    static func parse(_ json: String) -> ToolbarSpec? {
        guard let value = try? JSONValue.parse(json), let list = value["commands"]?.arrayValue else { return nil }
        let commands = list.compactMap { item -> ToolbarCommand? in
            guard let id = item["id"]?.stringValue, let label = item["label"]?.stringValue else { return nil }
            var command = ToolbarCommand(id: id, label: label)
            command.icon = item["icon"]?.stringValue
            command.enabled = item["enabled"]?.boolValue ?? true
            command.primary = item["primary"]?.boolValue ?? false
            command.group = item["group"]?.stringValue
            command.toolbar = item["toolbar"]?.boolValue ?? true
            if let shortcut = item["shortcut"], let key = shortcut["key"]?.stringValue {
                command.shortcut = Shortcut(
                    key: key, mod: shortcut["mod"]?.boolValue ?? false,
                    shift: shortcut["shift"]?.boolValue, alt: shortcut["alt"]?.boolValue ?? false)
            }
            return command
        }
        let params = value["params"]?.arrayValue?.compactMap(\.stringValue) ?? []
        return ToolbarSpec(commands: commands, params: params)
    }
}

enum ToolbarLayout {
    /// Commands with the same `group` together, groups in the order of their
    /// first command, commands in list order. Commands without a group form
    /// one group of their own.
    static func groups(_ commands: [ToolbarCommand]) -> [[ToolbarCommand]] {
        var order: [String?] = []
        var members: [String?: [ToolbarCommand]] = [:]
        for command in commands {
            if members[command.group] == nil { order.append(command.group) }
            members[command.group, default: []].append(command)
        }
        return order.map { members[$0] ?? [] }
    }

    /// How many groups, from the first, fit into `available` points when
    /// groups are `gap` apart. When not all fit, room is kept for the
    /// overflow button (`overflowWidth`, also `gap` away) that holds the rest.
    static func visibleGroups(widths: [CGFloat], gap: CGFloat, available: CGFloat, overflowWidth: CGFloat) -> Int {
        func total(_ count: Int) -> CGFloat { widths.prefix(count).reduce(0, +) + gap * CGFloat(max(count - 1, 0)) }
        if total(widths.count) <= available { return widths.count }
        var count = widths.count - 1
        while count > 0 && total(count) + gap + overflowWidth > available { count -= 1 }
        return count
    }

    /// `widths` made to fit into `available` points: each gives up the same
    /// share of what it has above its minimum, and none goes below that.
    static func shrunk(_ widths: [CGFloat], minimums: [CGFloat], available: CGFloat) -> [CGFloat] {
        let excess = widths.reduce(0, +) - available
        let slack = zip(widths, minimums).reduce(0) { $0 + max($1.0 - $1.1, 0) }
        guard excess > 0, slack > 0 else { return widths }
        let share = min(excess / slack, 1)
        return zip(widths, minimums).map { width, minimum in (width - max(width - minimum, 0) * share).rounded(.down) }
    }
}

/// SF Symbols for the semantic icon names of `COMMAND_ICONS`. A name not in
/// the table has no image; its button shows the label alone.
enum CommandIcons {
    static let symbols: [String: String] = [
        "copy": "doc.on.doc",
        "replace": "arrow.left.arrow.right",
        "insert": "text.insert",
        "accept": "checkmark.circle",
        "reject": "xmark.circle",
        "accept-all": "checkmark.circle.fill",
        "reject-all": "xmark.circle.fill",
        "undo": "arrow.uturn.backward",
        "redo": "arrow.uturn.forward",
        "previous": "chevron.up",
        "next": "chevron.down",
        "explain": "questionmark.bubble",
        "explain-all": "questionmark.bubble.fill",
        "retry": "arrow.clockwise",
        "cancel": "stop.circle",
        "close": "xmark",
        "edit": "pencil",
        "swap": "arrow.up.arrow.down",
        "speak": "speaker.wave.2",
        "stop-speak": "speaker.slash",
    ]

    static func image(for icon: String?, label: String) -> NSImage? {
        guard let icon, let symbol = symbols[icon] else { return nil }
        return NSImage(systemSymbolName: symbol, accessibilityDescription: label)
    }
}

// MARK: - Keyboard

/// A key press in the terms of `KeyboardEvent`, so shortcuts match by the same
/// rules as in the page (packages/view-kit/src/commands.ts, `matchesShortcut`).
struct KeyPress: Equatable {
    /// `KeyboardEvent.key`: the typed character, or a name such as "Enter".
    var key: String
    var command = false
    var control = false
    var shift = false
    var option = false
    /// The letter on the physical key, for Option shortcuts (Option changes the character).
    var letter: String?

    private static let namedKeys: [Int: String] = [
        kVK_Return: "Enter", kVK_ANSI_KeypadEnter: "Enter", kVK_Escape: "Escape", kVK_Delete: "Backspace",
        kVK_ForwardDelete: "Delete", kVK_Tab: "Tab", kVK_Space: " ",
        kVK_UpArrow: "ArrowUp", kVK_DownArrow: "ArrowDown", kVK_LeftArrow: "ArrowLeft", kVK_RightArrow: "ArrowRight",
    ]

    init(key: String, command: Bool = false, control: Bool = false, shift: Bool = false, option: Bool = false, letter: String? = nil) {
        self.key = key
        self.command = command
        self.control = control
        self.shift = shift
        self.option = option
        self.letter = letter
    }

    init(_ event: NSEvent) {
        let flags = event.modifierFlags
        let plain = event.charactersIgnoringModifiers?.lowercased() ?? ""
        self.init(
            key: Self.namedKeys[Int(event.keyCode)] ?? event.characters ?? "",
            command: flags.contains(.command), control: flags.contains(.control),
            shift: flags.contains(.shift), option: flags.contains(.option),
            letter: plain.count == 1 && plain.lowercased() != plain.uppercased() ? plain : nil)
    }

    var hasModifiers: Bool { command || control || shift || option }
}

extension Shortcut {
    private static func isLetter(_ key: String) -> Bool { key.count == 1 && key.lowercased() != key.uppercased() }

    /// Letters compare without regard to case; a shortcut without `mod` never
    /// matches while Command or Control is held; Shift must match for letters
    /// and named keys and is otherwise part of typing the character; with
    /// `alt`, letters also match by physical key.
    func matches(_ press: KeyPress) -> Bool {
        if mod {
            if !press.command { return false }
        } else if press.command || press.control {
            return false
        }
        if alt != press.option { return false }
        let named = key.count > 1
        if (named || Self.isLetter(key) || shift != nil) && (shift ?? false) != press.shift { return false }
        if press.key.lowercased() == key.lowercased() { return true }
        return alt && Self.isLetter(key) && press.letter == key.lowercased()
    }

    private static let keySymbols: [String: String] = [
        "Enter": "↩", "Escape": "⎋", "Backspace": "⌫", "Delete": "⌦", "Tab": "⇥",
        "ArrowUp": "↑", "ArrowDown": "↓", "ArrowLeft": "←", "ArrowRight": "→", " ": "Space",
    ]

    /// "⇧⌘C": modifiers in the system's order, letters in upper case.
    var display: String {
        let name = Self.keySymbols[key] ?? (key.count == 1 ? key.uppercased() : key)
        return (alt ? "⌥" : "") + (shift == true ? "⇧" : "") + (mod ? "⌘" : "") + name
    }
}

extension Shortcut {
    /// The standard editing shortcuts (⌘Z ⇧⌘Z ⌘X ⌘C ⌘V ⌘A), which a text field keeps for itself.
    var isEditing: Bool {
        guard mod, !alt else { return false }
        let key = self.key.lowercased()
        if key == "z" { return true }
        return shift != true && ["x", "c", "v", "a"].contains(key)
    }
}

enum ShortcutRouter {
    /// The command a key press runs while keyboard focus is in the panel but
    /// not in the page: the first enabled command whose shortcut matches. In
    /// a text field only shortcuts with Command, and Escape, count, and not
    /// the editing ones: ⌘Z there undoes typing, ⌘C copies the field's selection.
    static func command(for press: KeyPress, in commands: [ToolbarCommand], inTextInput: Bool) -> ToolbarCommand? {
        commands.first { command in
            guard command.enabled, let shortcut = command.shortcut, shortcut.matches(press) else { return false }
            return !inTextInput || (shortcut.mod && !shortcut.isEditing) || shortcut.key == "Escape"
        }
    }
}

/// Keys the panel handles itself, apart from the commands of a view.
enum PanelKeys {
    /// ⌘Q: swallowed while the panel has the keyboard.
    static func isQuit(_ press: KeyPress) -> Bool {
        press.command && !press.control && !press.option && !press.shift && (press.letter ?? press.key.lowercased()) == "q"
    }

    /// ⌘1 … ⌘9 in the tool list: the index of the tool to run.
    static func toolIndex(_ press: KeyPress) -> Int? {
        guard press.command, !press.control, !press.option, !press.shift,
              let digit = Int(press.key), (1...9).contains(digit) else { return nil }
        return digit - 1
    }
}
