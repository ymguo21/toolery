import AppContracts
import AppKit
import QuartzCore
import TooleryCore

/// What the follow-up bar shows, from the tool's declaration, the session's
/// follow-up state and the text typed so far. Free of views so it can be tested.
enum FollowUpInput {
    /// The button at the right end of the bar.
    enum Button: Equatable {
        case send(enabled: Bool)
        case stop
    }

    /// What Return does in the field.
    enum ReturnKey: Equatable {
        case send
        /// ⇧↩ and ⌥↩ start a new line, as in Messages.
        case newLine
        /// An input method is composing: Return commits the composition.
        case compose
    }

    /// Lines the field grows to before it scrolls.
    static let maxLines = 5
    /// The field's inset around the text, and the bar's margin above and below the field.
    static let textInset = CGSize(width: 2, height: 7)
    static let barPadding: CGFloat = 7

    /// The hint in the field: the state's placeholder, else the manifest's,
    /// else the app's own.
    static func placeholder(state: FollowUpState?, declared: ToolSummary.FollowUp, strings: Strings) -> String {
        if let text = state?.placeholder, !text.isEmpty { return text }
        if let text = declared.placeholder, !text.isEmpty { return text }
        return strings.followUpPlaceholder
    }

    /// The undo button: shown while there is something to undo, usable while nothing runs.
    static func undo(state: FollowUpState?) -> (visible: Bool, enabled: Bool) {
        let visible = (state?.undoable ?? 0) > 0
        return (visible, visible && state?.pending?.isRunning != true)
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

    /// What Return does with these modifiers held, or while an input method composes.
    static func returnKey(modifiers: NSEvent.ModifierFlags, composing: Bool) -> ReturnKey {
        if composing { return .compose }
        return modifiers.contains(.shift) || modifiers.contains(.option) ? .newLine : .send
    }

    /// The field's height for text laid out `textHeight` tall: one line at
    /// least, `maxLines` at most (the text scrolls beyond).
    static func fieldHeight(textHeight: CGFloat, lineHeight: CGFloat) -> CGFloat {
        let lines = min(max(textHeight, lineHeight), lineHeight * CGFloat(maxLines))
        return (lines + 2 * textInset.height).rounded(.up)
    }

    /// The bar's height around a field of `fieldHeight`: never below the one-line bar.
    static func barHeight(fieldHeight: CGFloat) -> CGFloat {
        max(PanelGeometry.followUpBarHeight, fieldHeight + 2 * barPadding)
    }
}

/// The text view of the bar's field: takes the first click even when the
/// panel is not key, like the page and the toolbar buttons, so one click
/// starts typing; draws the placeholder while it is empty.
final class FollowUpTextView: NSTextView {
    var placeholder = "" { didSet { needsDisplay = true } }
    var placeholderColor = NSColor.placeholderTextColor { didSet { needsDisplay = true } }
    var onFocusChange: (Bool) -> Void = { _ in }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func becomeFirstResponder() -> Bool {
        let became = super.becomeFirstResponder()
        if became { onFocusChange(true) }
        return became
    }

    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned { onFocusChange(false) }
        return resigned
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        guard string.isEmpty, !placeholder.isEmpty, let font else { return }
        let padding = textContainer?.lineFragmentPadding ?? 0
        let origin = NSPoint(x: textContainerOrigin.x + padding, y: textContainerOrigin.y)
        let attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: placeholderColor]
        let width = bounds.width - origin.x - padding
        (placeholder as NSString).draw(with: NSRect(x: origin.x, y: origin.y, width: width, height: bounds.height - origin.y),
                                       options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: attributes)
    }
}

/// The field of the bar: the mark that also starts each request in the log,
/// the text view, and room at the right for the buttons. Its edge takes the
/// accent, with a ring around it, while it has the keyboard; it is dimmed
/// while nothing can be typed.
final class FollowUpFieldBox: NSView {
    let scrollView = NSScrollView()
    private let ring = CALayer()
    private let prompt = NSImageView()
    var zones = Zones() { didSet { updateColors() } }
    /// Right padding reserved for the action buttons.
    var trailingInset: CGFloat = 34 { didSet { needsLayout = true } }
    /// Left of the text: the prompt mark.
    static let leadingInset: CGFloat = 22
    private static let ringWidth: CGFloat = 3

    var focused = false {
        didSet {
            updateColors()
            updateFocusRing()
        }
    }
    var isEnabled = false { didSet { alphaValue = isEnabled ? 1 : 0.55 } }

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer?.cornerRadius = Zones.controlRadius
        layer?.cornerCurve = .continuous
        layer?.masksToBounds = false
        ring.cornerRadius = Zones.controlRadius + Self.ringWidth
        ring.cornerCurve = .continuous
        ring.borderWidth = Self.ringWidth
        ring.opacity = 0
        layer?.addSublayer(ring)
        prompt.image = NSImage(systemSymbolName: "chevron.right", accessibilityDescription: nil)?
            .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 10, weight: .semibold))
        prompt.setAccessibilityElement(false)
        addSubview(prompt)
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        scrollView.borderType = .noBorder
        addSubview(scrollView)
        updateColors()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    /// The height of one line of the field, which the prompt mark is centred on.
    var lineHeight: CGFloat = 30 { didSet { needsLayout = true } }

    override func layout() {
        super.layout()
        prompt.frame = NSRect(x: 7, y: bounds.height - lineHeight, width: 12, height: lineHeight)
        scrollView.frame = NSRect(
            x: Self.leadingInset, y: 0, width: max(20, bounds.width - Self.leadingInset - trailingInset), height: bounds.height)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        ring.frame = bounds.insetBy(dx: -Self.ringWidth, dy: -Self.ringWidth)
        CATransaction.commit()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateColors()
    }

    private func updateFocusRing() {
        let target: Float = focused ? 1 : 0
        if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            let anim = CABasicAnimation(keyPath: "opacity")
            anim.fromValue = ring.presentation()?.opacity ?? ring.opacity
            anim.toValue = target
            anim.duration = 0.14
            anim.timingFunction = CAMediaTimingFunction(name: .easeOut)
            ring.add(anim, forKey: "focusOpacity")
        }
        ring.opacity = target
    }

    private func updateColors() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            layer?.backgroundColor = (focused ? zones.canvas : zones.field).cgColor
            layer?.borderColor = (focused ? zones.accent : zones.fieldEdge).cgColor
            layer?.borderWidth = focused ? 1 : 0.5
            ring.borderColor = zones.focusRing.cgColor
        }
        prompt.contentTintColor = focused ? zones.accentText : zones.secondaryText
    }
}

/// The round send and stop button: the symbol alone, tinted (the accent
/// colour when there is something to send), dimmed a little on hover, with
/// no plate behind it.
final class FollowUpActionButton: NSButton {
    var tint: NSColor = .tertiaryLabelColor { didSet { updateTint() } }
    private var hovered = false { didSet { alphaValue = (hovered && isEnabled) ? 0.82 : 1 } }
    private var tracking: NSTrackingArea?

    override init(frame: NSRect) {
        super.init(frame: frame)
        isBordered = false
        imagePosition = .imageOnly
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override var intrinsicContentSize: NSSize { NSSize(width: 22, height: 22) }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self, userInfo: nil)
        addTrackingArea(area)
        tracking = area
    }

    override func mouseEntered(with event: NSEvent) { hovered = true }
    override func mouseExited(with event: NSEvent) { hovered = false }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateTint()
    }

    private func updateTint() {
        effectiveAppearance.performAsCurrentDrawingAppearance { contentTintColor = tint }
    }
}

/// The input bar at the bottom of a result whose tool has `followUp`: a text
/// field that grows with what is typed (one line to five, then it scrolls),
/// an undo button while there is a revision to undo, and a send or stop
/// button. It is part of the panel's frame, with a line above. Return sends,
/// ⇧↩ or ⌥↩ start a new line; the field keeps its text when the core refuses
/// it. Nothing is sent while an input method is composing.
final class FollowUpBar: NSView, NSTextViewDelegate {
    /// Sends an instruction; returns true when the core accepted it (the field is then cleared).
    var onSend: (String) -> Bool = { _ in false }
    /// Stops the message that is running.
    var onStop: () -> Void = {}
    /// Goes back one version of the result.
    var onUndo: () -> Void = {}
    /// The bar wants another height (the field grew or shrank).
    var onHeightChange: (CGFloat) -> Void = { _ in }
    var zones = Zones() { didSet { applyZones() } }

    private let line = ZoneFill(Zones().line)
    let textView = FollowUpTextView(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
    private let box = FollowUpFieldBox()
    private let button = FollowUpActionButton()
    let undoButton = ToolbarButton()
    private let strings: Strings
    private let declared: ToolSummary.FollowUp
    private var state: FollowUpState?
    private var shownButton: FollowUpInput.Button?
    private var shownUndoCount = 0
    private(set) var isFieldEnabled = false
    private var fontSize: CGFloat = 13
    /// The height last passed to `onHeightChange`.
    private var reportedHeight = PanelGeometry.followUpBarHeight

    private static let margin: CGFloat = 8
    private static let innerRightPad: CGFloat = 4
    private static let symbolConfig = NSImage.SymbolConfiguration(pointSize: 18, weight: .regular)
    private static let undoSymbolConfig = NSImage.SymbolConfiguration(pointSize: 11, weight: .semibold)

    init(declared: ToolSummary.FollowUp, strings: Strings) {
        self.declared = declared
        self.strings = strings
        super.init(frame: NSRect(x: 0, y: 0, width: PanelGeometry.width, height: PanelGeometry.followUpBarHeight))
        wantsLayer = true
        line.frame = NSRect(x: 0, y: bounds.height - 1, width: bounds.width, height: 1)
        line.autoresizingMask = [.width, .minYMargin]
        addSubview(line)

        textView.isRichText = false
        textView.importsGraphics = false
        textView.allowsUndo = true
        textView.drawsBackground = false
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.autoresizingMask = [.width]
        textView.textContainerInset = FollowUpInput.textInset
        textView.textContainer?.widthTracksTextView = true
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.delegate = self
        textView.onFocusChange = { [weak self] focused in self?.box.focused = focused }
        textView.setAccessibilityLabel(FollowUpInput.placeholder(state: nil, declared: declared, strings: strings))
        box.scrollView.documentView = textView
        addSubview(box)
        applyFont()

        button.title = ""
        button.target = self
        button.action = #selector(buttonClicked)
        box.addSubview(button)

        undoButton.title = ""
        undoButton.image = NSImage(systemSymbolName: "arrow.uturn.backward", accessibilityDescription: strings.followUpUndo)?.withSymbolConfiguration(Self.undoSymbolConfig)
        undoButton.imagePosition = .imageLeading
        undoButton.toolTip = strings.followUpUndo
        undoButton.setAccessibilityLabel(strings.followUpUndo)
        undoButton.target = self
        undoButton.action = #selector(undoClicked)
        undoButton.isHidden = true
        box.addSubview(undoButton)

        applyZones()
        update(nil)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    /// What is typed in the field.
    var text: String {
        get { textView.string }
        set {
            textView.string = newValue
            textChanged()
        }
    }

    /// The hint shown while the field is empty.
    var placeholder: String { textView.placeholder }

    /// The field's font size: the app's text size setting scales it like the result text.
    func setTextScale(_ scale: CGFloat) {
        let size = (13 * scale).rounded()
        guard size != fontSize else { return }
        fontSize = size
        applyFont()
        textChanged()
    }

    private func applyFont() {
        let font = NSFont.systemFont(ofSize: fontSize)
        textView.font = font
        textView.typingAttributes = [.font: font, .foregroundColor: zones.text]
    }

    private func applyZones() {
        line.color = zones.line
        box.zones = zones
        undoButton.zones = zones
        textView.placeholderColor = zones.secondaryText
        textView.insertionPointColor = zones.accent
        updateTextColor()
        applyFont()
        shownButton = nil
        updateButton()
    }

    private func updateTextColor() {
        textView.textColor = isFieldEnabled ? zones.text : zones.faintText
    }

    // The empty parts drag the panel, like the toolbar.
    override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }

    /// The height of one line of the field's font.
    private var lineHeight: CGFloat {
        guard let layoutManager = textView.layoutManager, let font = textView.font else { return 16 }
        return layoutManager.defaultLineHeight(for: font)
    }

    /// The height of the field for what is typed now.
    private var wantedFieldHeight: CGFloat {
        guard let layoutManager = textView.layoutManager, let container = textView.textContainer else {
            return FollowUpInput.fieldHeight(textHeight: lineHeight, lineHeight: lineHeight)
        }
        layoutManager.ensureLayout(for: container)
        return FollowUpInput.fieldHeight(textHeight: layoutManager.usedRect(for: container).height, lineHeight: lineHeight)
    }

    /// The bar's height for what is typed now.
    var wantedHeight: CGFloat { FollowUpInput.barHeight(fieldHeight: wantedFieldHeight) }

    override func layout() {
        super.layout()
        let boxWidth = max(80, bounds.width - 2 * Self.margin)
        let buttonSize = button.frame.size
        let undoSize = undoButton.isHidden ? .zero : undoButton.frame.size
        let trailingInset = Self.innerRightPad + buttonSize.width + (undoButton.isHidden ? 6 : 5 + undoSize.width + 6)
        box.trailingInset = trailingInset
        let textWidth = max(40, boxWidth - FollowUpFieldBox.leadingInset - trailingInset)
        // The text wraps at the new width before its height is measured.
        if abs(textView.frame.width - textWidth) > 0.5 { textView.frame.size.width = textWidth }
        let oneLine = FollowUpInput.fieldHeight(textHeight: lineHeight, lineHeight: lineHeight)
        box.lineHeight = oneLine
        let wanted = wantedFieldHeight
        // Never taller than the bar the panel gave (it keeps at most half of itself for the bar).
        let fieldHeight = min(wanted, max(oneLine, bounds.height - 2 * FollowUpInput.barPadding))
        let fieldY = ((bounds.height - fieldHeight) / 2).rounded()
        box.frame = NSRect(x: Self.margin, y: fieldY, width: boxWidth, height: fieldHeight)

        // The buttons sit inside the right edge of the field, on its last line.
        let innerCenterY = min(fieldHeight, oneLine) / 2
        let buttonX = boxWidth - Self.innerRightPad - buttonSize.width
        button.setFrameOrigin(NSPoint(x: buttonX, y: (innerCenterY - buttonSize.height / 2).rounded()))
        if !undoButton.isHidden {
            undoButton.setFrameOrigin(NSPoint(x: buttonX - 5 - undoSize.width, y: (innerCenterY - undoSize.height / 2).rounded()))
        }

        textView.minSize = NSSize(width: 0, height: box.bounds.height)
        textView.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        textView.frame.size.width = box.scrollView.contentSize.width
        // Another width (the panel resized, the undo button came or went) wraps the text differently.
        let barHeight = FollowUpInput.barHeight(fieldHeight: wanted)
        if abs(barHeight - reportedHeight) > 0.5 {
            reportedHeight = barHeight
            DispatchQueue.main.async { [weak self] in self?.onHeightChange(barHeight) }
        }
    }

    /// Whether `responder` is this bar's field.
    func hasFocus(_ responder: NSResponder?) -> Bool { responder === textView }

    /// The view to give keyboard focus to, when typing is possible.
    var focusTarget: NSView? { isFieldEnabled ? textView : nil }

    /// Shows a new follow-up state.
    func update(_ state: FollowUpState?) {
        self.state = state
        textView.placeholder = FollowUpInput.placeholder(state: state, declared: declared, strings: strings)
        // Disabling keeps the typed text; it can be sent once a follow-up is possible again.
        let enabled = FollowUpInput.fieldEnabled(state: state)
        if isFieldEnabled != enabled {
            isFieldEnabled = enabled
            box.isEnabled = enabled
            textView.isEditable = enabled
            textView.isSelectable = enabled
            updateTextColor()
            if !enabled, window?.firstResponder === textView { window?.makeFirstResponder(nil) }
        }
        let undo = FollowUpInput.undo(state: state)
        let undoCount = state?.undoable ?? 0
        if undoButton.isHidden == undo.visible {
            undoButton.isHidden = !undo.visible
            needsLayout = true
        }
        if undoCount != shownUndoCount {
            shownUndoCount = undoCount
            undoButton.title = undoCount > 0 ? " \(undoCount)" : ""
            undoButton.updateAppearance()
            undoButton.frame.size = NSSize(width: undoButton.intrinsicContentSize.width, height: 22)
            needsLayout = true
        }
        if undoButton.isEnabled != undo.enabled { undoButton.isEnabled = undo.enabled }
        updateButton()
    }

    /// Runs the undo of the last revision, when it can run now (the button, or the follow-up undo shortcut).
    @discardableResult
    func undoIfPossible() -> Bool {
        guard FollowUpInput.undo(state: state).enabled else { return false }
        onUndo()
        return true
    }

    private func updateButton() {
        let wanted = FollowUpInput.button(state: state, text: textView.string)
        guard wanted != shownButton else { return }
        shownButton = wanted
        let symbol: String
        let label: String
        let tint: NSColor
        switch wanted {
        case .stop:
            symbol = "stop.circle.fill"
            label = strings.followUpStop
            button.isEnabled = true
            tint = zones.text
        case .send(let enabled):
            symbol = "arrow.up.circle.fill"
            label = strings.followUpSend
            button.isEnabled = enabled
            tint = enabled ? zones.accent : zones.faintText
        }
        button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)?.withSymbolConfiguration(Self.symbolConfig)
        button.toolTip = label
        button.setAccessibilityLabel(label)
        button.tint = tint
        button.frame.size = button.intrinsicContentSize
        needsLayout = true
    }

    /// The text changed: the button may change, and the bar may need another height.
    private func textChanged() {
        updateButton()
        textView.needsDisplay = true
        // Compared with the last height asked for, not the frame: the panel may give less (at most half its height).
        let height = wantedHeight
        if abs(height - reportedHeight) > 0.5 {
            reportedHeight = height
            onHeightChange(height)
        }
        needsLayout = true
    }

    private func send() {
        guard isFieldEnabled, let instruction = FollowUpInput.instruction(from: textView.string) else { return }
        if onSend(instruction) {
            text = ""
        }
    }

    @objc private func undoClicked() {
        undoIfPossible()
    }

    @objc private func buttonClicked() {
        switch FollowUpInput.button(state: state, text: textView.string) {
        case .stop: onStop()
        case .send(let enabled): if enabled { send() }
        }
    }

    // MARK: - NSTextViewDelegate

    func textDidChange(_ notification: Notification) {
        textChanged()
    }

    /// Return sends; ⇧↩ and ⌥↩ start a new line; while an input method is
    /// composing, Return commits the composition.
    func textView(_ textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        let returnKeys = [#selector(NSResponder.insertNewline(_:)), #selector(NSResponder.insertNewlineIgnoringFieldEditor(_:))]
        guard returnKeys.contains(selector) else { return false }
        let event = NSApp?.currentEvent
        let modifiers = event?.type == .keyDown ? (event?.modifierFlags ?? []) : []
        let optionReturn = selector == #selector(NSResponder.insertNewlineIgnoringFieldEditor(_:))
        switch FollowUpInput.returnKey(modifiers: optionReturn ? modifiers.union(.option) : modifiers, composing: textView.hasMarkedText()) {
        case .compose:
            return false
        case .newLine:
            textView.insertText("\n", replacementRange: textView.selectedRange())
            return true
        case .send:
            send()
            return true
        }
    }
}
