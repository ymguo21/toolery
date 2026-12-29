import Foundation

// MARK: - Display settings

/// How results look, as the user set it in Settings. Kept in
/// `UserDefaults`; the main window writes it and calls `ToolSettings.onChange`,
/// and the shell reads it then and passes it to the core (`setAppearance`)
/// and to the open panel and tool list.
public struct DisplaySettings: Equatable {
    /// The size of the result text: one of `textSizes`.
    public var textSize: String
    /// Whether what a follow-up revision changed is marked in the result.
    public var markRevisions: Bool
    /// The colours of the app and its views: one of `palettes` (see `Zones`).
    public var palette: String

    public static let textSizes = ["small", "default", "large", "larger"]
    public static let palettes = ["neutral", "paper", "slate"]
    public static let textSizeKey = "display.textSize"
    public static let markRevisionsKey = "display.markRevisions"
    public static let paletteKey = "display.palette"

    public init(textSize: String = "default", markRevisions: Bool = true, palette: String = "neutral") {
        self.textSize = Self.textSizes.contains(textSize) ? textSize : "default"
        self.markRevisions = markRevisions
        self.palette = Self.palettes.contains(palette) ? palette : "neutral"
    }

    public static func load(_ defaults: UserDefaults = .standard) -> DisplaySettings {
        DisplaySettings(
            textSize: defaults.string(forKey: textSizeKey) ?? "default",
            markRevisions: defaults.object(forKey: markRevisionsKey) as? Bool ?? true,
            palette: defaults.string(forKey: paletteKey) ?? "neutral")
    }

    public func save(_ defaults: UserDefaults = .standard) {
        defaults.set(textSize, forKey: Self.textSizeKey)
        defaults.set(markRevisions, forKey: Self.markRevisionsKey)
        defaults.set(palette, forKey: Self.paletteKey)
    }

    /// How much larger than the default the result text is; the same steps
    /// as the views' `--tb-text-scale` (view-kit styles/tokens.css).
    public var textScale: Double {
        switch textSize {
        case "small": return 0.9
        case "large": return 1.15
        case "larger": return 1.3
        default: return 1
        }
    }
}

// MARK: - Key combinations

/// A key with modifiers, as recorded in Settings for a shortcut that works
/// inside the panel (not a global hotkey).
public struct KeyCombo: Equatable {
    /// The virtual key code (`NSEvent.keyCode`).
    public var keyCode: UInt16
    /// `NSEvent.ModifierFlags` raw value, limited to ⌘ ⌥ ⌃ ⇧.
    public var modifiers: UInt
    /// How it is shown, e.g. "⌥⌘Z".
    public var label: String

    public init(keyCode: UInt16, modifiers: UInt, label: String) {
        self.keyCode = keyCode
        self.modifiers = modifiers
        self.label = label
    }

    /// ⌘ ⌥ ⌃ ⇧ as `NSEvent.ModifierFlags` raw values, without importing AppKit here.
    public static let command: UInt = 1 << 20
    public static let option: UInt = 1 << 19
    public static let control: UInt = 1 << 18
    public static let shift: UInt = 1 << 17
    public static let relevantModifiers: UInt = command | option | control | shift

    /// Whether a key press (key code and `NSEvent.ModifierFlags` raw value) is this combination.
    public func matches(keyCode: UInt16, modifiers: UInt) -> Bool {
        keyCode == self.keyCode && (modifiers & Self.relevantModifiers) == (self.modifiers & Self.relevantModifiers)
    }
}
