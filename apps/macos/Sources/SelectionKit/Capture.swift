import Foundation

/// How the selected text was obtained.
public enum CaptureMethod: Equatable {
    /// Accessibility attributes; the clipboard is never touched.
    case ax
    /// The app's own Copy menu item, pressed through Accessibility.
    case menuCopy
    /// A synthesized ⌘C.
    case keystrokeCopy
}

/// Where an AX capture found the selection; write-back writes there.
public struct WriteTarget {
    /// The element that reported the selection (the focused element or an ancestor).
    public var element: AXHandle
    public var range: UTF16Range?
    /// Whether `AXSelectedText` can be set: false only when the app says so
    /// (terminals, read-only text); nil when it could not answer.
    public var writable: Bool?
}

public struct CapturedSelection {
    /// Exactly as read: not trimmed, line endings untouched.
    public var text: String
    public var method: CaptureMethod
    public var app: SourceApp
    /// Only AX captures have one.
    public var target: WriteTarget?

    public init(text: String, method: CaptureMethod, app: SourceApp, target: WriteTarget? = nil) {
        self.text = text
        self.method = method
        self.app = app
        self.target = target
    }
}

public enum CaptureFailure: Equatable {
    case noPermission
    /// No app has keyboard focus.
    case noFocusedApp
    /// We are the focused app; ⌘C would come back to us.
    case ownApp
    case secureField
    case secureInputEnabled
    case clipboardBusy
    case clipboardTooLarge
    /// Not allowed to post key events.
    case keystrokeUnavailable
    /// The Copy item could not be pressed, or ⌘C could not be sent.
    case copyFailed
}

public enum CaptureOutcome {
    case captured(CapturedSelection)
    /// Nothing selected, as far as we can tell.
    case noSelection
    case failed(CaptureFailure)

    public var selection: CapturedSelection? { if case let .captured(value) = self { return value } else { return nil } }
}

/// Takes the selected text from the focused app:
/// AX read → the app's Copy menu item → ⌘C, the last only when the app has no
/// Copy item at all. A greyed-out Copy item means nothing is selected.
///
/// Blocking; run it on a background queue while the source app has the keyboard.
public final class SelectionCapturer {
    let env: SelectionEnvironment

    public init(env: SelectionEnvironment) { self.env = env }

    public func capture() -> CaptureOutcome {
        let ax = env.accessibility
        // Every mechanism, including ⌘C to another app, needs Accessibility.
        guard ax.isProcessTrusted() else { return .failed(.noPermission) }
        guard let owner = ax.focusedApplicationPID() else { return .failed(.noFocusedApp) }
        if owner == env.apps.ownPID { return .failed(.ownApp) }
        let app = env.apps.info(pid: owner)

        let appElement = ax.applicationElement(pid: owner)
        ax.setMessagingTimeout(env.tuning.axMessagingTimeout, for: appElement)
        let focused = ax.focusedElement(of: appElement, tuning: env.tuning, clock: env.clock)
        if let focused, ax.isSecureField(focused) { return .failed(.secureField) }
        if ax.isSecureEventInputEnabled() { return .failed(.secureInputEnabled) }

        // ① AX
        if let focused {
            if let read = AXTextReader(backend: ax, ancestorDepth: env.tuning.ancestorDepth).read(from: focused).read {
                var writable: Bool?
                if case let .success(value) = ax.isSettable(AXNames.selectedText, of: read.element) { writable = value }
                return .captured(CapturedSelection(text: read.text, method: .ax, app: app,
                                                   target: WriteTarget(element: read.element, range: read.range, writable: writable)))
            }
        }
        enableAXTreeIfKnown(appElement: appElement, app: app)

        // ② Copy menu item
        let timeout = env.tuning.captureTimeout(forBundleID: app.bundleID)
        switch MenuFinder(backend: ax).findCopy(inApp: appElement) {
        case .disabled:
            return .noSelection
        case let .enabled(item):
            return outcome(of: runCopyTransaction(env: env, timeout: timeout) { ax.press(item) == nil },
                           method: .menuCopy, app: app)
        case .notFound:
            // ③ No Copy item at all: the one case where ⌘C is worth its risks.
            guard env.keys.canPost() else { return .failed(.keystrokeUnavailable) }
            return outcome(of: runCopyTransaction(env: env, timeout: timeout) { env.keys.post(.command("c"), pid: owner) },
                           method: .keystrokeCopy, app: app)
        }
    }

    /// Chromium and Electron build their accessibility tree only when asked.
    /// Setting the flags does not help this capture, only the next one.
    private func enableAXTreeIfKnown(appElement: AXHandle, app: SourceApp) {
        guard let bundleID = app.bundleID, env.tuning.axTreeBundleIDs.contains(bundleID) else { return }
        _ = env.accessibility.setAttribute(AXNames.manualAccessibility, to: .bool(true), of: appElement)
        _ = env.accessibility.setAttribute(AXNames.enhancedUserInterface, to: .bool(true), of: appElement)
    }

    private func outcome(of result: CopyTransactionResult, method: CaptureMethod, app: SourceApp) -> CaptureOutcome {
        switch result {
        case let .text(text): return .captured(CapturedSelection(text: text, method: method, app: app))
        // An enabled Copy item, or ⌘C, that produced no text means no selection.
        case .noText: return .noSelection
        case .aborted(.clipboardBusy): return .failed(.clipboardBusy)
        case .aborted(.clipboardTooLarge): return .failed(.clipboardTooLarge)
        case .aborted(.actionFailed): return .failed(.copyFailed)
        }
    }
}
