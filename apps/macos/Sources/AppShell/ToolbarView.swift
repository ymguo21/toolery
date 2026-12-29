import AppContracts
import AppKit
import SwiftUI
import TooleryCore

/// A button of the frame: an icon or a word without a plate until the pointer
/// is on it, or the panel's one filled button for the primary command.
/// Accepts first mouse even when the panel is not key.
final class ToolbarButton: NSButton {
    var zones = Zones() { didSet { updateAppearance() } }
    var isPrimaryAction = false { didSet { updateAppearance() } }
    var isToggledActive = false { didSet { updateAppearance() } }
    private var hovered = false { didSet { updateAppearance() } }
    private var pressed = false { didSet { updateAppearance() } }
    private var tracking: NSTrackingArea?

    static let height: CGFloat = 24
    private static let titleFont = NSFont.systemFont(ofSize: 12.5, weight: .medium)

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        isBordered = false
        wantsLayer = true
        layer?.cornerRadius = Zones.controlRadius
        layer?.cornerCurve = .continuous
        layer?.masksToBounds = true
        font = Self.titleFont
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override var isEnabled: Bool {
        didSet { updateAppearance() }
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self, userInfo: nil)
        addTrackingArea(area)
        tracking = area
    }

    override func mouseEntered(with event: NSEvent) { hovered = true }
    override func mouseExited(with event: NSEvent) { hovered = false }

    override func mouseDown(with event: NSEvent) {
        guard isEnabled else { return }
        pressed = true
        super.mouseDown(with: event)
        pressed = false
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateAppearance()
    }

    override var intrinsicContentSize: NSSize {
        if imagePosition == .imageOnly { return NSSize(width: 26, height: Self.height) }
        var width = attributedTitle.size().width.rounded(.up) + (isPrimaryAction ? 24 : 16)
        if imagePosition == .imageLeading, let image { width += image.size.width }
        return NSSize(width: width, height: Self.height)
    }

    func updateAppearance() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            let plate: NSColor
            let ink: NSColor
            if isPrimaryAction {
                plate = pressed ? zones.primaryButtonPressed : (isEnabled && hovered ? zones.primaryButtonHover : zones.primaryButton)
                ink = zones.primaryButtonText
            } else {
                plate = !isEnabled ? .clear : (pressed ? zones.pressed : (hovered ? zones.hover : .clear))
                if !isEnabled {
                    ink = zones.faintText
                } else if isToggledActive {
                    ink = zones.accentText
                } else {
                    ink = hovered || imagePosition == .noImage ? zones.text : zones.secondaryText
                }
            }
            layer?.backgroundColor = plate.cgColor
            alphaValue = isPrimaryAction && !isEnabled ? 0.45 : 1
            contentTintColor = ink
            if !title.isEmpty {
                attributedTitle = NSAttributedString(string: title, attributes: [.font: Self.titleFont, .foregroundColor: ink])
            }
        }
    }
}

/// The tool's symbol and name at the left of the toolbar. Keeps the symbol
/// and shortens the name when the toolbar has little room.
private final class ToolIdentityView: NSView {
    var zones = Zones() { didSet { updateColors() } }
    private let iconView = NSImageView()
    private let titleLabel = NSTextField(labelWithString: "")

    static let symbolWidth: CGFloat = 18
    private static let gap: CGFloat = 7
    /// The width that shows the whole name (a very long one is cut).
    let fullWidth: CGFloat

    init(title: String, badge: ToolBadge) {
        titleLabel.stringValue = title
        titleLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        titleLabel.lineBreakMode = .byTruncatingTail
        titleLabel.sizeToFit()
        fullWidth = Self.symbolWidth + Self.gap + min(titleLabel.frame.width.rounded(.up), 150)
        super.init(frame: NSRect(x: 0, y: 0, width: fullWidth, height: ToolbarButton.height))

        let config = NSImage.SymbolConfiguration(pointSize: 13, weight: .medium)
        iconView.image = NSImage(systemSymbolName: badge.symbol, accessibilityDescription: nil)?.withSymbolConfiguration(config)
        iconView.imageAlignment = .alignCenter
        addSubview(iconView)
        addSubview(titleLabel)
        toolTip = title
        updateColors()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func layout() {
        super.layout()
        iconView.frame = NSRect(x: 0, y: 0, width: Self.symbolWidth, height: bounds.height)
        let x = Self.symbolWidth + Self.gap
        let height = titleLabel.frame.height
        titleLabel.frame = NSRect(x: x, y: ((bounds.height - height) / 2).rounded(), width: max(0, bounds.width - x), height: height)
        titleLabel.isHidden = bounds.width < x + 20
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateColors()
    }

    private func updateColors() {
        iconView.contentTintColor = zones.secondaryText
        titleLabel.textColor = zones.text
    }
}

/// `NSSwitch` always takes the system accent; SwiftUI's switch takes a tint,
/// so this is one, for the palettes with an accent of their own.
private final class TintedSwitch: NSControl {
    private struct Content: View {
        let label: String
        let tint: Color
        @Binding var isOn: Bool

        var body: some View {
            Toggle(label, isOn: $isOn).labelsHidden().toggleStyle(.switch).controlSize(.small).tint(tint)
        }
    }

    var isOn = false { didSet { if isOn != oldValue { draw() } } }
    var zones = Zones() { didSet { draw() } }
    private let label: String
    private var host: NSHostingView<Content>?

    init(label: String) {
        self.label = label
        super.init(frame: .zero)
        draw()
        frame.size = host?.fittingSize ?? NSSize(width: 32, height: 18)
        host?.frame = bounds
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    private func draw() {
        let content = Content(label: label, tint: Color(nsColor: zones.accent), isOn: Binding(get: { [weak self] in self?.isOn ?? false }, set: { [weak self] value in
            guard let self, value != self.isOn else { return }
            self.isOn = value
            self.sendAction(self.action, to: self.target)
        }))
        if let host {
            host.rootView = content
        } else {
            let made = NSHostingView(rootView: content)
            addSubview(made)
            host = made
        }
    }
}

/// A pop-up of the toolbar: the chosen value without a border, on a plate while the pointer is on it.
private final class QuietPopUpButton: NSPopUpButton {
    var zones = Zones() { didSet { updateColors() } }
    private var hovered = false { didSet { updateColors() } }
    private var tracking: NSTrackingArea?

    init() {
        super.init(frame: .zero, pullsDown: false)
        isBordered = false
        wantsLayer = true
        layer?.cornerRadius = Zones.controlRadius
        layer?.cornerCurve = .continuous
    }

    required init?(coder: NSCoder) { fatalError("not used") }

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
        updateColors()
    }

    private func updateColors() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            layer?.backgroundColor = (hovered ? zones.hover : .clear).cgColor
        }
        contentTintColor = zones.secondaryText
    }
}

/// The native toolbar above a view, part of the panel's frame: the pin, the
/// tool's name, its parameters, and at the right the view's commands, the
/// primary one last. Commands without room go into the menu of "…"; the
/// primary command always keeps its place.
final class ToolbarView: NSView {
    var onPin: (Bool) -> Void = { _ in }
    private(set) var pinned = false
    var onCommand: (String) -> Void = { _ in }
    var onParam: (String, JSONValue) -> Void = { _, _ in }
    var zones = Zones() { didSet { applyZones() } }

    private typealias Item = (command: ToolbarCommand, button: ToolbarButton)
    private typealias ParamItem = (field: ParamField, views: [NSView], control: NSControl)

    private let strings: Strings
    private let line = ZoneFill(Zones().line)
    private let pinButton = ToolbarButton()
    private let identityView: ToolIdentityView?
    private let moreButton = ToolbarButton()
    /// The commands but the primary one.
    private var groups: [[Item]] = []
    private var primary: [Item] = []
    private var overflow: [ToolbarCommand] = []
    private var paramNames: [String] = []
    private var paramViews: [ParamItem] = []
    private var values: [String: JSONValue] = [:]

    private static let margin: CGFloat = 10
    /// Between the buttons of a group, and between groups.
    private static let spacing: CGFloat = 2
    private static let groupGap: CGFloat = 7
    private static let symbolConfig = NSImage.SymbolConfiguration(pointSize: 13, weight: .medium)
    private static let controlFont = NSFont.systemFont(ofSize: 12.5, weight: .medium)

    init(strings: Strings, toolTitle: String? = nil, badge: ToolBadge? = nil) {
        self.strings = strings
        if let toolTitle, let badge {
            self.identityView = ToolIdentityView(title: toolTitle, badge: badge)
        } else {
            self.identityView = nil
        }
        super.init(frame: NSRect(x: 0, y: 0, width: PanelGeometry.width, height: PanelGeometry.toolbarHeight))
        wantsLayer = true

        line.frame = NSRect(x: 0, y: 0, width: bounds.width, height: 1)
        line.autoresizingMask = [.width, .maxYMargin]
        addSubview(line)

        configureIconButton(pinButton, symbol: "pin", label: strings.pin)
        pinButton.toolTip = strings.pin
        pinButton.target = self
        pinButton.action = #selector(pinClicked)
        addSubview(pinButton)

        if let identityView { addSubview(identityView) }

        configureIconButton(moreButton, symbol: "ellipsis", label: strings.more)
        moreButton.toolTip = strings.more
        moreButton.target = self
        moreButton.action = #selector(moreClicked)
        moreButton.isHidden = true
        addSubview(moreButton)
        applyZones()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    private func applyZones() {
        line.color = zones.line
        identityView?.zones = zones
        for button in [pinButton, moreButton] + (groups.flatMap { $0 } + primary).map(\.button) { button.zones = zones }
        for item in paramViews { paint(item) }
    }

    private func paint(_ item: ParamItem) {
        for case let label as NSTextField in item.views where label !== item.control { label.textColor = zones.secondaryText }
        (item.control as? TintedSwitch)?.zones = zones
        (item.control as? QuietPopUpButton)?.zones = zones
        (item.control as? SegmentBar)?.zones = zones
    }

    // The empty parts drag the panel, like a title bar.
    override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }

    private func configureIconButton(_ button: ToolbarButton, symbol: String, label: String) {
        button.title = ""
        button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)?.withSymbolConfiguration(Self.symbolConfig)
        button.imagePosition = .imageOnly
        button.setAccessibilityLabel(label)
        button.frame.size = button.intrinsicContentSize
        button.updateAppearance()
    }

    func update(_ spec: ToolbarSpec, fields: [String: ParamField]) {
        for item in groups.flatMap({ $0 }) + primary { item.button.removeFromSuperview() }
        let shown = spec.commands.filter(\.toolbar)
        let made = { [self] (command: ToolbarCommand) -> Item in
            let button = makeButton(command)
            addSubview(button)
            return (command, button)
        }
        groups = ToolbarLayout.groups(shown.filter { !$0.primary }).map { $0.map(made) }
        primary = shown.filter(\.primary).map(made)
        if spec.params != paramNames {
            paramNames = spec.params
            for item in paramViews { item.views.forEach { $0.removeFromSuperview() } }
            paramViews = spec.params.compactMap { name in fields[name].map { makeParamControl($0) } }
            for item in paramViews {
                item.views.forEach(addSubview)
                paint(item)
            }
            showValues()
        }
        needsLayout = true
    }

    func setValues(_ values: [String: JSONValue]) {
        guard values != self.values else { return }
        self.values = values
        showValues()
    }

    private func makeButton(_ command: ToolbarCommand) -> ToolbarButton {
        let button = ToolbarButton()
        button.zones = zones
        // The primary command is a filled button with its short label alone.
        let image = command.primary ? nil : CommandIcons.image(for: command.icon, label: command.label)?.withSymbolConfiguration(Self.symbolConfig)
        button.image = image
        if image == nil {
            button.title = command.label
            button.imagePosition = .noImage
        } else {
            button.title = ""
            button.imagePosition = .imageOnly
        }
        button.isPrimaryAction = command.primary
        button.isEnabled = command.enabled
        button.toolTip = command.shortcut.map { "\(command.label)  \($0.display)" } ?? command.label
        button.setAccessibilityLabel(command.label)
        button.identifier = NSUserInterfaceItemIdentifier(command.id)
        button.target = self
        button.action = #selector(commandClicked(_:))
        button.frame.size = button.intrinsicContentSize
        button.updateAppearance()
        return button
    }

    private func makeParamControl(_ field: ParamField) -> ParamItem {
        let control: NSControl
        var views: [NSView] = []
        switch field.kind {
        case .choice(let options) where Self.fitsSegments(options):
            // A choice of two short words shows both, and takes one click.
            let segments = SegmentBar(labels: options.map(\.label), size: .small)
            segments.action = #selector(segmentChanged(_:))
            segments.toolTip = field.label
            segments.setAccessibilityLabel(field.label)
            control = segments
        case .choice(let options):
            let popup = QuietPopUpButton()
            popup.font = Self.controlFont
            (popup.cell as? NSPopUpButtonCell)?.arrowPosition = .arrowAtBottom
            popup.lineBreakMode = .byTruncatingTail
            for option in options {
                popup.addItem(withTitle: option.label)
                popup.lastItem?.representedObject = option.value
            }
            popup.toolTip = field.label
            popup.setAccessibilityLabel(field.label)
            popup.action = #selector(choiceChanged(_:))
            control = popup
        case .toggle:
            let label = NSTextField(labelWithString: field.label)
            label.font = .systemFont(ofSize: 12)
            label.lineBreakMode = .byTruncatingTail
            label.toolTip = field.label
            label.sizeToFit()
            views.append(label)
            let toggle = TintedSwitch(label: field.label)
            toggle.toolTip = field.label
            toggle.action = #selector(toggleChanged(_:))
            control = toggle
        case .number, .text:
            let input = NSTextField(string: "")
            input.placeholderString = field.label
            input.toolTip = field.label
            input.font = .systemFont(ofSize: 12)
            input.frame.size = NSSize(width: field.kind == .text ? 110 : 64, height: 24)
            input.action = #selector(textChanged(_:))
            control = input
        }
        control.target = self
        control.identifier = NSUserInterfaceItemIdentifier(field.name)
        views.append(control)
        return (field, views, control)
    }

    /// Whether a choice is short enough for a segmented control: two options of a word each.
    static func fitsSegments(_ options: [ParamField.Option]) -> Bool {
        guard options.count == 2 else { return false }
        let width = options.reduce(0) { $0 + ($1.label as NSString).size(withAttributes: [.font: controlFont]).width }
        return width <= 100
    }

    private func showValues() {
        for item in paramViews {
            let value = values[item.field.name]
            switch item.control {
            case let popup as NSPopUpButton:
                if let index = popup.itemArray.firstIndex(where: { $0.representedObject as? String == value?.stringValue }) { popup.selectItem(at: index) }
            case let segments as SegmentBar:
                if case .choice(let options) = item.field.kind {
                    segments.selectedSegment = options.firstIndex { $0.value == value?.stringValue } ?? -1
                }
            case let toggle as TintedSwitch:
                toggle.isOn = value?.boolValue == true
            case let input as NSTextField:
                if input.currentEditor() == nil {
                    input.stringValue = value?.numberValue.map(displayNumber) ?? value?.stringValue ?? ""
                }
            default:
                break
            }
        }
        needsLayout = true
    }

    /// The width a view of a parameter asks for, and the least it can do with:
    /// a pop-up and the label of a switch can cut their text, other controls keep their size.
    private func widths(of view: NSView) -> (wanted: CGFloat, least: CGFloat) {
        if let popup = view as? QuietPopUpButton {
            let title = (popup.titleOfSelectedItem ?? "") as NSString
            let wanted = (title.size(withAttributes: [.font: popup.font ?? Self.controlFont]).width + 30).rounded(.up)
            return (wanted, min(wanted, 56))
        }
        if let label = view as? NSTextField, !label.isEditable {
            let wanted = label.intrinsicContentSize.width.rounded(.up)
            return (wanted, min(wanted, 32))
        }
        return (view.frame.width, view.frame.width)
    }

    override func layout() {
        super.layout()

        func place(_ view: NSView, x: CGFloat) {
            view.setFrameOrigin(NSPoint(x: x, y: ((bounds.height + 1 - view.frame.height) / 2).rounded()))
        }
        func width(_ items: [Item]) -> CGFloat {
            items.reduce(0) { $0 + $1.button.frame.width } + Self.spacing * CGFloat(max(items.count - 1, 0))
        }

        // The right end first: the primary command, whatever else there is.
        var right = bounds.width - Self.margin
        for item in primary.reversed() {
            right -= item.button.frame.width
            place(item.button, x: right)
            right -= Self.groupGap
        }

        var left = Self.margin
        place(pinButton, x: left)
        left += pinButton.frame.width + 6

        // Room for "…" is kept whenever there are commands that may go into it.
        let moreWidth = groups.isEmpty ? 0 : moreButton.frame.width + Self.groupGap
        let paramsRoom = right - left - moreWidth - (identityView == nil ? 0 : ToolIdentityView.symbolWidth + 8)
        // Parameters that do not fit even at their least width are left out,
        // from the last; a wider panel and the Tools page have them.
        func gaps(_ items: ArraySlice<ParamItem>) -> CGFloat { items.reduce(0) { $0 + 4 * CGFloat($1.views.count - 1) + Self.groupGap } }
        var shown = paramViews[...]
        while !shown.isEmpty, gaps(shown) + shown.flatMap(\.views).reduce(0, { $0 + widths(of: $1).least }) > paramsRoom { shown.removeLast() }
        for (index, item) in paramViews.enumerated() { item.views.forEach { $0.isHidden = index >= shown.count } }
        let views = shown.flatMap(\.views)
        let sizes = views.map(widths(of:))
        let fitted = ToolbarLayout.shrunk(sizes.map(\.wanted), minimums: sizes.map(\.least), available: paramsRoom - gaps(shown))
        for (view, width) in zip(views, fitted) {
            view.setFrameSize(NSSize(width: width, height: view is QuietPopUpButton ? ToolbarButton.height : view.frame.height))
        }
        let paramsWidth = fitted.reduce(0, +) + gaps(shown)
        if let identityView {
            // The name gives way before a parameter or the menu button does.
            let room = right - left - 8 - paramsWidth - moreWidth
            identityView.setFrameSize(NSSize(width: max(ToolIdentityView.symbolWidth, min(identityView.fullWidth, room)), height: ToolbarButton.height))
            place(identityView, x: left)
            left += identityView.frame.width + 8
        }
        for item in shown {
            for view in item.views {
                place(view, x: left)
                left += view.frame.width + 4
            }
            left += Self.groupGap - 4
        }

        let visible = ToolbarLayout.visibleGroups(
            widths: groups.map(width), gap: Self.groupGap, available: right - left, overflowWidth: moreButton.frame.width)
        overflow = groups.dropFirst(visible).flatMap { $0.map(\.command) }
        moreButton.isHidden = overflow.isEmpty
        if !overflow.isEmpty {
            right -= moreButton.frame.width
            place(moreButton, x: right)
            right -= Self.groupGap
        }
        for (index, group) in groups.enumerated().reversed() {
            for item in group { item.button.isHidden = index >= visible }
            guard index < visible else { continue }
            for item in group.reversed() {
                right -= item.button.frame.width
                place(item.button, x: right)
                right -= Self.spacing
            }
            right -= Self.groupGap - Self.spacing
        }
    }

    // MARK: - Actions

    @objc private func pinClicked() {
        setPinned(!pinned)
    }

    /// Pins or unpins as the pin button does, and shows it on the button.
    func setPinned(_ value: Bool) {
        guard value != pinned else { return }
        pinned = value
        pinButton.image = NSImage(systemSymbolName: pinned ? "pin.fill" : "pin", accessibilityDescription: pinned ? strings.unpin : strings.pin)?.withSymbolConfiguration(Self.symbolConfig)
        pinButton.isToggledActive = pinned
        pinButton.toolTip = pinned ? strings.unpin : strings.pin
        pinButton.setAccessibilityLabel(pinButton.toolTip)
        onPin(pinned)
    }

    @objc private func commandClicked(_ sender: NSButton) {
        guard let id = sender.identifier?.rawValue else { return }
        onCommand(id)
    }

    @objc private func moreClicked() {
        let menu = NSMenu()
        for command in overflow {
            let title = command.shortcut.map { "\(command.label)  \($0.display)" } ?? command.label
            let item = NSMenuItem(title: title, action: command.enabled ? #selector(menuCommand(_:)) : nil, keyEquivalent: "")
            item.target = self
            item.image = CommandIcons.image(for: command.icon, label: command.label)
            item.representedObject = command.id
            item.isEnabled = command.enabled
            menu.addItem(item)
        }
        menu.autoenablesItems = false
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: moreButton.bounds.height + 4), in: moreButton)
    }

    @objc private func menuCommand(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        onCommand(id)
    }

    private func changed(_ name: String, _ value: JSONValue) {
        guard values[name] != value else { return }
        values[name] = value
        onParam(name, value)
    }

    @objc private func choiceChanged(_ sender: NSPopUpButton) {
        guard let name = sender.identifier?.rawValue, let value = sender.selectedItem?.representedObject as? String else { return }
        needsLayout = true
        changed(name, .string(value))
    }

    @objc private func segmentChanged(_ sender: SegmentBar) {
        guard let name = sender.identifier?.rawValue,
              case .choice(let options)? = paramViews.first(where: { $0.field.name == name })?.field.kind,
              options.indices.contains(sender.selectedSegment) else { return }
        changed(name, .string(options[sender.selectedSegment].value))
    }

    @objc private func toggleChanged(_ sender: NSControl) {
        guard let name = sender.identifier?.rawValue, let toggle = sender as? TintedSwitch else { return }
        changed(name, .bool(toggle.isOn))
    }

    @objc private func textChanged(_ sender: NSTextField) {
        guard let name = sender.identifier?.rawValue, let field = paramViews.first(where: { $0.field.name == name })?.field,
              let value = field.value(fromTyped: sender.stringValue) else { return }
        changed(name, value)
    }
}
