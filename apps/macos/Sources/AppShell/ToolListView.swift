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
    let subtitle: String
    let badge: ToolBadge
}

/// What the tool list shows. The shell fills it; the view only draws it.
final class ToolListModel: NSObject, ObservableObject, NSTextFieldDelegate {
    @Published var strings = Strings(locale: "en")
    @Published var rows: [ToolRow] = []
    /// Nil when no row can be picked.
    @Published var selected: Int?
    /// The first line of the selection, or a screenshot's label.
    @Published var input: String?
    /// Compact metadata badge (selection char count or screenshot dimensions).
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

    static let headerHeight: CGFloat = 50
    static let hintHeight: CGFloat = 34
    static let rowHeight: CGFloat = 46
    static let rowSpacing: CGFloat = 3
    static let padding: CGFloat = 8
    static let footerHeight: CGFloat = 30

    override init() {
        super.init()
        field.isBordered = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.font = .systemFont(ofSize: 14)
        field.lineBreakMode = .byTruncatingTail
        field.cell?.isScrollable = true
        field.delegate = self
    }

    func controlTextDidChange(_ notification: Notification) { typedChanged() }

    /// Exact panel height for the current content without waiting for SwiftUI layout.
    var height: CGFloat {
        let hints = [trustHint, screenHint, message != nil].filter { $0 }.count
        let count = max(rows.count, 1)
        let listHeight = CGFloat(count) * Self.rowHeight + CGFloat(max(count - 1, 0)) * Self.rowSpacing + 2 * Self.padding
        return Self.headerHeight + CGFloat(hints) * Self.hintHeight + listHeight + Self.footerHeight
    }
}

struct ToolListView: View {
    @ObservedObject var model: ToolListModel

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            if model.trustHint { hint(model.strings.accessibilityHint, action: model.grantTrust) }
            if model.screenHint { hint(model.strings.screenRecordingHint, action: model.grantScreen) }
            if let message = model.message {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.circle.fill")
                        .font(.system(size: 13))
                        .foregroundStyle(.red)
                    Text(message)
                        .font(.callout)
                        .foregroundStyle(.red)
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
                .padding(.horizontal, 14)
                .frame(maxWidth: .infinity, minHeight: ToolListModel.hintHeight, maxHeight: ToolListModel.hintHeight, alignment: .leading)
                .background(Color.red.opacity(0.08))
                .help(message)
            }
            VStack(spacing: ToolListModel.rowSpacing) {
                if model.rows.isEmpty {
                    Text(model.strings.noTools)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, minHeight: ToolListModel.rowHeight, maxHeight: ToolListModel.rowHeight)
                }
                ForEach(Array(model.rows.enumerated()), id: \.element.id) { index, row in
                    rowView(row, index: index, selected: index == model.selected)
                        .contentShape(Rectangle())
                        .onTapGesture { model.choose(index) }
                        .onHover { inside in if inside { model.hoverRow(index) } }
                }
            }
            .padding(.vertical, ToolListModel.padding)
            .padding(.horizontal, 8)
            footer
        }
        .ignoresSafeArea()
    }

    private var header: some View {
        HStack(spacing: 9) {
            sourceIcon
            if model.typing {
                TypingField(field: model.field, placeholder: model.strings.typePlaceholder)
            } else {
                Text(model.input ?? model.strings.noSelection)
                    .font(.system(size: 14))
                    .foregroundStyle(model.input == nil ? HierarchicalShapeStyle.secondary : HierarchicalShapeStyle.primary)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            if let meta = model.inputMeta, !model.typing {
                Text(meta)
                    .font(.system(size: 10.5, weight: .medium))
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(Capsule().fill(Color.primary.opacity(0.06)))
                    .fixedSize()
            }
            Spacer(minLength: 6)
            Button(action: model.takeScreenshot) {
                HStack(spacing: 4) {
                    Image(systemName: "viewfinder")
                        .font(.system(size: 11.5, weight: .medium))
                    Text(model.strings.screenshot)
                        .font(.system(size: 12, weight: .medium))
                }
                .foregroundStyle(.primary)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(Capsule().fill(Color.primary.opacity(0.065)))
                .overlay(Capsule().strokeBorder(Color.primary.opacity(0.11), lineWidth: 0.5))
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 14)
        .frame(height: ToolListModel.headerHeight)
    }

    @ViewBuilder
    private var sourceIcon: some View {
        if model.inputKind == .image, let thumb = model.inputThumbnail {
            Image(nsImage: thumb)
                .resizable()
                .aspectRatio(contentMode: .fill)
                .frame(width: 34, height: 24)
                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 6, style: .continuous)
                        .strokeBorder(Color.primary.opacity(0.14), lineWidth: 0.5)
                )
        } else {
            let symbol: String = {
                switch model.inputKind {
                case .image: return "photo"
                case .typing: return "character.cursor.ibeam"
                case .selection: return "text.quote"
                }
            }()
            let tint: Color = model.inputKind == .image ? .purple : .secondary
            ZStack {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(model.inputKind == .image ? tint.opacity(0.16) : Color.primary.opacity(0.055))
                Image(systemName: symbol)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(tint)
            }
            .frame(width: 26, height: 26)
        }
    }

    private func hint(_ text: String, action: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 12))
                .foregroundStyle(.orange)
            Text(text)
                .font(.system(size: 12))
                .lineLimit(1)
                .truncationMode(.tail)
            Spacer(minLength: 8)
            Button(model.strings.grant, action: action)
                .controlSize(.small)
        }
        .padding(.horizontal, 14)
        .frame(height: ToolListModel.hintHeight)
        .background(Color.orange.opacity(0.09))
    }

    private func rowView(_ row: ToolRow, index: Int, selected: Bool) -> some View {
        HStack(spacing: 11) {
            ZStack {
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .fill(row.badge.color.opacity(selected ? 0.22 : 0.14))
                Image(systemName: row.badge.symbol)
                    .symbolRenderingMode(.hierarchical)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(row.badge.color)
            }
            .frame(width: 28, height: 28)

            VStack(alignment: .leading, spacing: 1.5) {
                Text(row.name)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                if !row.subtitle.isEmpty {
                    Text(row.subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
            }

            Spacer(minLength: 8)

            // Clean single keycap: ↩ on the selected row, ⌘1–⌘9 on others.
            if selected {
                keycap("↩", selected: true)
            } else if index < 9 {
                keycap("⌘\(index + 1)", selected: false)
            }
        }
        .padding(.horizontal, 10)
        .frame(height: ToolListModel.rowHeight)
        .background(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .fill(selected ? Color.accentColor.opacity(0.14) : Color.clear)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .strokeBorder(selected ? Color.accentColor.opacity(0.28) : Color.clear, lineWidth: 0.5)
        )
    }

    private func keycap(_ text: String, selected: Bool) -> some View {
        Text(text)
            .font(.system(size: 11, weight: .medium))
            .monospacedDigit()
            .foregroundStyle(selected ? Color.white : Color.secondary)
            .frame(minWidth: 22, minHeight: 20)
            .padding(.horizontal, 5)
            .background(
                RoundedRectangle(cornerRadius: 6.5, style: .continuous)
                    .fill(selected ? Color.accentColor : Color.primary.opacity(0.06))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 6.5, style: .continuous)
                    .strokeBorder(selected ? Color.clear : Color.primary.opacity(0.09), lineWidth: 0.5)
            )
    }

    private var footer: some View {
        HStack(spacing: 12) {
            footerHint("↩", model.strings.footerRun)
            if !model.rows.isEmpty {
                let range = model.rows.count == 1 ? "⌘1" : "⌘1–\(min(model.rows.count, 9))"
                footerHint(range, model.strings.footerQuick)
            }
            Spacer()
            footerHint("⎋", model.strings.footerClose)
        }
        .padding(.horizontal, 14)
        .frame(height: ToolListModel.footerHeight)
    }

    private func footerHint(_ key: String, _ label: String) -> some View {
        HStack(spacing: 4) {
            Text(key)
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 4)
                .padding(.vertical, 1)
                .background(
                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                        .fill(Color.primary.opacity(0.06))
                )
            Text(label)
                .font(.system(size: 11))
                .foregroundStyle(.secondary)
        }
    }
}

/// The model's own `NSTextField` in the SwiftUI header, so it is a plain
/// AppKit field (input methods, the Edit menu) the shell can focus directly.
private struct TypingField: NSViewRepresentable {
    let field: NSTextField
    let placeholder: String

    func makeNSView(context: Context) -> NSTextField { field }

    func updateNSView(_ field: NSTextField, context: Context) {
        field.placeholderString = placeholder
    }
}
