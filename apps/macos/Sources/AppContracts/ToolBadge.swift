import AppKit
import SwiftUI
import TooleryCore

/// How the app draws a tool: the SF Symbol its manifest's `icon` asks for, in
/// the colour of the text beside it. The panel's tool list, the panel's
/// toolbar and the main window all take it from here.
public struct ToolBadge: Equatable {
    /// What a tool without `icon` gets, and the symbol for a name the system does not know.
    public static let defaultSymbol = "wrench.and.screwdriver"
    public static let defaultColor = "orange"

    private static let colors: [String: NSColor] = [
        "blue": .systemBlue, "green": .systemGreen, "purple": .systemPurple, "orange": .systemOrange, "red": .systemRed,
        "pink": .systemPink, "teal": .systemTeal, "yellow": .systemYellow, "gray": .systemGray,
    ]

    /// An SF Symbols name the system has.
    public let symbol: String
    /// One of the manifest's color names. Part of the tool format; the app's own interface does not use it.
    public let colorName: String

    public init(_ tool: ToolSummary) {
        self.init(icon: tool.icon)
    }

    public init(icon: ToolSummary.Icon?) {
        let symbol = icon?.symbol ?? Self.defaultSymbol
        self.symbol = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) == nil ? Self.defaultSymbol : symbol
        let color = icon?.color ?? Self.defaultColor
        self.colorName = Self.colors[color] == nil ? Self.defaultColor : color
    }

    public var nsColor: NSColor { Self.colors[colorName] ?? .systemOrange }
    public var color: Color { Color(nsColor: nsColor) }
}
