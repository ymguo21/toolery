import Foundation

/// Why borrowing the clipboard did not happen or did not finish.
public enum ClipboardProblem: Equatable {
    /// Someone wrote to the clipboard while we were taking the snapshot.
    case clipboardBusy
    /// The snapshot went over the byte or time budget; the clipboard was left alone.
    case clipboardTooLarge
    /// The copy action itself reported failure and nothing changed.
    case actionFailed
}

/// Result of borrowing the clipboard to copy a selection.
public enum CopyTransactionResult: Equatable {
    case text(String)
    /// No text arrived before the timeout.
    case noText
    case aborted(ClipboardProblem)
}

/// Snapshot → action → poll → restore, for menu copy and synthesized ⌘C.
///
/// - The baseline changeCount is read just before the action, so a third-party
///   write between snapshot and action is not taken for our copy.
/// - A changed changeCount without text means the app cleared the clipboard and
///   has not written yet: keep waiting rather than restoring in between.
/// - Text is read, then changeCount is checked again: reading can trigger a lazy
///   provider, and a change in between means read again next round.
/// - The snapshot is restored only while the clipboard still holds what the action
///   produced; anything newer came from someone else and is kept.
public func runCopyTransaction(
    env: SelectionEnvironment,
    timeout: Double,
    action: () -> Bool
) -> CopyTransactionResult {
    env.mutex.withLock {
        let pasteboard = env.pasteboard
        let tuning = env.tuning
        let clock = env.clock

        let snapshot: PasteboardSnapshot
        switch takeSnapshot(of: pasteboard, byteBudget: tuning.snapshotByteBudget, timeBudget: tuning.snapshotTimeBudget, clock: clock) {
        case let .success(value): snapshot = value
        case .failure(.changedDuringSnapshot): return .aborted(.clipboardBusy)
        case .failure(.overBudget): return .aborted(.clipboardTooLarge)
        }

        let base = pasteboard.changeCount
        if base != snapshot.changeCount { return .aborted(.clipboardBusy) }

        let acted = action()
        if !acted, pasteboard.changeCount == base { return .aborted(.actionFailed) }

        clock.sleep(tuning.postActionInitialWait)
        let deadline = clock.now() + timeout
        while true {
            let count = pasteboard.changeCount
            if count != base {
                let text = pasteboard.plainString()
                if pasteboard.changeCount == count, let text, !text.isEmpty {
                    restore(snapshot, ifChangeCountIs: count, env: env)
                    return .text(text)
                }
            }
            if clock.now() >= deadline { break }
            clock.sleep(tuning.pollInterval)
        }

        let final = pasteboard.changeCount
        if final == base { return .noText }
        // Changed but no text. Two cases are ours to undo: the app "copied" an
        // empty selection and left the clipboard empty, or the action put exactly
        // one non-text write there (an image or file selection). More than one
        // change could include someone else's copy, which must be kept.
        if isEffectivelyEmpty(pasteboard) || final - base == 1 {
            restore(snapshot, ifChangeCountIs: final, env: env)
        }
        return .noText
    }
}

/// Puts the snapshot back if the clipboard is still at `expected`.
///
/// There is no cross-process compare-and-swap, so the check and the write sit
/// next to each other with no other work in between to keep the race short.
@discardableResult
func restore(_ snapshot: PasteboardSnapshot, ifChangeCountIs expected: Int, env: SelectionEnvironment) -> Bool {
    guard env.pasteboard.changeCount == expected else { return false }
    env.pasteboard.replaceContents(with: snapshot.items)
    return true
}

/// Snapshot → write our text → trigger the paste → wait → restore if still ours.
///
/// `trigger` performs the paste (it may first collapse the selection) and
/// returns a failure or nil.
public func runControlledPaste(
    env: SelectionEnvironment,
    text: String,
    trigger: () -> WriteFailure?
) -> WriteFailure? {
    env.mutex.withLock {
        let snapshot: PasteboardSnapshot
        switch takeSnapshot(of: env.pasteboard, byteBudget: env.tuning.snapshotByteBudget,
                            timeBudget: env.tuning.snapshotTimeBudget, clock: env.clock) {
        case let .success(value): snapshot = value
        case .failure(.changedDuringSnapshot): return .clipboardBusy
        case .failure(.overBudget): return .clipboardTooLarge
        }

        let ours = env.pasteboard.replaceContents(with: [.ownText(text, source: env.ownBundleID)])
        if let failure = trigger() {
            restore(snapshot, ifChangeCountIs: ours, env: env)
            return failure
        }
        env.clock.sleep(env.tuning.pasteRestoreDelay)
        restore(snapshot, ifChangeCountIs: ours, env: env)
        return nil
    }
}
