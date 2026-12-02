import AppKit
import QuartzCore

/// The one panel of the app. Non-activating from creation (the style mask
/// only takes reliable effect then): it becomes the key window, so it gets
/// the keyboard, while the app the user was in stays the active app.
final class ShellPanel: NSPanel {
    /// Gets every key press first; returns true when it handled it.
    var keyHandler: ((NSEvent) -> Bool)?

    init() {
        super.init(
            contentRect: NSRect(x: 0, y: 0, width: PanelGeometry.width, height: 200),
            styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView],
            backing: .buffered, defer: false)
        level = .floating
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        titleVisibility = .hidden
        titlebarAppearsTransparent = true
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        hideWindowButtons()
    }

    /// The panel has no close, minimise or zoom buttons. AppKit makes them
    /// again whenever the style mask changes, so call this after each change.
    func hideWindowButtons() {
        for button in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
            standardWindowButton(button)?.isHidden = true
        }
    }

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    /// The app that was in front when Toolery became active for typing; it
    /// gets the front back when the panel closes.
    private(set) var appBeforeTyping: NSRunningApplication?

    /// The panel opens without activating Toolery, so the app the user was in
    /// stays in front. Typing needs Toolery active, though: an input method
    /// (Chinese pinyin, Japanese…) shows its candidate window only for the
    /// active app, so in an inactive one the pinyin stays as it was typed.
    /// So Toolery becomes active once a text field gets focus or the user
    /// clicks into the panel, and hands the front back when the panel closes.
    func activateForTyping() {
        guard !NSApp.isActive else { return }
        let front = NSWorkspace.shared.frontmostApplication
        if front?.processIdentifier != ProcessInfo.processInfo.processIdentifier { appBeforeTyping = front }
        NSApp.activate(ignoringOtherApps: true)
    }

    /// Gives the front back to the app the user was in, if typing made Toolery
    /// active and nothing else took the front since.
    func returnFrontAfterTyping() {
        defer { appBeforeTyping = nil }
        guard NSApp.isActive, let app = appBeforeTyping, !app.isTerminated else { return }
        app.activate(options: [])
    }

    override func makeFirstResponder(_ responder: NSResponder?) -> Bool {
        let made = super.makeFirstResponder(responder)
        if made, responder is NSTextView || responder is NSTextField { activateForTyping() }
        return made
    }

    // Shortcuts with Command reach the window here before the main menu sees them.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if keyHandler?(event) == true { return true }
        return super.performKeyEquivalent(with: event)
    }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown, keyHandler?(event) == true { return }
        // A click may go into a text field of the page (translate's source, formula's LaTeX).
        if event.type == .leftMouseDown { activateForTyping() }
        super.sendEvent(event)
    }

    // Escape is the key handler's; without this the panel would beep.
    override func cancelOperation(_ sender: Any?) {}
}

/// An empty view that holds keyboard focus when the panel appears. Without
/// it the web view becomes first responder through the key-view loop and
/// WebKit puts the caret into the page's first text field on its own.
final class FocusSink: NSView {
    override var acceptsFirstResponder: Bool { true }
}

/// Frosted fallback backdrop on macOS 13–15 with a subtle inner specular rim
/// in dark mode so the floating panel stays crisp over dark windows.
private final class FallbackBackdropView: NSVisualEffectView {
    private let rim = CALayer()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        material = .popover
        blendingMode = .behindWindow
        // A non-activating panel's window is rarely "active"; following that would always look inactive.
        state = .active
        wantsLayer = true
        rim.borderWidth = 0.5
        rim.cornerRadius = 12
        layer?.addSublayer(rim)
        updateRim()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        rim.frame = bounds
        CATransaction.commit()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateRim()
    }

    private func updateRim() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            let dark = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            rim.borderColor = (dark ? NSColor.white.withAlphaComponent(0.14) : NSColor.black.withAlphaComponent(0.08)).cgColor
        }
    }
}

/// Shows, sizes and hides the panel and swaps its content.
final class PanelController: NSObject, NSWindowDelegate {
    let panel = ShellPanel()
    /// Called when the panel stopped being the key window while shown (the user clicked elsewhere).
    var onResignKey: () -> Void = {}
    /// Called with the new size when the user finished resizing the panel by dragging.
    var onUserResize: (CGSize) -> Void = { _ in }

    private let backdrop: NSView
    private let container = NSView()
    private let sink = FocusSink(frame: NSRect(x: 0, y: 0, width: 1, height: 1))
    private var content: NSView?
    /// Gets keyboard focus whenever the content is set or the panel shown; nil means `sink`.
    private var focus: NSView?
    /// Hidden on purpose while a screenshot is taken or text is written back;
    /// showing it again keeps its place.
    private var suspended = false

    override init() {
        let initialFrame = NSRect(origin: .zero, size: panel.frame.size)
        container.frame = initialFrame
        container.autoresizingMask = [.width, .height]
        if #available(macOS 26.0, *) {
            let glass = NSGlassEffectView(frame: initialFrame)
            glass.style = .regular
            glass.cornerRadius = 22
            glass.contentView = container
            backdrop = glass
        } else {
            let visual = FallbackBackdropView(frame: initialFrame)
            visual.addSubview(container)
            backdrop = visual
        }
        super.init()
        container.addSubview(sink)
        panel.contentView = backdrop
        panel.initialFirstResponder = sink
        panel.delegate = self
    }

    var isShown: Bool { panel.isVisible }

    /// Puts `view` into the panel at `size`, keeping the panel's top-left
    /// corner, and gives keyboard focus to `focus`, a view inside it (default:
    /// none). `resizable`: whether the user can drag the panel's edges.
    func setContent(_ view: NSView, size: CGSize, resizable: Bool, focus: NSView? = nil) {
        let wasShown = panel.isVisible
        let swapped = content !== view
        if resizable {
            panel.styleMask.insert(.resizable)
            panel.minSize = PanelGeometry.minResultSize
        } else {
            panel.styleMask.remove(.resizable)
        }
        panel.hideWindowButtons()
        if swapped {
            content?.removeFromSuperview()
            view.frame = container.bounds
            view.autoresizingMask = [.width, .height]
            container.addSubview(view, positioned: .below, relativeTo: sink)
            content = view
            if wasShown && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
                view.alphaValue = 0
                NSAnimationContext.runAnimationGroup { ctx in
                    ctx.duration = 0.14
                    ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
                    view.animator().alphaValue = 1
                }
            } else {
                view.alphaValue = 1
            }
        }
        setSize(size, animated: wasShown && swapped)
        // A SwiftUI view builds its AppKit views on layout; `focus` must be in the window first.
        view.layoutSubtreeIfNeeded()
        self.focus = focus
        panel.makeFirstResponder(focus ?? sink)
    }

    func setSize(_ size: CGSize, animated: Bool = false) {
        guard abs(panel.frame.height - size.height) >= 1 || abs(panel.frame.width - size.width) >= 1 else { return }
        let visible = (panel.screen ?? Self.mouseScreen)?.visibleFrame ?? panel.frame
        let target = PanelGeometry.resized(panel.frame, to: size, visible: visible)
        if animated && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.16
                ctx.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
                panel.animator().setFrame(target, display: true)
            }
        } else {
            panel.setFrame(target, display: true)
        }
    }

    func windowDidEndLiveResize(_ notification: Notification) {
        onUserResize(panel.frame.size)
    }

    /// The visible frame of the screen the panel is on, or of the mouse's.
    var visibleFrame: CGRect { (panel.screen ?? Self.mouseScreen)?.visibleFrame ?? .zero }

    /// Shows the panel near the mouse (or where it was, after `suspend`) and
    /// makes it key without activating the app.
    func show() {
        let fresh = !suspended
        if fresh, let screen = Self.mouseScreen {
            panel.setFrameOrigin(PanelGeometry.origin(near: NSEvent.mouseLocation, size: panel.frame.size, visible: screen.visibleFrame))
        }
        suspended = false
        let animate = fresh && !panel.isVisible && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        if animate {
            panel.alphaValue = 0
        } else {
            panel.alphaValue = 1
        }
        panel.orderFrontRegardless()
        panel.makeKey()
        panel.makeFirstResponder(focus ?? sink)
        if animate {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.13
                ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
                panel.animator().alphaValue = 1
            }
        }
    }

    /// Hides the panel. The app the user was in stays in front, or gets the
    /// front back if typing made Toolery active.
    func hide() {
        suspended = false
        panel.orderOut(nil)
        panel.returnFrontAfterTyping()
    }

    /// Hides the panel for a moment; `show` brings it back in the same place.
    func suspend() {
        suspended = true
        panel.orderOut(nil)
    }

    /// Shows `alert` as a sheet on the panel. The sheet takes the keyboard
    /// while it is up, which must not close the panel; afterwards the panel
    /// gets it back.
    func ask(_ alert: NSAlert, completion: @escaping (NSApplication.ModalResponse) -> Void) {
        alert.beginSheetModal(for: panel) { [weak self] response in
            if let self, self.panel.isVisible { self.panel.makeKey() }
            completion(response)
        }
    }

    /// Closes the panel when the keyboard went to another app. A window of
    /// this app taking it does not count: the alert sheet, or the input-source
    /// indicator the system shows when the text field gets focus (a window of
    /// this process, seen on macOS 27). Checked a moment later, once the new
    /// key window is known.
    func windowDidResignKey(_ notification: Notification) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.panel.isVisible, !self.suspended, !self.panel.isKeyWindow, NSApp.keyWindow == nil else { return }
            self.onResignKey()
        }
    }

    private static var mouseScreen: NSScreen? {
        let mouse = NSEvent.mouseLocation
        return NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main
    }
}
