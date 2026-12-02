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
    /// The first line of the selection, or a screenshot's size.
    @Published var input: String?
    /// Visual indicator for the current input source.
    @Published var inputKind: QuickInputKind = .selection
    /// Nothing selected and no screenshot: the header is a text field for the input.
    @Published var typing = false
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

    static let headerHeight: CGFloat = 46
    static let hintHeight: CGFloat = 34
    static let rowHeight: CGFloat = 44
    static let rowSpacing: CGFloat = 2
    static let padding: CGFloat = 6
    static let footerHeight: CGFloat = 28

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
        return Self.headerHeight + 1 + CGFloat(hints) * Self.hintHeight + listHeight + 1 + Self.footerHeight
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
                        .foregroundColor(.red)
                    Text(message)
                        .font(.callout)
                        .foregroundColor(.red)
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
                .padding(.horizontal, 14)
                .frame(maxWidth: .infinity, minHeight: ToolListModel.hintHeight, maxHeight: ToolListModel.hintHeight, alignment: .leading)
                .background(Color.red.opacity(0.08))
                .help(message)
            }
            Divider().opacity(0.6)
            VStack(spacing: ToolListModel.rowSpacing) {
                if model.rows.isEmpty {
                    Text(model.strings.noTools)
                        .foregroundColor(.secondary)
                        .frame(maxWidth: .infinity, minHeight: ToolListModel.rowHeight, maxHeight: ToolListModel.rowHeight)
                }
                ForEach(Array(model.rows.enumerated()), id: \.element.id) { index, row in
                    rowView(row, index: index, selected: index == model.selected)
                        .contentShape(Rectangle())
                        .onTapGesture { model.choose(index) }
                        .onHover { inside in if inside { model.selected = index } }
                }
            }
            .padding(.vertical, ToolListModel.padding)
            .padding(.horizontal, 6)
            Divider().opacity(0.5)
            footer
        }
        .ignoresSafeArea()
    }

    private var header: some View {
        HStack(spacing: 10) {
            sourceIcon
            if model.typing {
                TypingField(field: model.field, placeholder: model.strings.typePlaceholder)
            } else {
                Text(model.input ?? model.strings.noSelection)
                    .font(.system(size: 14))
                    .foregroundColor(model.input == nil ? .secondary : .primary)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            Spacer(minLength: 8)
            Button(action: model.takeScreenshot) {
                HStack(spacing: 4) {
                    Image(systemName: "viewfinder")
                        .font(.system(size: 12, weight: .medium))
                    Text(model.strings.screenshot)
                        .font(.system(size: 12, weight: .medium))
                }
                .foregroundColor(.primary)
                .padding(.horizontal, 9)
                .padding(.vertical, 4)
                .background(
                    RoundedRectangle(cornerRadius: 6.5, style: .continuous)
                        .fill(Color.primary.opacity(0.06))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 6.5, style: .continuous)
                        .strokeBorder(Color.primary.opacity(0.10), lineWidth: 0.5)
                )
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 14)
        .frame(height: ToolListModel.headerHeight)
    }

    private var sourceIcon: some View {
        let symbol: String
        let tint: Color
        switch model.inputKind {
        case .image:
            symbol = "photo"
            tint = .purple
        case .typing:
            symbol = "character.cursor.ibeam"
            tint = .secondary
        case .selection:
            symbol = "text.quote"
            tint = .secondary
        }
        return ZStack {
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .fill(model.inputKind == .image ? tint.opacity(0.16) : Color.primary.opacity(0.06))
            Image(systemName: symbol)
                .font(.system(size: 12, weight: .medium))
                .foregroundColor(tint)
        }
        .frame(width: 24, height: 24)
    }

    private func hint(_ text: String, action: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 12))
                .foregroundColor(.orange)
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
        HStack(spacing: 10) {
            ZStack {
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(selected ? Color.white.opacity(0.22) : row.badge.color.opacity(0.15))
                Image(systemName: row.badge.symbol)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundColor(selected ? .white : row.badge.color)
            }
            .frame(width: 26, height: 26)

            VStack(alignment: .leading, spacing: 1) {
                Text(row.name)
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundColor(selected ? .white : .primary)
                    .lineLimit(1)
                if !row.subtitle.isEmpty {
                    Text(row.subtitle)
                        .font(.system(size: 11))
                        .foregroundColor(selected ? .white.opacity(0.80) : .secondary)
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
        .padding(.horizontal, 9)
        .frame(height: ToolListModel.rowHeight)
        .background(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(selected ? Color.accentColor : Color.clear)
        )
    }

    private func keycap(_ text: String, selected: Bool) -> some View {
        Text(text)
            .font(.system(size: 11, weight: .medium))
            .monospacedDigit()
            .foregroundColor(selected ? .white : .secondary)
            .frame(minWidth: 20, minHeight: 19)
            .padding(.horizontal, 4)
            .background(
                RoundedRectangle(cornerRadius: 5, style: .continuous)
                    .fill(selected ? Color.white.opacity(0.22) : Color.primary.opacity(0.06))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 5, style: .continuous)
                    .strokeBorder(selected ? Color.white.opacity(0.26) : Color.primary.opacity(0.09), lineWidth: 0.5)
            )
    }

    private var footer: some View {
        HStack(spacing: 12) {
            footerHint("↩", model.strings.footerRun)
            if !model.rows.isEmpty {
                let range = model.rows.count == 1 ? "1" : "1–\(min(model.rows.count, 9))"
                footerHint(range, model.strings.footerQuick)
            }
            Spacer()
            footerHint("⎋", model.strings.footerClose)
        }
        .padding(.horizontal, 14)
        .frame(height: ToolListModel.footerHeight)
        .background(Color.primary.opacity(0.025))
    }

    private func footerHint(_ key: String, _ label: String) -> some View {
        HStack(spacing: 4) {
            Text(key)
                .font(.system(size: 10.5, weight: .medium))
                .foregroundColor(.secondary)
                .padding(.horizontal, 4)
                .padding(.vertical, 1)
                .background(
                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                        .fill(Color.primary.opacity(0.06))
                )
            Text(label)
                .font(.system(size: 11))
                .foregroundColor(.secondary)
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
