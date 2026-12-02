import AppContracts
import AppKit
import ApplicationServices
import CoreGraphics

// The two permissions Toolery asks for, Accessibility (required) and Screen
// Recording (optional), asked for the same way in the setup guide and in
// Settings → Permissions.

// MARK: - Permissions

enum Permission {
    case accessibility
    case screenRecording

    var isGranted: Bool {
        switch self {
        case .accessibility: return AXIsProcessTrusted()
        case .screenRecording: return CGPreflightScreenCaptureAccess()
        }
    }

    var settingsURL: URL? {
        switch self {
        case .accessibility: return URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
        case .screenRecording: return URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
        }
    }
}

// MARK: - The icon to drag into System Settings

/// The app icon as a drag source: dropping it on a privacy list in System
/// Settings adds the app there.
private final class DraggableAppIcon: NSImageView, NSDraggingSource {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override var mouseDownCanMoveWindow: Bool { false }

    override func mouseDown(with event: NSEvent) {
        let item = NSDraggingItem(pasteboardWriter: AppLocation.bundleURL as NSURL)
        item.setDraggingFrame(bounds, contents: image)
        beginDraggingSession(with: [item], event: event, source: self)
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        context == .outsideApplication ? [.copy, .link, .generic] : []
    }
}

/// A small floating panel with the app icon, shown under System Settings
/// while the user grants a permission, as other Mac apps do.
final class PermissionDragHelper {
    private var panel: NSPanel?
    private var timer: Timer?
    private var placedAt: CGRect?
    private var ticks = 0

    private func tick() {
        ticks += 1
        place()
        if ticks > 40 {
            timer?.invalidate()
            timer = nil
        }
    }

    func show(hint: String) {
        close()
        let size = NSSize(width: 300, height: 76)
        let panel = NSPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.nonactivatingPanel, .borderless], backing: .buffered, defer: false)
        panel.level = .floating
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = true
        panel.isMovableByWindowBackground = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]

        let material = Self.makeContent(hint: hint, size: size)
        panel.contentView = material
        self.panel = panel
        place()
        panel.orderFrontRegardless()
        // System Settings opens and moves after the helper appears: follow it for a while.
        ticks = 0
        timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.tick() }
    }

    /// The panel's content: Liquid Glass with the draggable icon, the hint and an arrow up to the list.
    static func makeContent(hint: String, size: NSSize = NSSize(width: 300, height: 76)) -> NSView {
        let host = NSView(frame: NSRect(origin: .zero, size: size))
        let icon = DraggableAppIcon(frame: NSRect(x: 14, y: 12, width: 52, height: 52))
        icon.image = NSApp.applicationIconImage
        icon.imageScaling = .scaleProportionallyUpOrDown
        let label = NSTextField(wrappingLabelWithString: hint)
        label.font = .systemFont(ofSize: 13, weight: .medium)
        // Room for the arrow on the right; the text centred beside the icon.
        let labelWidth = size.width - 76 - 38
        let labelHeight = min(size.height - 20, label.sizeThatFits(NSSize(width: labelWidth, height: 48)).height.rounded(.up))
        label.frame = NSRect(x: 76, y: ((size.height - labelHeight) / 2).rounded(), width: labelWidth, height: labelHeight)
        let arrow = NSImageView(frame: NSRect(x: size.width - 28, y: ((size.height - 16) / 2).rounded(), width: 16, height: 16))
        arrow.image = NSImage(systemSymbolName: "arrow.up", accessibilityDescription: nil)
        arrow.contentTintColor = .secondaryLabelColor
        host.addSubview(icon)
        host.addSubview(label)
        host.addSubview(arrow)

        let glass = NSGlassEffectView(frame: NSRect(origin: .zero, size: size))
        glass.style = .regular
        glass.cornerRadius = 18
        glass.contentView = host
        return glass
    }

    func close() {
        timer?.invalidate()
        timer = nil
        panel?.orderOut(nil)
        panel = nil
        placedAt = nil
    }

    /// Under the System Settings window, or at the bottom of the screen when it cannot be found.
    private func place() {
        guard let panel, let screen = NSScreen.main ?? NSScreen.screens.first else { return }
        let size = panel.frame.size
        let target = Self.systemSettingsFrame()
        guard target != placedAt || placedAt == nil else { return }
        placedAt = target
        var origin: NSPoint
        if let frame = target {
            origin = NSPoint(x: frame.midX - size.width / 2, y: frame.minY - size.height - 10)
            if origin.y < screen.visibleFrame.minY { origin.y = frame.minY + 10 }
        } else {
            let visible = screen.visibleFrame
            origin = NSPoint(x: visible.midX - size.width / 2, y: visible.minY + 40)
        }
        panel.setFrameOrigin(origin)
    }

    /// The frame of System Settings' front window in AppKit coordinates. Window
    /// bounds are readable without Screen Recording; names are not needed.
    private static func systemSettingsFrame() -> CGRect? {
        guard let pid = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.systempreferences").first?.processIdentifier,
              let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
        else { return nil }
        for window in windows {
            guard (window[kCGWindowOwnerPID as String] as? pid_t) == pid,
                  (window[kCGWindowLayer as String] as? Int) == 0,
                  let bounds = window[kCGWindowBounds as String] as? NSDictionary,
                  let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary), rect.width > 200
            else { continue }
            let mainHeight = NSScreen.screens.first?.frame.height ?? 0
            return CGRect(x: rect.minX, y: mainHeight - rect.maxY, width: rect.width, height: rect.height)
        }
        return nil
    }
}

// MARK: - Asking

/// Asks for a permission the same way wherever the user asks for it: the
/// system's own request where it puts Toolery in the list (Screen
/// Recording), the permission's page in System Settings, and the app icon to
/// drag into that list, which goes away once the permission is granted.
final class PermissionRequests {
    private let helper = PermissionDragHelper()
    private let hint: () -> String
    private var timer: Timer?
    private var waiting: Permission?
    private var onGranted: () -> Void = {}
    private var until = Date.distantPast

    /// `hint` is the helper's text, in the interface language of the moment.
    init(hint: @escaping () -> String) {
        self.hint = hint
    }

    /// Asks for `permission`. `granted` runs when it is granted, which is
    /// checked every second for five minutes. Screen Recording usually counts
    /// only after Toolery is opened again, so for it the wait just ends.
    func ask(_ permission: Permission, granted: @escaping () -> Void = {}) {
        if permission == .screenRecording {
            // Puts Toolery in the list (the system asks once per process).
            _ = CGRequestScreenCaptureAccess()
        }
        if let url = permission.settingsURL { NSWorkspace.shared.open(url) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
            guard let self, self.waiting == permission, !permission.isGranted else { return }
            self.helper.show(hint: self.hint())
        }
        waiting = permission
        onGranted = granted
        until = Date().addingTimeInterval(300)
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.check() }
    }

    /// Stops waiting and closes the helper.
    func stop() {
        timer?.invalidate()
        timer = nil
        waiting = nil
        onGranted = {}
        helper.close()
    }

    private func check() {
        guard let waiting else { return stop() }
        if waiting.isGranted {
            let granted = onGranted
            stop()
            granted()
        } else if Date() > until {
            stop()
        }
    }
}
