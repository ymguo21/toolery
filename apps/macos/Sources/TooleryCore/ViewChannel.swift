import Foundation

/// The view side of one panel, as `CoreHost` sees it. The app's wraps a
/// WKWebView; `RecordingViewChannel` is for tests.
///
/// Messages the other way, from the page to the runtime, go through
/// `CoreHost.viewMessage(session:json:)`. They may arrive before the run has
/// started: the core holds them (in JavaScript), so a channel needs no buffer.
///
/// Every method is called on the core queue and must return quickly.
public protocol ViewChannel: AnyObject {
    /// A `RuntimeToViewMessage` as JSON text, to hand to the page unchanged.
    func deliver(_ messageJSON: String)
    /// The view declared its commands and parameter controls (`ViewToolbar` JSON, complete and checked).
    func toolbarChanged(_ toolbarJSON: String)
    /// The view's content height in CSS pixels.
    func resized(_ height: Double)
    /// The session's follow-up state changed (`FollowUpState` JSON; see
    /// `FollowUpState.parse`). Only for tools that declare `followUp`.
    func followUpChanged(_ followUpJSON: String)
}

extension ViewChannel {
    public func toolbarChanged(_ toolbarJSON: String) {}
    public func resized(_ height: Double) {}
    public func followUpChanged(_ followUpJSON: String) {}
}

/// Records what the runtime sends and lets a test play the page. For tests.
public final class RecordingViewChannel: ViewChannel {
    private let lock = NSLock()
    private var messages: [JSONValue] = []
    private var toolbars: [JSONValue] = []
    private var heights: [Double] = []
    private var followUps: [FollowUpState] = []
    private var watchers: [(predicate: ([JSONValue]) -> Bool, signal: DispatchSemaphore)] = []
    /// Called (on the core queue) with each message after it is recorded.
    public var onMessage: ((JSONValue) -> Void)?

    public init() {}

    public func deliver(_ messageJSON: String) {
        let message = (try? JSONValue.parse(messageJSON)) ?? .string(messageJSON)
        lock.lock()
        messages.append(message)
        let all = messages
        let due = watchers.filter { $0.predicate(all) }
        watchers.removeAll { watcher in due.contains { $0.signal === watcher.signal } }
        lock.unlock()
        onMessage?(message)
        for watcher in due { watcher.signal.signal() }
    }

    public func toolbarChanged(_ toolbarJSON: String) {
        lock.lock()
        toolbars.append((try? JSONValue.parse(toolbarJSON)) ?? .null)
        lock.unlock()
    }

    public func resized(_ height: Double) {
        lock.lock()
        heights.append(height)
        lock.unlock()
    }

    public func followUpChanged(_ followUpJSON: String) {
        guard let state = FollowUpState.parse(followUpJSON) else { return }
        lock.lock()
        followUps.append(state)
        lock.unlock()
    }

    /// Every follow-up state `followUpChanged` reported, oldest first.
    public var followUpStates: [FollowUpState] {
        lock.lock()
        defer { lock.unlock() }
        return followUps
    }

    public var received: [JSONValue] {
        lock.lock()
        defer { lock.unlock() }
        return messages
    }

    public var snapshots: [JSONValue] { received.filter { $0["type"] == "snapshot" }.compactMap { $0["snapshot"] } }

    public var declaredToolbars: [JSONValue] {
        lock.lock()
        defer { lock.unlock() }
        return toolbars
    }

    public var reportedHeights: [Double] {
        lock.lock()
        defer { lock.unlock() }
        return heights
    }

    /// Blocks until the received messages satisfy `predicate` or `timeout` passes. Not on the core queue.
    @discardableResult
    public func wait(timeout: TimeInterval = 10, until predicate: @escaping ([JSONValue]) -> Bool) -> Bool {
        let signal = DispatchSemaphore(value: 0)
        lock.lock()
        if predicate(messages) {
            lock.unlock()
            return true
        }
        watchers.append((predicate, signal))
        lock.unlock()
        return signal.wait(timeout: .now() + timeout) == .success
    }
}
