import AppKit
import SwiftUI

/// The colours of the app's zones in one of the palettes of Settings →
/// Display: the frame around a panel or a window, the canvas with the result,
/// the well and the log (see DESIGN.md). The pages draw their zones from the
/// same values in view-kit's styles/tokens.css; a test there compares the two.
///
/// Every colour follows light and dark appearance and Increase Contrast by
/// itself. A layer keeps the colour it was given: set it again when the
/// appearance or the palette changes (`ZoneFill` does).
public struct Zones: Equatable {
    /// One of `DisplaySettings.palettes`.
    public let palette: String

    public init(_ palette: String = "neutral") {
        self.palette = DisplaySettings.palettes.contains(palette) ? palette : "neutral"
    }

    /// Corner radii: the panel; wells and form groups; buttons, fields and rows; keycaps and tags.
    public static let panelRadius: CGFloat = 12
    public static let wellRadius: CGFloat = 8
    public static let controlRadius: CGFloat = 6
    public static let keyRadius: CGFloat = 4

    // MARK: Surfaces

    /// The frame where it cannot be translucent (Reduce Transparency).
    public var frame: NSColor { dynamic(\.frame) }
    /// Laid over the window's material in the frame.
    public var frameTint: NSColor { dynamic(\.frameTint) }
    public var canvas: NSColor { dynamic(\.canvas) }
    public var well: NSColor { dynamic(\.well) }
    public var log: NSColor { dynamic(\.log) }
    /// Between two zones, and around a well.
    public var line: NSColor { dynamic(\.line, strong: 0.55) }
    /// Between the parts of one zone.
    public var hairline: NSColor { dynamic(\.hairline, strong: 0.45) }

    // MARK: Text

    public var text: NSColor { isNeutral ? .labelColor : dynamic(\.text) }
    public var secondaryText: NSColor { dynamic(\.secondaryText, strong: 1) }
    /// For disabled controls and decoration, never for something to read.
    public var faintText: NSColor { dynamic(\.faintText, strong: 0.7) }

    // MARK: Controls

    public var hover: NSColor { dynamic(\.hover) }
    public var selected: NSColor { dynamic(\.selected) }
    public var pressed: NSColor { dynamic(\.pressed) }
    public var field: NSColor { dynamic(\.field) }
    public var fieldEdge: NSColor { dynamic(\.fieldEdge, strong: 0.6) }
    /// The chosen part of a segmented control.
    public var thumb: NSColor { dynamic(\.thumb) }
    /// A switch that is on where its colour must not stand out (the sidebar).
    public var quietSwitch: NSColor { dynamic(\.quietSwitch) }

    // MARK: Accent: the system's in the neutral palette, else the palette's own

    public var accent: NSColor { isNeutral ? .controlAccentColor : dynamic(\.accent) }
    /// The accent as text or a symbol on the frame, the canvas or a well.
    public var accentText: NSColor {
        isNeutral ? mixedAccent(light: (0.19, .black), dark: (0.4, .white)) : dynamic(\.accentText)
    }
    public var primaryButton: NSColor { isNeutral ? .controlAccentColor : dynamic(\.primaryButton) }
    public var primaryButtonHover: NSColor {
        isNeutral ? mixedAccent(light: (0.11, .white), dark: (0.11, .white)) : dynamic(\.primaryButtonHover)
    }
    public var primaryButtonPressed: NSColor {
        isNeutral ? mixedAccent(light: (0.12, .black), dark: (0.12, .black)) : dynamic(\.primaryButtonPressed)
    }
    public var primaryButtonText: NSColor { .white }
    public var focusRing: NSColor {
        isNeutral ? mixedAccent(light: (0, .black), dark: (0, .black), alpha: (0.36, 0.5)) : dynamic(\.focusRing)
    }

    // MARK: Status

    public var green: NSColor { dynamic(\.green) }
    public var red: NSColor { dynamic(\.red) }
    public var amber: NSColor { dynamic(\.amber) }
    public var amberSoft: NSColor { dynamic(\.amberSoft) }

    // MARK: - Values

    private var isNeutral: Bool { palette == "neutral" }

    private var values: Values {
        switch palette {
        case "paper": return Self.paper
        case "slate": return Self.slate
        default: return Self.neutral
        }
    }

    /// A colour in light and in dark appearance: 0xRRGGBB and its alpha, twice.
    private struct Pair {
        let light: UInt32, lightAlpha: CGFloat, dark: UInt32, darkAlpha: CGFloat

        init(_ light: UInt32, _ lightAlpha: CGFloat, _ dark: UInt32, _ darkAlpha: CGFloat) {
            self.light = light
            self.lightAlpha = lightAlpha
            self.dark = dark
            self.darkAlpha = darkAlpha
        }

        func color(dark isDark: Bool) -> NSColor {
            let rgb = isDark ? dark : light
            return NSColor(
                srgbRed: CGFloat((rgb >> 16) & 0xFF) / 255, green: CGFloat((rgb >> 8) & 0xFF) / 255, blue: CGFloat(rgb & 0xFF) / 255,
                alpha: isDark ? darkAlpha : lightAlpha)
        }
    }

    private struct Values {
        let frame, frameTint, canvas, well, log, line, hairline: Pair
        let text, secondaryText, faintText: Pair
        let hover, selected, pressed, field, fieldEdge, thumb, quietSwitch: Pair
        let accent, accentText, primaryButton, primaryButtonHover, primaryButtonPressed, focusRing: Pair
        let green, red, amber, amberSoft: Pair
    }

    /// The accent values here stand for the default system accent, which the properties above use instead.
    private static let neutral = Values(
        frame: Pair(0xECECEC, 1, 0x181818, 1),
        frameTint: Pair(0xEDEDED, 0.9, 0x141414, 0.94),
        canvas: Pair(0xFFFFFF, 1, 0x323232, 1),
        well: Pair(0xF2F2F2, 1, 0x1E1E1E, 1),
        log: Pair(0xF7F7F7, 1, 0x282828, 1),
        line: Pair(0x000000, 0.13, 0xFFFFFF, 0.15),
        hairline: Pair(0x000000, 0.08, 0xFFFFFF, 0.085),
        text: Pair(0x000000, 0.88, 0xFFFFFF, 0.92),
        secondaryText: Pair(0x000000, 0.61, 0xFFFFFF, 0.64),
        faintText: Pair(0x000000, 0.38, 0xFFFFFF, 0.4),
        hover: Pair(0x000000, 0.065, 0xFFFFFF, 0.085),
        selected: Pair(0x000000, 0.09, 0xFFFFFF, 0.115),
        pressed: Pair(0x000000, 0.15, 0xFFFFFF, 0.18),
        field: Pair(0xFFFFFF, 0.8, 0xFFFFFF, 0.055),
        fieldEdge: Pair(0x000000, 0.17, 0xFFFFFF, 0.16),
        thumb: Pair(0xFFFFFF, 1, 0xFFFFFF, 0.2),
        quietSwitch: Pair(0x000000, 0.48, 0xFFFFFF, 0.46),
        accent: Pair(0x007AFF, 1, 0x0A84FF, 1),
        accentText: Pair(0x0063CF, 1, 0x6CB5FF, 1),
        primaryButton: Pair(0x007AFF, 1, 0x0A84FF, 1),
        primaryButtonHover: Pair(0x1C89FF, 1, 0x2592FF, 1),
        primaryButtonPressed: Pair(0x006BE0, 1, 0x0974E0, 1),
        focusRing: Pair(0x007AFF, 0.36, 0x0A84FF, 0.5),
        green: Pair(0x1A7034, 1, 0x6FDC8C, 1),
        red: Pair(0xB81D26, 1, 0xFF9D96, 1),
        amber: Pair(0x8A4B00, 1, 0xFFBF5E, 1),
        amberSoft: Pair(0xFF9F0A, 0.16, 0xFFB340, 0.14))

    private static let paper = Values(
        frame: Pair(0xE6E5E0, 1, 0x141413, 1),
        frameTint: Pair(0xE6E5E0, 0.96, 0x141413, 0.94),
        canvas: Pair(0xFAF9F5, 1, 0x30302E, 1),
        well: Pair(0xF0EEE6, 1, 0x1F1E1D, 1),
        log: Pair(0xF5F4ED, 1, 0x262624, 1),
        line: Pair(0x1F1E1D, 0.15, 0xDEDCD1, 0.15),
        hairline: Pair(0x1F1E1D, 0.1, 0xDEDCD1, 0.1),
        text: Pair(0x141413, 1, 0xFAF9F5, 1),
        secondaryText: Pair(0x595854, 1, 0xB0AEA5, 1),
        faintText: Pair(0x9C9A92, 1, 0x73726C, 1),
        hover: Pair(0x1F1E1D, 0.065, 0xFAF9F5, 0.085),
        selected: Pair(0x1F1E1D, 0.09, 0xFAF9F5, 0.115),
        pressed: Pair(0x1F1E1D, 0.15, 0xFAF9F5, 0.18),
        field: Pair(0xFAF9F5, 0.8, 0xFAF9F5, 0.055),
        fieldEdge: Pair(0x1F1E1D, 0.17, 0xFAF9F5, 0.16),
        thumb: Pair(0xFAF9F5, 1, 0xFAF9F5, 0.2),
        quietSwitch: Pair(0x1F1E1D, 0.48, 0xFAF9F5, 0.46),
        accent: Pair(0xC6613F, 1, 0xD97757, 1),
        accentText: Pair(0xAD4B29, 1, 0xF08C6B, 1),
        primaryButton: Pair(0xBD5937, 1, 0xBD5937, 1),
        primaryButtonHover: Pair(0xB3502E, 1, 0xB3502E, 1),
        primaryButtonPressed: Pair(0xA94724, 1, 0xA94724, 1),
        focusRing: Pair(0xC6613F, 0.36, 0xD97757, 0.5),
        green: Pair(0x2F7613, 1, 0x7CBC4B, 1),
        red: Pair(0xB23031, 1, 0xEE8884, 1),
        amber: Pair(0x875A08, 1, 0xD1A041, 1),
        amberSoft: Pair(0xF6EEDF, 1, 0x483A0F, 1))

    private static let slate = Values(
        frame: Pair(0xE6EAEF, 1, 0x0D1117, 1),
        frameTint: Pair(0xE6EAEF, 0.92, 0x0D1117, 0.94),
        canvas: Pair(0xFFFFFF, 1, 0x262C36, 1),
        well: Pair(0xEFF2F5, 1, 0x151B23, 1),
        log: Pair(0xF6F8FA, 1, 0x212830, 1),
        line: Pair(0xD1D9E0, 1, 0x3D444D, 1),
        hairline: Pair(0xD1D9E0, 0.7, 0x3D444D, 0.7),
        text: Pair(0x1F2328, 1, 0xF0F6FC, 1),
        secondaryText: Pair(0x4D5762, 1, 0x949BA4, 1),
        faintText: Pair(0x818B98, 1, 0x656C76, 1),
        hover: Pair(0x59636E, 0.088, 0x9198A1, 0.106),
        selected: Pair(0x59636E, 0.121, 0x9198A1, 0.144),
        pressed: Pair(0x59636E, 0.203, 0x9198A1, 0.225),
        field: Pair(0xFFFFFF, 0.8, 0x9198A1, 0.055),
        fieldEdge: Pair(0x59636E, 0.367, 0x9198A1, 0.32),
        thumb: Pair(0xFFFFFF, 1, 0x9198A1, 0.2),
        quietSwitch: Pair(0x59636E, 0.648, 0x9198A1, 0.575),
        accent: Pair(0x0969DA, 1, 0x4493F8, 1),
        accentText: Pair(0x0969DA, 1, 0x60A9FF, 1),
        primaryButton: Pair(0x1F883D, 1, 0x238636, 1),
        primaryButtonHover: Pair(0x1C8139, 1, 0x1E8833, 1),
        primaryButtonPressed: Pair(0x197935, 1, 0x14892F, 1),
        focusRing: Pair(0x0969DA, 0.36, 0x4493F8, 0.5),
        green: Pair(0x1A7F37, 1, 0x3FB950, 1),
        red: Pair(0xC61226, 1, 0xF27D83, 1),
        amber: Pair(0x9A6700, 1, 0xD29922, 1),
        amberSoft: Pair(0xFFF8C5, 1, 0xBB8009, 0.15))

    // MARK: - Making colours

    /// `strong`: with Increase Contrast, the text colour at this alpha instead.
    private func dynamic(_ key: KeyPath<Values, Pair>, strong: CGFloat? = nil) -> NSColor {
        let pair = values[keyPath: key]
        let text = values.text
        return NSColor(name: nil) { appearance in
            let (dark, contrast) = Self.traits(appearance)
            if contrast, let strong { return text.color(dark: dark).withAlphaComponent(strong) }
            return pair.color(dark: dark)
        }
    }

    /// The system accent with a fraction of black or white mixed in.
    private func mixedAccent(light: (CGFloat, NSColor), dark: (CGFloat, NSColor), alpha: (CGFloat, CGFloat) = (1, 1)) -> NSColor {
        NSColor(name: nil) { appearance in
            let (isDark, _) = Self.traits(appearance)
            let (fraction, other) = isDark ? dark : light
            var result = NSColor.controlAccentColor
            appearance.performAsCurrentDrawingAppearance {
                let accent = NSColor.controlAccentColor.usingColorSpace(.sRGB) ?? .controlAccentColor
                result = accent.blended(withFraction: fraction, of: other) ?? accent
            }
            return result.withAlphaComponent(isDark ? alpha.1 : alpha.0)
        }
    }

    private static func traits(_ appearance: NSAppearance) -> (dark: Bool, contrast: Bool) {
        let match = appearance.bestMatch(from: [.aqua, .darkAqua, .accessibilityHighContrastAqua, .accessibilityHighContrastDarkAqua])
        return (match == .darkAqua || match == .accessibilityHighContrastDarkAqua,
                match == .accessibilityHighContrastAqua || match == .accessibilityHighContrastDarkAqua)
    }
}

// MARK: - Drawing zones in AppKit

/// A plain area of one colour, such as the canvas under a page or the line
/// between two zones. Follows the appearance; takes no clicks.
public final class ZoneFill: NSView {
    public var color: NSColor {
        didSet { needsDisplay = true }
    }

    public init(_ color: NSColor, frame: NSRect = .zero) {
        self.color = color
        super.init(frame: frame)
        wantsLayer = true
    }

    public required init?(coder: NSCoder) { fatalError("not used") }

    override public var wantsUpdateLayer: Bool { true }
    override public func updateLayer() { layer?.backgroundColor = color.cgColor }
    override public func hitTest(_ point: NSPoint) -> NSView? { nil }
}

/// The frame's material: what is behind the window, under the palette's tint.
/// The one translucent layer of a window. With Reduce Transparency it is the
/// frame's solid colour.
public final class FrameMaterial: NSVisualEffectView {
    public var zones: Zones {
        didSet { if zones != oldValue { updateTint() } }
    }
    private let tint: ZoneFill
    private var observer: NSObjectProtocol?

    /// `cornerRadius`: rounds the window whose content view this is.
    public init(zones: Zones = Zones(), cornerRadius: CGFloat? = nil, frame: NSRect = .zero) {
        self.zones = zones
        tint = ZoneFill(zones.frameTint)
        super.init(frame: frame)
        material = .popover
        blendingMode = .behindWindow
        // Active even while another app is: the panel usually opens over one.
        state = .active
        if let cornerRadius {
            maskImage = Self.mask(cornerRadius: cornerRadius)
            // The mask is the material's alone; the tint over it has corners of its own.
            tint.layer?.cornerRadius = cornerRadius
            tint.layer?.cornerCurve = .continuous
        }
        tint.frame = bounds
        tint.autoresizingMask = [.width, .height]
        addSubview(tint)
        updateTint()
        observer = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main
        ) { [weak self] _ in MainActor.assumeIsolated { self?.updateTint() } }
    }

    public required init?(coder: NSCoder) { fatalError("not used") }

    deinit {
        if let observer { NSWorkspace.shared.notificationCenter.removeObserver(observer) }
    }

    private func updateTint() {
        tint.color = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency ? zones.frame : zones.frameTint
    }

    /// A rounded rectangle that stretches in the middle. The material is
    /// drawn by the window server, which follows this mask and not the
    /// layer's corner radius.
    private static func mask(cornerRadius: CGFloat) -> NSImage {
        // A continuous corner bends over about one and a half times its radius.
        let cap = (cornerRadius * 1.6).rounded(.up)
        let side = 2 * cap + 1
        let image = NSImage(size: NSSize(width: side, height: side), flipped: false) { rect in
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            context.setFillColor(CGColor(gray: 0, alpha: 1))
            context.addPath(Path(roundedRect: rect, cornerRadius: cornerRadius, style: .continuous).cgPath)
            context.fillPath()
            return true
        }
        image.capInsets = NSEdgeInsets(top: cap, left: cap, bottom: cap, right: cap)
        image.resizingMode = .stretch
        return image
    }
}

// MARK: - Drawing zones in SwiftUI

/// `FrameMaterial` as a background.
public struct FrameBackdrop: NSViewRepresentable {
    private let zones: Zones

    public init(_ zones: Zones) { self.zones = zones }

    public func makeNSView(context: Context) -> FrameMaterial { FrameMaterial(zones: zones) }
    public func updateNSView(_ view: FrameMaterial, context: Context) { view.zones = zones }
}
