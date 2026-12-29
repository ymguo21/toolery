import AppKit
import SwiftUI

/// A choice of a few short words, all of them visible: a plate with the chosen
/// one raised on it. The system's segmented control paints the chosen segment
/// in the system accent, which would stand beside the panel's one filled
/// button as a second and which only the neutral palette follows, and in a
/// window's toolbar it has round ends. For VoiceOver this is a radio group.
public final class SegmentBar: NSControl {
    public enum Size {
        /// In a panel's toolbar.
        case small
        /// In a window.
        case regular

        var height: CGFloat { self == .small ? 24 : 26 }
        var padding: CGFloat { self == .small ? 9 : 12 }
    }

    public var zones = Zones() { didSet { needsDisplay = true; recolor() } }
    /// The index of the chosen segment; -1 for none. Setting it sends no action.
    public var selectedSegment = -1 { didSet { recolor() } }

    private let size: Size
    private var segments: [Segment] = []
    private static let inset: CGFloat = 2

    /// `symbols`: SF Symbols before the labels, or none.
    public init(labels: [String], symbols: [String] = [], size: Size) {
        self.size = size
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = Zones.controlRadius
        layer?.cornerCurve = .continuous
        segments = labels.indices.map { index in
            let segment = Segment()
            if symbols.indices.contains(index) {
                segment.image = NSImage(systemSymbolName: symbols[index], accessibilityDescription: nil)?
                    .withSymbolConfiguration(.init(pointSize: 12, weight: .medium))
                segment.imagePosition = .imageLeading
            }
            segment.tag = index
            segment.target = self
            segment.action = #selector(choose(_:))
            addSubview(segment)
            return segment
        }
        setAccessibilityElement(true)
        setAccessibilityRole(.radioGroup)
        setLabels(labels)
    }

    public required init?(coder: NSCoder) { fatalError("not used") }

    /// New words for the same segments, for another interface language.
    public func setLabels(_ labels: [String]) {
        for (segment, label) in zip(segments, labels) {
            segment.label = label
            segment.setAccessibilityLabel(label)
        }
        recolor()
        invalidateIntrinsicContentSize()
        frame.size = intrinsicContentSize
        needsLayout = true
    }

    override public var isFlipped: Bool { true }

    private func width(of segment: Segment) -> CGFloat {
        let text = segment.attributedTitle.size().width.rounded(.up)
        return text + 2 * size.padding + (segment.image.map { $0.size.width + 3 } ?? 0)
    }

    override public var intrinsicContentSize: NSSize {
        NSSize(width: segments.reduce(2 * Self.inset) { $0 + width(of: $1) }, height: size.height)
    }

    override public func layout() {
        super.layout()
        var x = Self.inset
        for segment in segments {
            let width = width(of: segment)
            segment.frame = NSRect(x: x, y: Self.inset, width: width, height: bounds.height - 2 * Self.inset)
            x += width
        }
    }

    override public var wantsUpdateLayer: Bool { true }
    override public func updateLayer() { layer?.backgroundColor = zones.hover.cgColor }

    override public func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        recolor()
    }

    private func recolor() {
        for (index, segment) in segments.enumerated() { segment.paint(zones, chosen: index == selectedSegment) }
    }

    @objc private func choose(_ sender: NSButton) {
        guard sender.tag != selectedSegment else { return }
        selectedSegment = sender.tag
        sendAction(action, to: target)
    }

    private final class Segment: NSButton {
        var label = ""

        init() {
            super.init(frame: .zero)
            isBordered = false
            imageHugsTitle = true
            wantsLayer = true
            layer?.cornerRadius = Zones.keyRadius
            layer?.cornerCurve = .continuous
            setAccessibilityRole(.radioButton)
        }

        required init?(coder: NSCoder) { fatalError("not used") }

        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

        func paint(_ zones: Zones, chosen: Bool) {
            let ink = chosen ? zones.text : zones.secondaryText
            attributedTitle = NSAttributedString(string: image == nil ? label : " " + label, attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: ink])
            contentTintColor = ink
            effectiveAppearance.performAsCurrentDrawingAppearance {
                layer?.backgroundColor = (chosen ? zones.thumb : .clear).cgColor
            }
            setAccessibilityValue(NSNumber(value: chosen))
        }
    }
}

/// `SegmentBar` in SwiftUI.
public struct SegmentPicker<Value: Hashable>: NSViewRepresentable {
    private let label: String
    private let options: [(value: Value, label: String)]
    private let zones: Zones
    @Binding private var selection: Value

    public init(_ label: String, selection: Binding<Value>, options: [(value: Value, label: String)], zones: Zones) {
        self.label = label
        self.options = options
        self.zones = zones
        _selection = selection
    }

    public final class Coordinator: NSObject {
        var chosen: (Int) -> Void = { _ in }
        @objc func changed(_ sender: SegmentBar) { chosen(sender.selectedSegment) }
    }

    public func makeCoordinator() -> Coordinator { Coordinator() }

    public func makeNSView(context: Context) -> SegmentBar {
        let bar = SegmentBar(labels: options.map(\.label), size: .regular)
        bar.target = context.coordinator
        bar.action = #selector(Coordinator.changed(_:))
        return bar
    }

    public func updateNSView(_ bar: SegmentBar, context: Context) {
        context.coordinator.chosen = { selection = options[$0].value }
        bar.zones = zones
        bar.setLabels(options.map(\.label))
        bar.setAccessibilityLabel(label)
        bar.selectedSegment = options.firstIndex { $0.value == selection } ?? -1
    }

    public func sizeThatFits(_ proposal: ProposedViewSize, nsView: SegmentBar, context: Context) -> CGSize? { nsView.intrinsicContentSize }
}
