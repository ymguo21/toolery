import AppContracts
import AppKit
import TooleryCore

/// Liquid Glass capsule toolbar button (accent CTA for primary commands,
/// frosted capsule for standalone actions, or quiet inner button inside a
/// grouped glass pill). Accepts first mouse even when the panel is not key.
final class ToolbarButton: NSButton {
    var isPrimaryAction = false { didSet { updateAppearance() } }
    var isToggledActive = false { didSet { updateAppearance() } }
    /// Draws its own frosted pill backdrop (pin, standalone command, overflow).
    var isPillFramed = false { didSet { updateAppearance() } }
    private var hovered = false { didSet { updateAppearance() } }
    private var pressed = false { didSet { updateAppearance() } }
    private var tracking: NSTrackingArea?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        isBordered = false
        wantsLayer = true
        layer?.masksToBounds = true
        font = .systemFont(ofSize: 12, weight: .medium)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override var isEnabled: Bool {
        didSet { updateAppearance() }
    }

    override func layout() {
        super.layout()
        layer?.cornerRadius = bounds.height / 2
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
        var size = super.intrinsicContentSize
        if imagePosition == .imageOnly {
            let height: CGFloat = isPillFramed ? 28 : 24
            size.width = max(size.width + (isPillFramed ? 12 : 10), height)
            size.height = height
        } else {
            size.width += isPrimaryAction ? 20 : 18
            size.height = 28
        }
        return size
    }

    func updateAppearance() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            let dark = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            if isPrimaryAction {
                var bg: NSColor
                if !isEnabled {
                    bg = NSColor.controlAccentColor.withAlphaComponent(0.35)
                } else if pressed {
                    bg = NSColor.controlAccentColor.blended(withFraction: 0.14, of: .black) ?? .controlAccentColor
                } else if hovered {
                    bg = NSColor.controlAccentColor.blended(withFraction: 0.10, of: .white) ?? .controlAccentColor
                } else {
                    bg = .controlAccentColor
                }
                layer?.backgroundColor = bg.cgColor
                layer?.borderWidth = isEnabled ? 0.5 : 0
                layer?.borderColor = NSColor.white.withAlphaComponent(0.28).cgColor
                contentTintColor = .white
                attributedTitle = NSAttributedString(
                    string: title,
                    attributes: [
                        .font: NSFont.systemFont(ofSize: 12, weight: .medium),
                        .foregroundColor: NSColor.white.withAlphaComponent(isEnabled ? 1 : 0.72),
                    ]
                )
            } else if isToggledActive {
                layer?.backgroundColor = NSColor.controlAccentColor.withAlphaComponent(dark ? 0.24 : 0.14).cgColor
                layer?.borderWidth = 0.5
                layer?.borderColor = NSColor.controlAccentColor.withAlphaComponent(dark ? 0.38 : 0.26).cgColor
                contentTintColor = .controlAccentColor
            } else {
                let baseBg: NSColor
                if isPillFramed {
                    let idleAlpha: CGFloat = dark ? 0.095 : 0.62
                    let hoverAlpha: CGFloat = dark ? 0.16 : 0.88
                    let pressAlpha: CGFloat = dark ? 0.22 : 0.96
                    let baseColor: NSColor = dark ? .white : .white
                    let alpha = !isEnabled ? idleAlpha * 0.6 : (pressed ? pressAlpha : (hovered ? hoverAlpha : idleAlpha))
                    baseBg = baseColor.withAlphaComponent(alpha)
                    layer?.borderWidth = 0.5
                    layer?.borderColor = (dark ? NSColor.white.withAlphaComponent(0.14) : NSColor.black.withAlphaComponent(0.10)).cgColor
                } else {
                    let hoverAlpha: CGFloat = dark ? 0.13 : 0.08
                    let pressAlpha: CGFloat = dark ? 0.20 : 0.14
                    baseBg = (pressed && isEnabled)
                        ? NSColor.labelColor.withAlphaComponent(pressAlpha)
                        : ((hovered && isEnabled) ? NSColor.labelColor.withAlphaComponent(hoverAlpha) : .clear)
                    layer?.borderWidth = 0
                    layer?.borderColor = nil
                }
                layer?.backgroundColor = baseBg.cgColor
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

/// Frosted capsule pill that groups related secondary icon commands (e.g.
/// Accept all + Explain all) into one quiet Liquid Glass cluster.
private final class ToolbarPillGroup: NSView {
    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer?.masksToBounds = true
        layer?.borderWidth = 0.5
        updateColors()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func layout() {
        super.layout()
        layer?.cornerRadius = bounds.height / 2
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateColors()
    }

    private func updateColors() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            let dark = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            layer?.backgroundColor = (dark ? NSColor.white.withAlphaComponent(0.09) : NSColor.white.withAlphaComponent(0.62)).cgColor
            layer?.borderColor = (dark ? NSColor.white.withAlphaComponent(0.14) : NSColor.black.withAlphaComponent(0.10)).cgColor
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
        badgeView.layer?.cornerRadius = 7

        let config = NSImage.SymbolConfiguration(pointSize: 11.5, weight: .semibold)
        iconView.image = NSImage(systemSymbolName: badge.symbol, accessibilityDescription: title)?.withSymbolConfiguration(config)
        iconView.contentTintColor = badge.nsColor
        iconView.frame = NSRect(x: 4, y: 4, width: 14, height: 14)
        badgeView.frame = NSRect(x: 0, y: 3, width: 22, height: 22)
        badgeView.addSubview(iconView)

        titleLabel.stringValue = title
        titleLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        titleLabel.textColor = .labelColor
        titleLabel.lineBreakMode = .byTruncatingTail
        titleLabel.sizeToFit()
        titleLabel.frame.origin = NSPoint(x: 29, y: ((28 - titleLabel.frame.height) / 2).rounded())

        addSubview(badgeView)
        addSubview(titleLabel)
        frame = NSRect(x: 0, y: 0, width: 29 + min(titleLabel.frame.width, 134), height: 28)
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

/// The native Liquid Glass toolbar above a view: circular pin pill, tool
/// identity badge, tool parameters, and right-aligned command capsules with
/// overflow menu. No full-width hard divider so the toolbar flows over glass.
final class ToolbarView: NSView {
    var onPin: (Bool) -> Void = { _ in }
    private(set) var pinned = false
    var onCommand: (String) -> Void = { _ in }
    var onParam: (String, JSONValue) -> Void = { _, _ in }

    private let strings: Strings
    private let pinButton = ToolbarButton()
    private let identityView: ToolIdentityView?
    private let moreButton = ToolbarButton()
    private var groups: [(pill: ToolbarPillGroup?, items: [(command: ToolbarCommand, button: ToolbarButton)])] = []
    private var overflow: [ToolbarCommand] = []
    private var paramNames: [String] = []
    private var paramViews: [(field: ParamField, views: [NSView], control: NSControl)] = []
    private var values: [String: JSONValue] = [:]

    private static let margin: CGFloat = 12
    private static let spacing: CGFloat = 4
    private static let pillPadding: CGFloat = 2
    private static let groupGap: CGFloat = 7
    private static let symbolConfig = NSImage.SymbolConfiguration(pointSize: 12.5, weight: .medium)

    init(strings: Strings, toolTitle: String? = nil, badge: ToolBadge? = nil) {
        self.strings = strings
        if let toolTitle, let badge {
            self.identityView = ToolIdentityView(title: toolTitle, badge: badge)
        } else {
            self.identityView = nil
        }
        super.init(frame: NSRect(x: 0, y: 0, width: PanelGeometry.width, height: PanelGeometry.toolbarHeight))
        wantsLayer = true

        pinButton.isPillFramed = true
        configureIconButton(pinButton, symbol: "pin", label: strings.pin)
        pinButton.toolTip = strings.pin
        pinButton.target = self
        pinButton.action = #selector(pinClicked)
        addSubview(pinButton)

        if let identityView { addSubview(identityView) }

        moreButton.isPillFramed = true
        configureIconButton(moreButton, symbol: "ellipsis", label: strings.more)
        moreButton.toolTip = strings.more
        moreButton.target = self
        moreButton.action = #selector(moreClicked)
        moreButton.isHidden = true
        addSubview(moreButton)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    // The empty parts drag the panel, like a title bar.
    override var mouseDownCanMoveWindow: Bool { true }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateParamAppearance()
    }

    private func updateParamAppearance() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            let dark = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            let bg = (dark ? NSColor.white.withAlphaComponent(0.095) : NSColor.white.withAlphaComponent(0.62)).cgColor
            let border = (dark ? NSColor.white.withAlphaComponent(0.14) : NSColor.black.withAlphaComponent(0.10)).cgColor
            for item in paramViews {
                if let popup = item.control as? NSPopUpButton {
                    popup.layer?.backgroundColor = bg
                    popup.layer?.borderWidth = 0.5
                    popup.layer?.borderColor = border
                }
            }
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
        for group in groups {
            group.pill?.removeFromSuperview()
            for item in group.items { item.button.removeFromSuperview() }
        }
        groups = ToolbarLayout.groups(spec.commands.filter(\.toolbar)).map { commands in
            // Cluster 2+ non-primary icon commands into one shared glass pill.
            let clusterInPill = commands.count > 1 && commands.allSatisfy { !$0.primary && CommandIcons.image(for: $0.icon, label: $0.label) != nil }
            let pill: ToolbarPillGroup? = clusterInPill ? ToolbarPillGroup() : nil
            if let pill { addSubview(pill) }
            let items = commands.map { command -> (ToolbarCommand, ToolbarButton) in
                let button = makeButton(command, framed: !clusterInPill && !command.primary)
                if let pill {
                    pill.addSubview(button)
                } else {
                    addSubview(button)
                }
                return (command, button)
            }
            return (pill, items)
        }
        if spec.params != paramNames {
            paramNames = spec.params
            for item in paramViews { item.views.forEach { $0.removeFromSuperview() } }
            paramViews = spec.params.compactMap { name in fields[name].map { makeParamControl($0) } }
            for item in paramViews { item.views.forEach(addSubview) }
            updateParamAppearance()
            showValues()
        }
        needsLayout = true
    }

    func setValues(_ values: [String: JSONValue]) {
        guard values != self.values else { return }
        self.values = values
        showValues()
    }

    private func makeButton(_ command: ToolbarCommand, framed: Bool) -> ToolbarButton {
        let button = ToolbarButton()
        button.isPillFramed = framed
        // The primary command is a compact accent pill with its short label alone.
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
            popup.layer?.cornerRadius = 14
            popup.layer?.masksToBounds = true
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
            input.frame.size = NSSize(width: field.kind == .text ? 110 : 64, height: 24)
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
        popup.setFrameSize(NSSize(width: (width + 30).rounded(.up), height: 28))
        popup.layer?.cornerRadius = 14
        needsLayout = true
    }

    override func layout() {
        super.layout()

        func place(_ view: NSView, x: CGFloat) {
            view.setFrameOrigin(NSPoint(x: x, y: ((bounds.height - view.frame.height) / 2).rounded()))
        }

        var left = Self.margin
        place(pinButton, x: left)
        left += pinButton.frame.width + 7

        if let identityView {
            place(identityView, x: left)
            left += identityView.frame.width + 8
        }

        if !paramViews.isEmpty {
            for item in paramViews {
                for view in item.views {
                    place(view, x: left)
                    left += view.frame.width + Self.spacing
                }
                left += Self.groupGap - Self.spacing
            }
        }

        let widths: [CGFloat] = groups.map { group in
            let inner = group.items.reduce(0) { $0 + $1.button.frame.width }
            if group.pill != nil {
                return inner + 2 * Self.pillPadding + CGFloat(max(group.items.count - 1, 0))
            }
            return inner + Self.spacing * CGFloat(max(group.items.count - 1, 0))
        }
        let available = bounds.width - Self.margin - left
        let visible = ToolbarLayout.visibleGroups(widths: widths, gap: Self.groupGap, available: available, overflowWidth: moreButton.frame.width)
        overflow = groups.dropFirst(visible).flatMap { $0.items.map(\.command) }
        moreButton.isHidden = overflow.isEmpty

        var right = bounds.width - Self.margin
        if !overflow.isEmpty {
            right -= moreButton.frame.width
            place(moreButton, x: right)
            right -= Self.groupGap
        }
        for (index, group) in groups.enumerated().reversed() {
            let shown = index < visible
            group.pill?.isHidden = !shown
            for item in group.items { item.button.isHidden = !shown }
            guard shown else { continue }
            if let pill = group.pill {
                let pillWidth = widths[index]
                let pillHeight: CGFloat = 28
                right -= pillWidth
                pill.frame = NSRect(x: right, y: ((bounds.height - pillHeight) / 2).rounded(), width: pillWidth, height: pillHeight)
                var x = Self.pillPadding
                for item in group.items {
                    item.button.setFrameOrigin(NSPoint(x: x, y: ((pillHeight - item.button.frame.height) / 2).rounded()))
                    x += item.button.frame.width + 1
                }
                right -= Self.groupGap
            } else {
                for item in group.items.reversed() {
                    right -= item.button.frame.width
                    place(item.button, x: right)
                    right -= Self.spacing
                }
                right -= Self.groupGap - Self.spacing
            }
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
