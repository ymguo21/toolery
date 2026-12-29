import Foundation
import os

// The protocols through which TooleryCore reaches the rest of the app, with
// the implementations that need no window (for the app and the command-line
// tool) and recording ones for tests.
//
// Threading: unless stated otherwise every method here is called on the core
// queue (see CoreHost). Implementations must return quickly, must not block
// on the main thread and must never call `CoreHost` synchronously from inside.

// MARK: - Logging

public enum LogLevel: String, Codable, Sendable, Comparable {
    case debug, info, warn, error

    private var rank: Int {
        switch self {
        case .debug: 0
        case .info: 1
        case .warn: 2
        case .error: 3
        }
    }

    public static func < (lhs: LogLevel, rhs: LogLevel) -> Bool { lhs.rank < rhs.rank }
}

public protocol CoreLogger: AnyObject {
    /// `dataJSON` is JSON text, or "" when there is no data.
    func log(_ level: LogLevel, _ message: String, dataJSON: String)
}

/// Logs to the unified logging system (Console.app), subsystem "dev.toolery".
public final class SystemLogger: CoreLogger {
    private let logger = Logger(subsystem: "dev.toolery", category: "core")

    public init() {}

    public func log(_ level: LogLevel, _ message: String, dataJSON: String) {
        let text = dataJSON.isEmpty ? message : "\(message) \(dataJSON)"
        switch level {
        case .debug: logger.debug("\(text, privacy: .public)")
        case .info: logger.info("\(text, privacy: .public)")
        case .warn: logger.warning("\(text, privacy: .public)")
        case .error: logger.error("\(text, privacy: .public)")
        }
    }
}

/// Writes lines at or above `minimum` to standard error. For the command-line tool.
public final class StandardErrorLogger: CoreLogger {
    public var minimum: LogLevel

    public init(minimum: LogLevel = .warn) { self.minimum = minimum }

    public func log(_ level: LogLevel, _ message: String, dataJSON: String) {
        guard level >= minimum else { return }
        let line = "[\(level.rawValue)] \(message)\(dataJSON.isEmpty ? "" : " \(dataJSON)")\n"
        FileHandle.standardError.write(Data(line.utf8))
    }
}

/// Keeps every line. For tests.
public final class RecordingLogger: CoreLogger {
    public struct Entry: Equatable, Sendable {
        public var level: LogLevel
        public var message: String
        public var dataJSON: String
    }

    private let lock = NSLock()
    private var stored: [Entry] = []

    public init() {}

    public func log(_ level: LogLevel, _ message: String, dataJSON: String) {
        lock.lock()
        stored.append(Entry(level: level, message: message, dataJSON: dataJSON))
        lock.unlock()
    }

    public var entries: [Entry] {
        lock.lock()
        defer { lock.unlock() }
        return stored
    }
}

// MARK: - Actions

/// Performs what a view asks for: "copy", "replace-selection",
/// "insert-after-selection", "open-url", "speak", "close". The core has already checked
/// that the tool's manifest allows the action, and for "close" it has
/// already cancelled the run.
public protocol ActionPerformer: AnyObject {
    /// Calls `completion` exactly once, on any thread, with JSON text of the
    /// result value (usually "null") or an error.
    func perform(_ action: String, payload: JSONValue, context: ActionContext, completion: @escaping (Result<String, ErrorInfo>) -> Void)
}

/// Records every action and answers "null". For tests.
public final class RecordingActionPerformer: ActionPerformer {
    public struct Call: Equatable, Sendable {
        public var action: String
        public var payload: JSONValue
        public var context: ActionContext
    }

    private let lock = NSLock()
    private var stored: [Call] = []
    /// When set, every action fails with it.
    public var failure: ErrorInfo?

    public init() {}

    public func perform(_ action: String, payload: JSONValue, context: ActionContext, completion: @escaping (Result<String, ErrorInfo>) -> Void) {
        lock.lock()
        stored.append(Call(action: action, payload: payload, context: context))
        let failure = self.failure
        lock.unlock()
        completion(failure.map { .failure($0) } ?? .success("null"))
    }

    public var calls: [Call] {
        lock.lock()
        defer { lock.unlock() }
        return stored
    }
}

/// Refuses every action. For headless use, where there is no selection to replace.
public final class UnsupportedActionPerformer: ActionPerformer {
    public init() {}

    public func perform(_ action: String, payload: JSONValue, context: ActionContext, completion: @escaping (Result<String, ErrorInfo>) -> Void) {
        completion(.failure(ErrorInfo(code: "not_configured", message: "This host cannot perform \"\(action)\"")))
    }
}

// MARK: - Run events

/// What the core reports about runs, besides view messages.
public protocol CoreEventHandler: AnyObject {
    /// A run of the session ended. `stateJSON` is its final `PipelineState`.
    /// A run replaced by a rerun ends as "cancelled" with an older run id.
    func runEnded(session: String, stateJSON: String)
    /// A run without a view failed (`ErrorInfo` JSON).
    func reportError(session: String, errorJSON: String)
}

extension CoreEventHandler {
    public func runEnded(session: String, stateJSON: String) {}
    public func reportError(session: String, errorJSON: String) {}
}
