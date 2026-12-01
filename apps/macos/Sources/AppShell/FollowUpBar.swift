import AppKit
import TooleryCore

/// What the follow-up bar shows, from the tool's declaration, the session's
/// follow-up state and the text typed so far. Free of views so it can be tested.
enum FollowUpInput {
    /// The button at the right end of the bar.
    enum Button: Equatable {
        case send(enabled: Bool)
        case stop
    }

    /// The hint in the field: the state's placeholder, else the manifest's,
    /// else the app's own for the mode.
    static func placeholder(state: FollowUpState?, declared: ToolSummary.FollowUp, strings: Strings) -> String {
        if let text = state?.placeholder, !text.isEmpty { return text }
        if let text = declared.placeholder, !text.isEmpty { return text }
        return (state?.mode ?? declared.mode) == "revise" ? strings.followUpRevise : strings.followUpThread
    }

    /// Typing is possible only once the state says a follow-up would be accepted.
    static func fieldEnabled(state: FollowUpState?) -> Bool { state?.available == true }

    /// Stop while a turn or an answer runs; otherwise send, enabled when there is something to send.
    static func button(state: FollowUpState?, text: String) -> Button {
        if state?.pending?.isRunning == true { return .stop }
        return .send(enabled: fieldEnabled(state: state) && instruction(from: text) != nil)
    }

    /// The instruction to send for the field's text: trimmed, nil when empty.
    static func instruction(from text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}

/// The bar's text field: takes the first click even when the panel is not
/// key, like the page and the toolbar buttons, so one click starts typing.
final class FollowUpField: NSTextField {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// The input bar at the bottom of a result whose tool has `followUp`: one
/// text field and a send or stop button, with a hairline above, over the
/// panel's material. Return sends; the field keeps its text when the core
/// refuses it. Nothing is sent while an input method is composing.
final class FollowUpBar: NSView, NSTextFieldDelegate {
    /// Sends an instruction; returns true when the core accepted it (the field is then cleared).
    var onSend: (String) -> Bool = { _ in false }
    /// Stops the turn or answer that is running.
    var onStop: () -> Void = {}

    let field = FollowUpField(string: "")
    private let button = ToolbarButton()
    private let topHairline = NSView()
    private let strings: Strings
    private let declared: ToolSummary.FollowUp
    private var state: FollowUpState?
    private var shownButton: FollowUpInput.Button?

    private static let margin: CGFloat = 10
    private static let fieldHeight: CGFloat = 26
    private static let symbolConfig = NSImage.SymbolConfiguration(pointSize: 15, weight: .medium)

    init(declared: ToolSummary.FollowUp, strings: Strings) {
        self.declared = declared
        self.strings = strings
        super.init(frame: NSRect(x: 0, y: 0, width: PanelGeometry.width, height: PanelGeometry.followUpBarHeight))
        wantsLayer = true

        topHairline.wantsLayer = true
        addSubview(topHairline)

        field.font = .systemFont(ofSize: 13)
        field.bezelStyle = .roundedBezel
        field.usesSingleLineMode = true
        field.cell?.wraps = false
        field.cell?.isScrollable = true
        field.lineBreakMode = .byClipping
        field.focusRingType = .default
        field.delegate = self
        field.setAccessibilityLabel(FollowUpInput.placeholder(state: nil, declared: declared, strings: strings))
        addSubview(field)

        button.title = ""
        button.imagePosition = .imageOnly
        button.target = self
        button.action = #selector(buttonClicked)
        addSubview(button)

        update(nil)
        updateHairline()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    // The empty parts drag the panel, like the toolbar.
    override var mouseDownCanMoveWindow: Bool { true }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateHairline()
    }

    private func updateHairline() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            topHairline.layer?.backgroundColor = NSColor.separatorColor.cgColor
        }
    }

    override func layout() {
        super.layout()
        topHairline.frame = NSRect(x: 0, y: bounds.height - 0.5, width: bounds.width, height: 0.5)
        let buttonSize = button.frame.size
        let buttonX = bounds.width - Self.margin - buttonSize.width
        button.setFrameOrigin(NSPoint(x: buttonX, y: ((bounds.height - buttonSize.height) / 2).rounded()))
        field.frame = NSRect(
            x: Self.margin, y: ((bounds.height - Self.fieldHeight) / 2).rounded(),
            width: max(40, buttonX - 6 - Self.margin), height: Self.fieldHeight)
    }

    /// Whether `responder` is this bar's field (or the field editor editing it).
    func hasFocus(_ responder: NSResponder?) -> Bool {
        if responder === field { return true }
        guard let editor = responder as? NSTextView else { return false }
        return (editor.delegate as? NSTextField) === field
    }

    /// Shows a new follow-up state.
    func update(_ state: FollowUpState?) {
        self.state = state
        field.placeholderString = FollowUpInput.placeholder(state: state, declared: declared, strings: strings)
        // Disabling ends editing; the typed text stays.
        let enabled = FollowUpInput.fieldEnabled(state: state)
        if field.isEnabled != enabled { field.isEnabled = enabled }
        updateButton()
    }

    private func updateButton() {
        let wanted = FollowUpInput.button(state: state, text: field.stringValue)
        guard wanted != shownButton else { return }
        shownButton = wanted
        let symbol: String
        let label: String
        switch wanted {
        case .stop:
            symbol = "stop.circle.fill"
            label = strings.followUpStop
            button.isEnabled = true
        case .send(let enabled):
            symbol = "arrow.up.circle.fill"
            label = strings.followUpSend
            button.isEnabled = enabled
        }
        button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)?.withSymbolConfiguration(Self.symbolConfig)
        button.toolTip = label
        button.setAccessibilityLabel(label)
        button.frame.size = button.intrinsicContentSize
        button.updateAppearance()
        needsLayout = true
    }

    private func send() {
        guard FollowUpInput.fieldEnabled(state: state), let instruction = FollowUpInput.instruction(from: field.stringValue) else { return }
        if onSend(instruction) {
            field.stringValue = ""
            updateButton()
        }
    }

    @objc private func buttonClicked() {
        switch FollowUpInput.button(state: state, text: field.stringValue) {
        case .stop: onStop()
        case .send(let enabled): if enabled { send() }
        }
    }

    // MARK: - NSTextFieldDelegate

    func controlTextDidChange(_ notification: Notification) {
        updateButton()
    }

    /// Return sends, unless an input method is composing (Return then commits the composition).
    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        guard selector == #selector(NSResponder.insertNewline(_:)) else { return false }
        if textView.hasMarkedText() { return false }
        send()
        return true
    }
}
