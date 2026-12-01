import Foundation

/// The two write-back actions of packages/protocol/src/view.ts.
public enum WriteAction: Equatable {
    /// Replace the captured selection with the text.
    case replaceSelection
    /// Insert the text right after the captured selection, leaving the selection's
    /// text as it was. The text is inserted exactly as given: separators such as a
    /// leading newline are the caller's choice.
    case insertAfterSelection
}

public enum WriteMethod: Equatable {
    case ax
    case paste
}

/// Why nothing (or not everything) was written.
public enum WriteFailure: Equatable {
    case noPermission
    /// The source app could not be brought back to the front.
    case appNotFrontmost
    case secureField
    case secureInputEnabled
    case clipboardBusy
    case clipboardTooLarge
    /// Not allowed to post key events.
    case keystrokeUnavailable
    /// ⌘V (or the → before it) could not be sent.
    case keystrokeFailed
}

public enum WriteOutcome: Equatable {
    case done(WriteMethod)
    case failed(WriteFailure)
}

/// Writes text back into the app a selection was captured from.
///
/// Checks, before anything is written: the source app is in front (it is brought
/// back and waited for when it is not), the focused element is not a password
/// field and secure input is off. Then an AX write, verified by reading `AXValue`
/// before and after; when there is no AX target, the target says it is not
/// writable, or the value did not change, a controlled paste with ⌘V that puts
/// the user's clipboard back afterwards.
///
/// Blocking; run it on a background queue.
public final class SelectionWriter {
    let env: SelectionEnvironment

    public init(env: SelectionEnvironment) { self.env = env }

    public func write(_ action: WriteAction, text: String, capture: CapturedSelection) -> WriteOutcome {
        let ax = env.accessibility
        let tuning = env.tuning
        let payload = action == .replaceSelection ? reattachEdgeWhitespace(text, original: capture.text) : text
        guard ax.isProcessTrusted() else { return .failed(.noPermission) }
        let owner = capture.app.pid
        guard bringToFront(owner) else { return .failed(.appNotFrontmost) }

        let appElement = ax.applicationElement(pid: owner)
        ax.setMessagingTimeout(tuning.axMessagingTimeout, for: appElement)
        if let focused = ax.focusedElement(of: appElement, tuning: tuning, clock: env.clock), ax.isSecureField(focused) {
            return .failed(.secureField)
        }
        if ax.isSecureEventInputEnabled() { return .failed(.secureInputEnabled) }

        // ① AX write
        if let target = capture.target, target.writable != false, axWrite(action, payload: payload, target: target) {
            return .done(.ax)
        }

        // ② controlled paste
        guard env.keys.canPost() else { return .failed(.keystrokeUnavailable) }
        let failure = runControlledPaste(env: env, text: payload) {
            // Insert: collapse the selection to its end first, so ⌘V lands after it.
            if action == .insertAfterSelection {
                guard env.keys.post(.rightArrow, pid: nil) else { return .keystrokeFailed }
                env.clock.sleep(tuning.postActionInitialWait)
            }
            return env.keys.post(.command("v"), pid: nil) ? nil : .keystrokeFailed
        }
        return failure.map { .failed($0) } ?? .done(.paste)
    }

    /// Makes `pid` the focused app if it is not, and waits until the system
    /// says so (activation is asynchronous). The focused app is asked live
    /// every time; it may read "none" for a moment during the switch.
    private func bringToFront(_ pid: pid_t) -> Bool {
        let ax = env.accessibility
        let tuning = env.tuning
        if ax.focusedApplicationPID() == pid { return true }
        env.apps.activate(pid: pid)
        let deadline = env.clock.now() + tuning.activationTimeout
        while env.clock.now() < deadline {
            env.clock.sleep(tuning.activationPollInterval)
            if ax.focusedApplicationPID() == pid {
                // Give the app a moment to restore focus and selection in its window.
                env.clock.sleep(tuning.settleAfterActivation)
                return true
            }
        }
        return false
    }

    /// Sets `AXSelectedText` and checks that `AXValue` changed. Some apps
    /// (WebKit and Chromium text areas) report success and change nothing.
    /// Returns false with the element as it was, so the paste can follow.
    private func axWrite(_ action: WriteAction, payload: String, target: WriteTarget) -> Bool {
        let ax = env.accessibility
        let element = target.element
        let before = ax.string(AXNames.value, of: element)
        let range = ax.range(AXNames.selectedTextRange, of: element) ?? target.range

        if action == .insertAfterSelection {
            guard let range,
                  ax.setAttribute(AXNames.selectedTextRange, to: .range(UTF16Range(location: range.end, length: 0)), of: element) == nil
            else { return false }
        }
        // Puts the original selection back after a failed insert, so the paste
        // collapses the same selection.
        func undoCollapse() {
            if action == .insertAfterSelection, let range {
                _ = ax.setAttribute(AXNames.selectedTextRange, to: .range(range), of: element)
            }
        }

        guard ax.setAttribute(AXNames.selectedText, to: .string(payload), of: element) == nil else {
            undoCollapse()
            return false
        }
        // Without a readable value there is nothing to compare; trust the app.
        guard let before else { return true }
        let deadline = env.clock.now() + env.tuning.axWriteVerifyTimeout
        var after = ax.string(AXNames.value, of: element)
        while after == before, env.clock.now() < deadline {
            env.clock.sleep(env.tuning.pollInterval)
            after = ax.string(AXNames.value, of: element)
        }
        if after == nil || after == before {
            undoCollapse()
            return false
        }
        return true
    }
}

/// Puts back the leading and trailing whitespace of `original` that `result` lost.
///
/// A triple-click selection usually ends with a newline and models usually drop it;
/// writing the result back as is would join two paragraphs. Each edge is handled on
/// its own, and only when `result` has no whitespace at that edge: whitespace the
/// result chose to keep is left alone. An empty result stays empty.
public func reattachEdgeWhitespace(_ result: String, original: String) -> String {
    guard !result.isEmpty else { return result }
    func isSpace(_ c: Character) -> Bool { c.isWhitespace || c.isNewline }
    let leading = String(original.prefix(while: isSpace))
    let trailingReversed = original.reversed().prefix(while: isSpace)
    // The whole original is whitespace: leading already covers it.
    let trailing = leading.count == original.count ? "" : String(trailingReversed.reversed())
    var text = result
    if !leading.isEmpty, let first = text.first, !isSpace(first) { text = leading + text }
    if !trailing.isEmpty, let last = text.last, !isSpace(last) { text += trailing }
    return text
}
