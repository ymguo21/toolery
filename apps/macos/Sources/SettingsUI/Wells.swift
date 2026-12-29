import AppContracts
import AppKit
import KeyboardShortcuts
import SwiftUI

// The parts the main window and the setup guide are built from: sections of
// rows in wells on the canvas, with the system's own controls in them.

extension EnvironmentValues {
    /// The colours of the palette chosen in Settings.
    @Entry var zones = Zones()
}

extension View {
    /// Draws the view and the controls in it in `zones`.
    func painted(_ zones: Zones) -> some View {
        environment(\.zones, zones)
            .foregroundStyle(Color(nsColor: zones.text))
            .tint(Color(nsColor: zones.accent))
            .buttonBorderShape(.roundedRectangle(radius: Zones.controlRadius))
    }

    /// The one filled button of a page.
    func primaryButton(_ zones: Zones) -> some View {
        buttonStyle(.borderedProminent).tint(Color(nsColor: zones.primaryButton))
    }

    /// Small text that explains.
    func secondary(_ zones: Zones, size: CGFloat = 12) -> some View {
        font(.system(size: size)).foregroundStyle(Color(nsColor: zones.secondaryText))
    }
}

/// A line between two parts of a zone, or (`strong`) between two zones.
struct Hairline: View {
    @Environment(\.zones) private var zones
    var strong = false
    var vertical = false

    var body: some View {
        Rectangle()
            .fill(Color(nsColor: strong ? zones.line : zones.hairline))
            .frame(width: vertical ? 1 : nil, height: vertical ? nil : 1)
    }
}

/// A page of sections that scrolls on the canvas.
struct WellForm<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) { content }
                .frame(maxWidth: 580)
                .padding(.horizontal, 22)
                .padding(.vertical, 20)
                .frame(maxWidth: .infinity)
        }
    }
}

/// Rows in a well, with a line between them, a title above and a note below.
struct WellSection<Rows: View>: View {
    @Environment(\.zones) private var zones
    var title: String?
    var footer: String?
    @ViewBuilder let rows: Rows

    init(_ title: String? = nil, footer: String? = nil, @ViewBuilder rows: () -> Rows) {
        self.title = title
        self.footer = footer
        self.rows = rows()
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Zones.wellRadius, style: .continuous)
        VStack(alignment: .leading, spacing: 7) {
            if let title {
                Text(title)
                    .font(.system(size: 13, weight: .semibold))
                    .padding(.horizontal, 2)
                    .accessibilityAddTraits(.isHeader)
            }
            Group(subviews: rows) { views in
                VStack(spacing: 0) {
                    ForEach(views) { view in
                        if view.id != views.first?.id { Hairline().padding(.horizontal, 12) }
                        view
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                    }
                }
            }
            .background(shape.fill(Color(nsColor: zones.well)))
            .overlay(shape.strokeBorder(Color(nsColor: zones.line), lineWidth: 0.5))
            if let footer {
                Text(footer)
                    .secondary(zones)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 2)
            }
        }
    }
}

/// One row of a well: what it is, with an optional note under it, and its
/// control at the right. The row is a group with the title for VoiceOver.
struct WellRow<Control: View>: View {
    @Environment(\.zones) private var zones
    let title: String
    let hint: String?
    /// A word beside the title, such as "Required".
    let tag: String?
    let control: Control

    init(_ title: String, hint: String? = nil, tag: String? = nil, @ViewBuilder control: () -> Control) {
        self.title = title
        self.hint = hint
        self.tag = tag
        self.control = control()
    }

    var body: some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 7) {
                    Text(title)
                    if let tag {
                        Text(tag)
                            .secondary(zones, size: 11.5)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1)
                            .background(RoundedRectangle(cornerRadius: Zones.keyRadius, style: .continuous).fill(Color(nsColor: zones.hover)))
                    }
                }
                if let hint {
                    Text(hint)
                        .secondary(zones)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
            control.labelsHidden()
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
    }
}

/// A row that records a hotkey.
struct WellRecorder: View {
    @Environment(\.zones) private var zones
    @ObservedObject var model: SettingsModel
    let title: String
    let hint: String?
    /// One of `HotkeyNames`.
    let hotkey: String

    init(_ title: String, hint: String? = nil, hotkey: String, model: SettingsModel) {
        self.title = title
        self.hint = hint
        self.hotkey = hotkey
        self.model = model
    }

    var body: some View {
        WellRow(title, hint: hint) {
            let shape = RoundedRectangle(cornerRadius: Zones.controlRadius, style: .continuous)
            RecorderField(hotkey: hotkey) { [model] in model.hotkeyChanged() }
                .fixedSize()
                .padding(.horizontal, 4)
                .frame(height: 26)
                .background(shape.fill(Color(nsColor: zones.canvas)))
                .overlay(shape.strokeBorder(Color(nsColor: zones.fieldEdge), lineWidth: 0.5))
                .accessibilityLabel(title)
        }
    }
}

/// The recorder without a border of its own: the system's search field, which it is, has round ends.
private struct RecorderField: NSViewRepresentable {
    let hotkey: String
    let changed: () -> Void

    func makeNSView(context: Context) -> KeyboardShortcuts.RecorderCocoa {
        let field = KeyboardShortcuts.RecorderCocoa(for: KeyboardShortcuts.Name(hotkey)) { _ in changed() }
        field.isBezeled = false
        field.isBordered = false
        field.drawsBackground = false
        field.focusRingType = .none
        return field
    }

    func updateNSView(_ field: KeyboardShortcuts.RecorderCocoa, context: Context) {}
}

/// A row with a switch.
struct WellToggle: View {
    let title: String
    var hint: String?
    @Binding var isOn: Bool

    init(_ title: String, hint: String? = nil, isOn: Binding<Bool>) {
        self.title = title
        self.hint = hint
        _isOn = isOn
    }

    var body: some View {
        WellRow(title, hint: hint) {
            Toggle(title, isOn: $isOn).toggleStyle(.switch).controlSize(.small)
        }
    }
}

/// A row with a pop-up button.
struct WellPicker<Value: Hashable>: View {
    let title: String
    let options: [(value: Value, label: String)]
    @Binding var selection: Value

    init(_ title: String, selection: Binding<Value>, options: [(value: Value, label: String)]) {
        self.title = title
        self.options = options
        _selection = selection
    }

    var body: some View {
        WellRow(title) {
            Picker(title, selection: $selection) {
                ForEach(options.indices, id: \.self) { Text(options[$0].label).tag(options[$0].value) }
            }
            .pickerStyle(.menu)
            .fixedSize()
        }
    }
}

/// The look of a text field in a well: the canvas colour, and the accent
/// around it while it has the keyboard.
struct WellFieldStyle: ViewModifier {
    @Environment(\.zones) private var zones
    @FocusState private var focused: Bool
    var width: CGFloat? = 248

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: Zones.controlRadius, style: .continuous)
        content
            .textFieldStyle(.plain)
            .focused($focused)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .frame(width: width)
            .background(shape.fill(Color(nsColor: zones.canvas)))
            .overlay(shape.strokeBorder(Color(nsColor: focused ? zones.accent : zones.fieldEdge), lineWidth: focused ? 1 : 0.5))
            .background {
                if focused { shape.inset(by: -1.5).stroke(Color(nsColor: zones.focusRing), lineWidth: 3) }
            }
    }
}

/// "Granted", "Available": a tick and a word in green.
struct GoodStatus: View {
    @Environment(\.zones) private var zones
    let text: String

    var body: some View {
        Label(text, systemImage: "checkmark.circle")
            .font(.system(size: 12.5))
            .foregroundStyle(Color(nsColor: zones.green))
    }
}

// MARK: - The lists at the left

extension View {
    /// The row of a sidebar list with the palette's quiet selection. The
    /// system's own is drawn in the system accent, which only the neutral
    /// palette follows.
    func sidebarRow(selected: Bool, _ zones: Zones) -> some View {
        background(PlainSelection())
            .listRowBackground(
                RoundedRectangle(cornerRadius: Zones.controlRadius, style: .continuous)
                    .fill(Color(nsColor: selected ? zones.selected : .clear))
                    .padding(.horizontal, 10)
            )
    }
}

/// Turns off the selection drawing of the table it is in.
private struct PlainSelection: NSViewRepresentable {
    final class Finder: NSView {
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            var view = superview
            while let current = view, !(current is NSTableView) { view = current.superview }
            (view as? NSTableView)?.selectionHighlightStyle = .none
        }
    }

    func makeNSView(context: Context) -> Finder { Finder() }
    func updateNSView(_ view: Finder, context: Context) {}
}

// MARK: - The palettes

/// The palettes as small pictures of a panel, each in its own colours; the
/// chosen one has a ring.
struct PalettePicker: View {
    @Environment(\.zones) private var zones
    let strings: Strings
    let selection: String
    let choose: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(strings.palette)
            HStack(alignment: .top, spacing: 18) {
                ForEach(DisplaySettings.palettes, id: \.self) { palette in
                    let chosen = palette == selection
                    Button { choose(palette) } label: {
                        VStack(spacing: 5) {
                            PalettePreview(zones: Zones(palette))
                                .padding(3)
                                .overlay {
                                    if chosen {
                                        RoundedRectangle(cornerRadius: 9, style: .continuous)
                                            .strokeBorder(Color(nsColor: zones.accent), lineWidth: 2)
                                    }
                                }
                            Text(strings.paletteName(palette))
                                .font(.system(size: 12, weight: chosen ? .semibold : .regular))
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(strings.paletteName(palette))
                    .accessibilityAddTraits(chosen ? .isSelected : [])
                }
            }
        }
        .padding(.vertical, 3)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(strings.palette)
    }
}

/// A panel in miniature: the frame with its primary button, the result's
/// lines on the canvas, the well, and the log.
private struct PalettePreview: View {
    let zones: Zones

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Color(nsColor: zones.frame)
                .frame(height: 12)
                .overlay(alignment: .trailing) {
                    bar(zones.primaryButton, width: 16, height: 6).padding(.trailing, 4)
                }
            rule
            VStack(alignment: .leading, spacing: 4) {
                bar(zones.text, width: 44, height: 3)
                bar(zones.secondaryText, width: 60, height: 2)
            }
            .padding(.leading, 8)
            .padding(.top, 7)
            Spacer(minLength: 0)
            RoundedRectangle(cornerRadius: 3, style: .continuous)
                .fill(Color(nsColor: zones.well))
                .overlay(RoundedRectangle(cornerRadius: 3, style: .continuous).strokeBorder(Color(nsColor: zones.line), lineWidth: 0.5))
                .frame(height: 14)
                .padding(.horizontal, 5)
                .padding(.bottom, 4)
            rule
            Color(nsColor: zones.log).frame(height: 9)
        }
        .frame(width: 92, height: 64)
        .background(Color(nsColor: zones.canvas))
        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Color(nsColor: zones.fieldEdge), lineWidth: 0.5))
        .accessibilityHidden(true)
    }

    private var rule: some View {
        Color(nsColor: zones.line).frame(height: 0.5)
    }

    private func bar(_ color: NSColor, width: CGFloat, height: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 1).fill(Color(nsColor: color)).frame(width: width, height: height)
    }
}
