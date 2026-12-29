import AppContracts
import AppKit
import SwiftUI

enum QuickInputKind {
    case selection
    case image
    case typing
}

struct ToolRow: Identifiable {
    let id: String
    let name: String
    /// What the tool does; shown for the selected row.
    let subtitle: String
    let badge: ToolBadge
}

/// What the tool list shows. The shell fills it; the view only draws it.
final class ToolListModel: NSObject, ObservableObject, NSTextFieldDelegate {
    @Published var strings = Strings(locale: "en")
    @Published var zones = Zones() {
        didSet { applyZones() }
    }
    @Published var rows: [ToolRow] = []
    /// Nil when no row can be picked.
    @Published var selected: Int?
    /// The first line of the selection, or a screenshot's label.
    @Published var input: String?
    /// The size of the input: characters of the selection, or the screenshot's dimensions.
    @Published var inputMeta: String?
    /// Small preview thumbnail when the input is a screenshot.
    @Published var inputThumbnail: NSImage?
    /// Visual indicator for the current input source.
    @Published var inputKind: QuickInputKind = .selection
    /// Nothing selected and no screenshot: the header is a text field for the input.
    @Published var typing = false
    /// Mouse location when keyboard arrows last moved selection; prevents a
    /// stationary pointer over a row from stealing focus back via `onHover`.
    private var keyboardPointerSnapshot: NSPoint?

    func didMoveWithKeyboard() {
        keyboardPointerSnapshot = NSEvent.mouseLocation
    }

    func hoverRow(_ index: Int) {
        if let snap = keyboardPointerSnapshot {
            let now = NSEvent.mouseLocation
            guard abs(now.x - snap.x) >= 2 || abs(now.y - snap.y) >= 2 else { return }
            keyboardPointerSnapshot = nil
        }
        selected = index
    }
    /// The native field the user types the input into. One instance, so the
    /// shell can give it keyboard focus when the panel appears.
    let field = NSTextField()
    var typed: String { field.stringValue }
    var typedChanged: () -> Void = {}
    @Published var trustHint = false
    @Published var screenHint = false
    /// Why the last tool could not start, in the core's words.
    @Published var message: String?

    var choose: (Int) -> Void = { _ in }
    var takeScreenshot: () -> Void = {}
    var grantTrust: () -> Void = {}
    var grantScreen: () -> Void = {}

    static let headerHeight: CGFloat = 44
    static let hintHeight: CGFloat = 34
    static let rowHeight: CGFloat = 36
    static let padding: CGFloat = 6
    /// Fixed, so the panel keeps its size whatever the selected tool's description is.
    static let footerHeight: CGFloat = 48

    override init() {
        super.init()
        field.isBordered = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.font = .systemFont(ofSize: 13.5)
        field.lineBreakMode = .byTruncatingTail
        field.cell?.isScrollable = true
        field.delegate = self
        applyZones()
    }

    private func applyZones() {
        field.textColor = zones.text
    }

    func controlTextDidChange(_ notification: Notification) { typedChanged() }

    /// Exact panel height for the current content without waiting for SwiftUI layout.
    var height: CGFloat {
        let hints = [trustHint, screenHint, message != nil].filter { $0 }.count
        let count = max(rows.count, 1)
        let listHeight = CGFloat(count) * Self.rowHeight + 2 * Self.padding
        return Self.headerHeight + CGFloat(hints) * Self.hintHeight + listHeight + Self.footerHeight
    }
}

/// The tool list: the input in the frame at the top, one row per tool on the
/// canvas, and in the frame at the bottom what the selected tool does.
struct ToolListView: View {
    @ObservedObject var model: ToolListModel

    private var zones: Zones { model.zones }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            if model.trustHint { hint(model.strings.accessibilityHint, action: model.grantTrust) }
            if model.screenHint { hint(model.strings.screenRecordingHint, action: model.grantScreen) }
            if let message = model.message {
                notice(message, symbol: "exclamationmark.circle", ink: zones.red)
                    .help(message)
            }
            VStack(spacing: 0) {
                if model.rows.isEmpty {
                    Text(model.strings.noTools)
                        .foregroundStyle(Color(nsColor: zones.secondaryText))
                        .frame(maxWidth: .infinity, minHeight: ToolListModel.rowHeight, maxHeight: ToolListModel.rowHeight)
                }
                ForEach(Array(model.rows.enumerated()), id: \.element.id) { index, row in
                    rowView(row, index: index, selected: index == model.selected)
                        .contentShape(Rectangle())
                        .onTapGesture { model.choose(index) }
                        .onHover { inside in if inside { model.hoverRow(index) } }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(row.name)
                        .accessibilityHint(row.subtitle)
                        .accessibilityAddTraits(index == model.selected ? [.isButton, .isSelected] : .isButton)
                        .accessibilityAction { model.choose(index) }
                }
            }
            .padding(ToolListModel.padding)
            .background(Color(nsColor: zones.canvas))
            footer
        }
        .foregroundStyle(Color(nsColor: zones.text))
        .ignoresSafeArea()
    }

    private func line(_ color: NSColor) -> some View {
        Rectangle().fill(Color(nsColor: color)).frame(height: 1)
    }

    private var header: some View {
        HStack(spacing: 9) {
            sourceIcon
            if model.typing {
                TypingField(field: model.field, placeholder: model.strings.typePlaceholder, placeholderColor: zones.secondaryText)
            } else {
                Text(model.input ?? model.strings.noSelection)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Color(nsColor: model.input == nil ? zones.secondaryText : zones.text))
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            Spacer(minLength: 0)
            if let meta = model.inputMeta, !model.typing {
                Text(meta)
                    .font(.system(size: 12))
                    .monospacedDigit()
                    .foregroundStyle(Color(nsColor: zones.secondaryText))
                    .fixedSize()
            }
            Button(action: model.takeScreenshot) {
                Label(model.strings.screenshot, systemImage: "viewfinder")
                    .labelStyle(.titleAndIcon)
                    .fixedSize()
            }
            .buttonStyle(QuietButtonStyle(zones: zones))
        }
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .frame(height: ToolListModel.headerHeight)
        .overlay(alignment: .bottom) { line(zones.line) }
        // Its empty parts drag the panel, like a title bar.
        .contentShape(Rectangle())
        .gesture(WindowDragGesture())
    }

    @ViewBuilder
    private var sourceIcon: some View {
        if model.inputKind == .image, let thumb = model.inputThumbnail {
            Image(nsImage: thumb)
                .resizable()
                .aspectRatio(contentMode: .fill)
                .frame(width: 36, height: 24)
                .clipShape(RoundedRectangle(cornerRadius: Zones.keyRadius, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Zones.keyRadius, style: .continuous)
                        .strokeBorder(Color(nsColor: zones.line), lineWidth: 0.5)
                )
                .accessibilityHidden(true)
        } else {
            let symbol: String = {
                switch model.inputKind {
                case .image: return "photo"
                case .typing: return "character.cursor.ibeam"
                case .selection: return "text.quote"
                }
            }()
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Color(nsColor: zones.secondaryText))
                .frame(width: 18)
                .accessibilityHidden(true)
        }
    }

    private func hint(_ text: String, action: @escaping () -> Void) -> some View {
        notice(text, symbol: "exclamationmark.triangle", ink: zones.amber, grant: action)
    }

    /// A strip between the header and the rows, for something that needs
    /// attention; with `grant`, a button that asks for the missing permission.
    private func notice(_ text: String, symbol: String, ink: NSColor, grant: (() -> Void)? = nil) -> some View {
        HStack(spacing: 8) {
            Image(systemName: symbol)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Color(nsColor: ink))
                .frame(width: 18)
            Text(text)
                .font(.system(size: 12))
                .lineLimit(1)
                .truncationMode(.tail)
            Spacer(minLength: 0)
            if let grant {
                Button(model.strings.grant, action: grant)
                    .buttonStyle(QuietButtonStyle(zones: zones))
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .frame(height: ToolListModel.hintHeight)
        .background(Color(nsColor: zones.amberSoft))
        .background(Color(nsColor: zones.canvas))
        .overlay(alignment: .bottom) { line(zones.hairline) }
    }

    private func rowView(_ row: ToolRow, index: Int, selected: Bool) -> some View {
        HStack(spacing: 11) {
            Image(systemName: row.badge.symbol)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Color(nsColor: selected ? zones.text : zones.secondaryText))
                .frame(width: 20)
            Text(row.name)
                .font(.system(size: 13.5, weight: selected ? .semibold : .regular))
                .lineLimit(1)
            Spacer(minLength: 8)
            if selected {
                Text(model.strings.footerRun).font(.system(size: 12))
                Keycap("↩", zones: zones, raised: true)
            } else if index < 9 {
                Keycap("⌘\(index + 1)", zones: zones)
            }
        }
        .padding(.leading, 12)
        .padding(.trailing, 9)
        .frame(height: ToolListModel.rowHeight)
        .background {
            if selected {
                RoundedRectangle(cornerRadius: Zones.controlRadius, style: .continuous)
                    .fill(Color(nsColor: zones.selected))
            }
        }
        .overlay(alignment: .leading) {
            if selected {
                RoundedRectangle(cornerRadius: 1.5)
                    .fill(Color(nsColor: zones.accent))
                    .frame(width: 3, height: 16)
            }
        }
    }

    private var footer: some View {
        let subtitle = model.selected.flatMap { model.rows.indices.contains($0) ? model.rows[$0].subtitle : nil } ?? ""
        return HStack(spacing: 16) {
            Text(subtitle)
                .font(.system(size: 12))
                .lineLimit(2)
                .frame(maxWidth: .infinity, alignment: .leading)
                // Each row has it as its hint.
                .accessibilityHidden(true)
            HStack(spacing: 5) {
                Keycap("esc", zones: zones)
                Text(model.strings.footerClose).font(.system(size: 12))
            }
            .fixedSize()
        }
        .foregroundStyle(Color(nsColor: zones.secondaryText))
        .padding(.leading, 18)
        .padding(.trailing, 14)
        .frame(height: ToolListModel.footerHeight)
        .overlay(alignment: .top) { line(zones.line) }
    }
}

/// A key as it is printed on the keyboard.
private struct Keycap: View {
    let key: String
    let zones: Zones
    /// On a selected row: in the canvas colour, to stand off the row's fill.
    let raised: Bool

    init(_ key: String, zones: Zones, raised: Bool = false) {
        self.key = key
        self.zones = zones
        self.raised = raised
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Zones.keyRadius, style: .continuous)
        Text(key)
            .font(.system(size: 11))
            .monospacedDigit()
            .foregroundStyle(Color(nsColor: raised ? zones.text : zones.secondaryText))
            .padding(.horizontal, 4)
            .frame(minWidth: 18, minHeight: 17)
            .background(shape.fill(Color(nsColor: raised ? zones.canvas : .clear)))
            .overlay(shape.strokeBorder(Color(nsColor: zones.line), lineWidth: 0.5))
    }
}

/// Text without a plate until the pointer is on it, like the toolbar's buttons.
private struct QuietButtonStyle: ButtonStyle {
    let zones: Zones

    func makeBody(configuration: Configuration) -> some View {
        Plate(configuration: configuration, zones: zones)
    }

    private struct Plate: View {
        let configuration: Configuration
        let zones: Zones
        @State private var hovered = false

        var body: some View {
            configuration.label
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(Color(nsColor: hovered ? zones.text : zones.secondaryText))
                .padding(.horizontal, 8)
                .frame(height: 24)
                .background(
                    RoundedRectangle(cornerRadius: Zones.controlRadius, style: .continuous)
                        .fill(Color(nsColor: configuration.isPressed ? zones.pressed : (hovered ? zones.hover : .clear)))
                )
                .contentShape(Rectangle())
                .onHover { hovered = $0 }
        }
    }
}

/// The model's own `NSTextField` in the SwiftUI header, so it is a plain
/// AppKit field (input methods, the Edit menu) the shell can focus directly.
private struct TypingField: NSViewRepresentable {
    let field: NSTextField
    let placeholder: String
    let placeholderColor: NSColor

    func makeNSView(context: Context) -> NSTextField { field }

    func updateNSView(_ field: NSTextField, context: Context) {
        field.placeholderAttributedString = NSAttributedString(
            string: placeholder,
            attributes: [.font: field.font ?? .systemFont(ofSize: 13.5), .foregroundColor: placeholderColor])
    }
}
