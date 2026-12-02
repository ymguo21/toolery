import AppContracts
import AppKit
import TooleryCore

/// Modern macOS borderless hoverable toolbar button (or accent CTA for primary
/// commands). Accepts first mouse even when the floating panel is not key.
final class ToolbarButton: NSButton {
    var isPrimaryAction = false { didSet { updateAppearance() } }
    var isToggledActive = false { didSet { updateAppearance() } }
    private var hovered = false { didSet { updateAppearance() } }
    private var tracking: NSTrackingArea?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        isBordered = false
        wantsLayer = true
        layer?.cornerRadius = 6.5
        layer?.masksToBounds = true
        font = .systemFont(ofSize: 12.5, weight: .medium)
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

    override func mouseEntered(with event: NSEvent) {
        hovered = true
    }

    override func mouseExited(with event: NSEvent) {
        hovered = false
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateAppearance()
    }

    override var intrinsicContentSize: NSSize {
        var size = super.intrinsicContentSize
        if imagePosition == .imageOnly {
            size.width = max(size.width + 12, 28)
        } else {
            size.width += isPrimaryAction ? 14 : 16
        }
        size.height = isPrimaryAction ? 24 : 26
        return size
    }

    func updateAppearance() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            if isPrimaryAction {
                let bg = isEnabled
                    ? (hovered ? NSColor.controlAccentColor.blended(withFraction: 0.08, of: .white) ?? .controlAccentColor : .controlAccentColor)
                    : NSColor.controlAccentColor.withAlphaComponent(0.35)
                layer?.backgroundColor = bg.cgColor
                contentTintColor = .white
                attributedTitle = NSAttributedString(
                    string: title,
                    attributes: [
                        .font: NSFont.systemFont(ofSize: 12.5, weight: .medium),
                        .foregroundColor: NSColor.white.withAlphaComponent(isEnabled ? 1 : 0.72),
                    ]
                )
            } else if isToggledActive {
                layer?.backgroundColor = NSColor.controlAccentColor.withAlphaComponent(0.15).cgColor
                contentTintColor = .controlAccentColor
            } else {
                let hoverAlpha: CGFloat = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? 0.11 : 0.065
                layer?.backgroundColor = (hovered && isEnabled) ? NSColor.labelColor.withAlphaComponent(hoverAlpha).cgColor : NSColor.clear.cgColor
                let fg: NSColor = isEnabled ? (hovered ? .labelColor : .secondaryLabelColor) : .tertiaryLabelColor
                contentTintColor = fg
                if !title.isEmpty {
                    attributedTitle = NSAttributedString(
                        string: title,
                        attributes: [
                            .font: NSFont.systemFont(ofSize: 12, weight: .medium),
                            .foregroundColor: isEnabled ? NSColor.labelColor : NSColor.tertiaryLabelColor,
                        ]
                    )
                }
            }
        }
    }
}

/// Compact rounded tool identity badge (icon squircle + semibold tool name) on the left of the toolbar.
private final class ToolIdentityView: NSView {
    private let badgeView = NSView()
    private let iconView = NSImageView()
    private let titleLabel = NSTextField(labelWithString: "")
    private let badgeColor: NSColor

    init(title: String, badge: ToolBadge) {
        self.badgeColor = badge.nsColor
        super.init(frame: .zero)
        badgeView.wantsLayer = true
        badgeView.layer?.cornerRadius = 5.5

        let config = NSImage.SymbolConfiguration(pointSize: 11, weight: .semibold)
        iconView.image = NSImage(systemSymbolName: badge.symbol, accessibilityDescription: title)?.withSymbolConfiguration(config)
        iconView.contentTintColor = badge.nsColor
        iconView.frame = NSRect(x: 3, y: 3, width: 14, height: 14)
        badgeView.frame = NSRect(x: 0, y: 3, width: 20, height: 20)
        badgeView.addSubview(iconView)

        titleLabel.stringValue = title
        titleLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        titleLabel.textColor = .labelColor
        titleLabel.lineBreakMode = .byTruncatingTail
        titleLabel.sizeToFit()
        titleLabel.frame.origin = NSPoint(x: 27, y: ((26 - titleLabel.frame.height) / 2).rounded())

        addSubview(badgeView)
        addSubview(titleLabel)
        frame = NSRect(x: 0, y: 0, width: 27 + min(titleLabel.frame.width, 130), height: 26)
        updateColors()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override var mouseDownCanMoveWindow: Bool { true }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateColors()
    }

    private func updateColors() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            badgeView.layer?.backgroundColor = badgeColor.withAlphaComponent(0.16).cgColor
        }
    }
}

/// The native toolbar above a view: pin button, tool identity badge, tool
/// parameters, and right-aligned command groups with overflow menu + bottom hairline.
final class ToolbarView: NSView {
    var onPin: (Bool) -> Void = { _ in }
    private(set) var pinned = false
    var onCommand: (String) -> Void = { _ in }
    var onParam: (String, JSONValue) -> Void = { _, _ in }

    private let strings: Strings
    private let pinButton = ToolbarButton()
    private let identityView: ToolIdentityView?
    private let paramSeparator = NSView()
    private let moreButton = ToolbarButton()
    private let bottomHairline = NSView()
    private var groups: [[(command: ToolbarCommand, button: ToolbarButton)]] = []
    private var overflow: [ToolbarCommand] = []
    private var paramNames: [String] = []
    private var paramViews: [(field: ParamField, views: [NSView], control: NSControl)] = []
    private var values: [String: JSONValue] = [:]

    private static let margin: CGFloat = 10
    private static let spacing: CGFloat = 4
    private static let groupGap: CGFloat = 10
    private static let symbolConfig = NSImage.SymbolConfiguration(pointSize: 13, weight: .medium)

    init(strings: Strings, toolTitle: String? = nil, badge: ToolBadge? = nil) {
        self.strings = strings
        if let toolTitle, let badge {
            self.identityView = ToolIdentityView(title: toolTitle, badge: badge)
        } else {
            self.identityView = nil
        }
        super.init(frame: NSRect(x: 0, y: 0, width: PanelGeometry.width, height: PanelGeometry.toolbarHeight))
        wantsLayer = true

        configureIconButton(pinButton, symbol: "pin", label: strings.pin)
        pinButton.toolTip = strings.pin
        pinButton.target = self
        pinButton.action = #selector(pinClicked)
        addSubview(pinButton)

        if let identityView { addSubview(identityView) }

        paramSeparator.wantsLayer = true
        paramSeparator.isHidden = true
        addSubview(paramSeparator)

        configureIconButton(moreButton, symbol: "ellipsis.circle", label: strings.more)
        moreButton.toolTip = strings.more
        moreButton.target = self
        moreButton.action = #selector(moreClicked)
        moreButton.isHidden = true
        addSubview(moreButton)

        bottomHairline.wantsLayer = true
        addSubview(bottomHairline)
        updateHairlines()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    // The empty parts drag the panel, like a title bar.
    override var mouseDownCanMoveWindow: Bool { true }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateHairlines()
    }

    private func updateHairlines() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            bottomHairline.layer?.backgroundColor = NSColor.separatorColor.cgColor
            paramSeparator.layer?.backgroundColor = NSColor.separatorColor.cgColor
        }
    }

    private func configureIconButton(_ button: ToolbarButton, symbol: String, label: String) {
        button.title = ""
        button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)?.withSymbolConfiguration(Self.symbolConfig)
        button.imagePosition = .imageOnly
        button.setAccessibilityLabel(label)
        button.frame.size = button.intrinsicContentSize
        button.updateAppearance()
    }

    func update(_ spec: ToolbarSpec, fields: [String: ParamField]) {
        for group in groups { for item in group { item.button.removeFromSuperview() } }
        groups = ToolbarLayout.groups(spec.commands.filter(\.toolbar)).map { group in
            group.map { command in
                let button = makeButton(command)
                addSubview(button)
                return (command, button)
            }
        }
        if spec.params != paramNames {
            paramNames = spec.params
            for item in paramViews { item.views.forEach { $0.removeFromSuperview() } }
            paramViews = spec.params.compactMap { name in fields[name].map { makeParamControl($0) } }
            for item in paramViews { item.views.forEach(addSubview) }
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
        // The primary command is a compact accent button with its short label alone, as in a macOS toolbar.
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

    private func makeParamControl(_ field: ParamField) -> (field: ParamField, views: [NSView], control: NSControl) {
        let control: NSControl
        var views: [NSView] = []
        switch field.kind {
        case .choice(let options):
            let popup = NSPopUpButton(frame: .zero, pullsDown: false)
            popup.isBordered = false
            popup.wantsLayer = true
            popup.layer?.cornerRadius = 6
            popup.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(0.055).cgColor
            popup.font = .systemFont(ofSize: 12, weight: .medium)
            for option in options {
                popup.addItem(withTitle: option.label)
                popup.lastItem?.representedObject = option.value
            }
            popup.controlSize = .small
            popup.toolTip = field.label
            popup.action = #selector(choiceChanged(_:))
            control = popup
        case .toggle:
            let label = NSTextField(labelWithString: field.label)
            label.font = .systemFont(ofSize: 12)
            label.textColor = .secondaryLabelColor
            label.sizeToFit()
            views.append(label)
            let toggle = NSSwitch()
            toggle.controlSize = .small
            toggle.toolTip = field.label
            toggle.action = #selector(toggleChanged(_:))
            control = toggle
        case .number, .text:
            let input = NSTextField(string: "")
            input.placeholderString = field.label
            input.toolTip = field.label
            input.font = .systemFont(ofSize: 12)
            input.frame.size = NSSize(width: field.kind == .text ? 110 : 64, height: 22)
            input.action = #selector(textChanged(_:))
            control = input
        }
        control.target = self
        control.identifier = NSUserInterfaceItemIdentifier(field.name)
        if control is NSSwitch { control.sizeToFit() }
        views.append(control)
        return (field, views, control)
    }

    private func showValues() {
        for item in paramViews {
            let value = values[item.field.name]
            switch item.control {
            case let popup as NSPopUpButton:
                if let index = popup.itemArray.firstIndex(where: { $0.representedObject as? String == value?.stringValue }) { popup.selectItem(at: index) }
                fitToSelection(popup)
            case let toggle as NSSwitch:
                toggle.state = value?.boolValue == true ? .on : .off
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

    private func fitToSelection(_ popup: NSPopUpButton) {
        let title = (popup.titleOfSelectedItem ?? "") as NSString
        let width = title.size(withAttributes: [.font: popup.font ?? NSFont.systemFont(ofSize: 12, weight: .medium)]).width
        popup.setFrameSize(NSSize(width: (width + 28).rounded(.up), height: 24))
        needsLayout = true
    }

    override func layout() {
        super.layout()
        bottomHairline.frame = NSRect(x: 0, y: 0, width: bounds.width, height: 0.5)

        func place(_ view: NSView, x: CGFloat) {
            view.setFrameOrigin(NSPoint(x: x, y: ((bounds.height - view.frame.height) / 2).rounded()))
        }

        var left = Self.margin
        place(pinButton, x: left)
        left += pinButton.frame.width + 6

        if let identityView {
            place(identityView, x: left)
            left += identityView.frame.width + 6
        }

        if !paramViews.isEmpty {
            paramSeparator.isHidden = false
            paramSeparator.frame = NSRect(x: left, y: ((bounds.height - 16) / 2).rounded(), width: 0.5, height: 16)
            left += 8
            for item in paramViews {
                for view in item.views {
                    place(view, x: left)
                    left += view.frame.width + Self.spacing
                }
                left += Self.groupGap - Self.spacing
            }
        } else {
            paramSeparator.isHidden = true
        }

        let widths = groups.map { group in
            group.reduce(0) { $0 + $1.button.frame.width } + Self.spacing * CGFloat(max(group.count - 1, 0))
        }
        let available = bounds.width - Self.margin - left
        let visible = ToolbarLayout.visibleGroups(widths: widths, gap: Self.groupGap, available: available, overflowWidth: moreButton.frame.width)
        overflow = groups.dropFirst(visible).flatMap { $0.map(\.command) }
        moreButton.isHidden = overflow.isEmpty

        var right = bounds.width - Self.margin
        if !overflow.isEmpty {
            right -= moreButton.frame.width
            place(moreButton, x: right)
            right -= Self.groupGap
        }
        for (index, group) in groups.enumerated().reversed() {
            let shown = index < visible
            for item in group { item.button.isHidden = !shown }
            guard shown else { continue }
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
        fitToSelection(sender)
        changed(name, .string(value))
    }

    @objc private func toggleChanged(_ sender: NSSwitch) {
        guard let name = sender.identifier?.rawValue else { return }
        changed(name, .bool(sender.state == .on))
    }

    @objc private func textChanged(_ sender: NSTextField) {
        guard let name = sender.identifier?.rawValue, let field = paramViews.first(where: { $0.field.name == name })?.field,
              let value = field.value(fromTyped: sender.stringValue) else { return }
        changed(name, value)
    }
}
