import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import XCTest

@testable import TooleryCore

// MARK: - A scripted HTTP server inside URLSession

/// What the stub answers to one request.
struct StubReply {
    var status = 200
    var headers = ["Content-Type": "text/event-stream"]
    /// Body pieces, delivered one by one.
    var chunks: [Data] = []
    /// Before the response head.
    var headDelay: TimeInterval = 0.005
    /// Between two chunks.
    var gap: TimeInterval = 0.005
    /// Stop after this many chunks without finishing (to provoke an idle timeout).
    var stallAfter: Int?
    /// Answer with a redirect to this URL instead.
    var redirect: URL?
}

/// URLProtocol that answers every request of the session it is installed in
/// from `StubURLProtocol.handler`, and records what was asked.
final class StubURLProtocol: URLProtocol {
    struct Seen {
        var url: URL
        var method: String
        var headers: [String: String]
        var body: String
    }

    private static let lock = NSLock()
    private static var handlerStorage: (URLRequest) -> StubReply = { _ in StubReply(status: 500) }
    private static var seenStorage: [Seen] = []
    private static var deliveredAfterStop = 0

    static var handler: (URLRequest) -> StubReply {
        get { lock.lock(); defer { lock.unlock() }; return handlerStorage }
        set { lock.lock(); handlerStorage = newValue; lock.unlock() }
    }

    static var seen: [Seen] {
        lock.lock()
        defer { lock.unlock() }
        return seenStorage
    }

    static func reset(_ handler: @escaping (URLRequest) -> StubReply) {
        lock.lock()
        handlerStorage = handler
        seenStorage = []
        lock.unlock()
    }

    static func configuration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubURLProtocol.self]
        return configuration
    }

    private let stateLock = NSLock()
    private var stopped = false
    private let work = DispatchQueue(label: "stub-protocol")

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    private var isStopped: Bool {
        stateLock.lock()
        defer { stateLock.unlock() }
        return stopped
    }

    override func startLoading() {
        var body = Data()
        if let data = request.httpBody {
            body = data
        } else if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 65536)
            while stream.hasBytesAvailable {
                let read = stream.read(&buffer, maxLength: buffer.count)
                if read <= 0 { break }
                body.append(buffer, count: read)
            }
            stream.close()
        }
        let seen = Seen(url: request.url!, method: request.httpMethod ?? "GET", headers: request.allHTTPHeaderFields ?? [:], body: String(decoding: body, as: UTF8.self))
        Self.lock.lock()
        Self.seenStorage.append(seen)
        // The handler sees the body in httpBody (URLSession hands it over as a stream).
        var copy = request
        copy.httpBody = body
        let reply = Self.handlerStorage(copy)
        Self.lock.unlock()

        var at = reply.headDelay
        work.asyncAfter(deadline: .now() + at) { [self] in
            guard !isStopped, let client else { return }
            if let target = reply.redirect {
                let response = HTTPURLResponse(url: request.url!, statusCode: 302, httpVersion: "HTTP/1.1", headerFields: ["Location": target.absoluteString])!
                client.urlProtocol(self, wasRedirectedTo: URLRequest(url: target), redirectResponse: response)
                return
            }
            let response = HTTPURLResponse(url: request.url!, statusCode: reply.status, httpVersion: "HTTP/1.1", headerFields: reply.headers)!
            client.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        }
        if reply.redirect != nil { return }
        for (index, chunk) in reply.chunks.enumerated() {
            if let stall = reply.stallAfter, index >= stall { return }
            at += reply.gap
            work.asyncAfter(deadline: .now() + at) { [self] in
                guard !isStopped else { return }
                client?.urlProtocol(self, didLoad: chunk)
            }
        }
        if reply.stallAfter != nil { return }
        at += reply.gap
        work.asyncAfter(deadline: .now() + at) { [self] in
            guard !isStopped else { return }
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    override func stopLoading() {
        stateLock.lock()
        stopped = true
        stateLock.unlock()
    }
}

// MARK: - Replies

/// OpenAI-style server-sent events for `pieces`.
func openAIEvents(_ pieces: [String]) -> String {
    func event(_ value: Any) -> String {
        let data = try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
        return "data: \(String(decoding: data, as: UTF8.self))\n\n"
    }
    var text = pieces.map { event(["choices": [["index": 0, "delta": ["content": $0]]]]) }.joined()
    text += event(["choices": [["index": 0, "delta": [String: Any](), "finish_reason": "stop"]], "usage": ["prompt_tokens": 3, "completion_tokens": 5]])
    text += "data: [DONE]\n\n"
    return text
}

/// `text` as UTF-8 cut every `size` bytes, so multi-byte characters are split between chunks.
func byteChunks(_ text: String, size: Int) -> [Data] {
    let bytes = Array(text.utf8)
    return stride(from: 0, to: bytes.count, by: size).map { Data(bytes[$0..<min($0 + size, bytes.count)]) }
}

func sseReply(_ pieces: [String], chunkBytes: Int = 7, gap: TimeInterval = 0.002) -> StubReply {
    StubReply(chunks: byteChunks(openAIEvents(pieces), size: chunkBytes), gap: gap)
}

/// The JSON body of a recorded request.
func jsonBody(_ seen: StubURLProtocol.Seen) -> JSONValue {
    (try? JSONValue.parse(seen.body)) ?? .null
}

// MARK: - Settings, files, images

/// Two providers on the stub server: tools use the first unless `toolProviders` says otherwise.
let testSettings = HostSettings(
    ai: AiConfig(providers: [
        ProviderConfig(id: "replay", name: "Replay", kind: .openAICompatible, baseUrl: " llm.example.test/v1 ", model: "fast-model"),
        ProviderConfig(id: "smart", kind: .openAICompatible, baseUrl: "https://smart.example.test/v1", model: "smart-model"),
    ]),
    languages: UserLanguages(primary: "zh-Hans", secondary: "en"),
    locale: "en",
    theme: .light)

/// A fresh directory for one test. Honours TOOLERY_TEST_TMP so runs on a shared
/// machine can be kept inside one known folder.
func makeTemporaryDirectory(_ name: String = #function) throws -> URL {
    let base = ProcessInfo.processInfo.environment["TOOLERY_TEST_TMP"].map { URL(fileURLWithPath: $0, isDirectory: true) }
        ?? FileManager.default.temporaryDirectory.appendingPathComponent("toolery-tests", isDirectory: true)
    let safe = name.filter { $0.isLetter || $0.isNumber }
    let url = base.appendingPathComponent("\(safe)-\(UUID().uuidString.prefix(8))", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

func write(_ text: String, to url: URL) throws {
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data(text.utf8).write(to: url)
}

/// A PNG of the given size: red with a transparent top half, so flattening is visible.
func makePNG(width: Int, height: Int, alpha: Bool = true) -> Data {
    let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: alpha ? height / 2 : height))
    let image = context.makeImage()!
    let data = NSMutableData()
    let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, image, nil)
    CGImageDestinationFinalize(destination)
    return data as Data
}

func imageSize(base64: String) -> (Int, Int)? {
    guard let data = Data(base64Encoded: base64), let source = CGImageSourceCreateWithData(data as CFData, nil),
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
        let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue,
        let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue
    else { return nil }
    return (width, height)
}

// MARK: - Hosts

/// Collects run ends and headless errors; `waitForEnd` blocks the test thread.
final class RecordingEvents: CoreEventHandler {
    private let lock = NSLock()
    private var ended: [(session: String, state: JSONValue)] = []
    private var errors: [(session: String, error: JSONValue)] = []
    private var waiters: [(String, (JSONValue) -> Bool, DispatchSemaphore)] = []

    func runEnded(session: String, stateJSON: String) {
        let state = (try? JSONValue.parse(stateJSON)) ?? .null
        lock.lock()
        ended.append((session, state))
        let due = waiters.filter { $0.0 == session && $0.1(state) }
        waiters.removeAll { waiter in due.contains { $0.2 === waiter.2 } }
        lock.unlock()
        for waiter in due { waiter.2.signal() }
    }

    func reportError(session: String, errorJSON: String) {
        lock.lock()
        errors.append((session, (try? JSONValue.parse(errorJSON)) ?? .null))
        lock.unlock()
    }

    func ends(_ session: String) -> [JSONValue] {
        lock.lock()
        defer { lock.unlock() }
        return ended.filter { $0.session == session }.map(\.state)
    }

    func reported(_ session: String) -> [JSONValue] {
        lock.lock()
        defer { lock.unlock() }
        return errors.filter { $0.session == session }.map(\.error)
    }

    /// The first end of `session` that satisfies `predicate` (default: any).
    func waitForEnd(_ session: String, timeout: TimeInterval = 10, where predicate: @escaping (JSONValue) -> Bool = { _ in true }) -> JSONValue? {
        let signal = DispatchSemaphore(value: 0)
        lock.lock()
        if let found = ended.first(where: { $0.session == session && predicate($0.state) }) {
            lock.unlock()
            return found.state
        }
        waiters.append((session, predicate, signal))
        lock.unlock()
        guard signal.wait(timeout: .now() + timeout) == .success else { return nil }
        return ends(session).first(where: predicate)
    }
}

struct TestHost {
    let host: CoreHost
    let library: ToolLibrary
    let events: RecordingEvents
    let logger: RecordingLogger
    let actions: RecordingActionPerformer
    let credentials: MemoryCredentialStore

    var tools: LoadToolsResult { library.loaded }
}

/// A host on the bundled core.js with the bundled tools and the tools in
/// `userTools`, on the stub network.
func makeTestHost(
    settings: HostSettings = testSettings,
    keys: [String: String] = ["replay": "sk-test-123", "smart": "sk-smart"],
    userTools: URL? = nil
) throws -> TestHost {
    let events = RecordingEvents()
    let logger = RecordingLogger()
    let actions = RecordingActionPerformer()
    let credentials = MemoryCredentialStore(keys)
    let host = try CoreHost.bundled(
        settings: { settings }, credentials: credentials, actions: actions, logger: logger, events: events,
        urlSessionConfiguration: StubURLProtocol.configuration())
    let library = ToolLibrary(host: host, discovery: ToolDiscovery(bundledDirectory: CoreHost.Bundled.toolsDirectory, userDirectory: userTools))
    return TestHost(host: host, library: library, events: events, logger: logger, actions: actions, credentials: credentials)
}

/// A minimal valid manifest; `extra` is spliced into the object.
func manifest(_ id: String, extra: String = "") -> String {
    #"{"api":0,"id":"\#(id)","name":"\#(id.capitalized)","version":"1.0.0","input":["text"],"steps":[],"view":{"use":"core/markdown"}\#(extra)}"#
}

/// Records transport events for direct ProviderTransport tests.
final class RecordingSink: TransportSink {
    enum Event: Equatable {
        case head(Int, [String: String])
        case text(String)
        case end
        case fail(String, String)
    }

    private let lock = NSLock()
    private var stored: [Event] = []
    private let finished = DispatchSemaphore(value: 0)
    private let firstText = DispatchSemaphore(value: 0)

    func transportHead(_ id: String, status: Int, headers: [String: String]) { append(.head(status, headers)) }
    func transportText(_ id: String, _ text: String) {
        append(.text(text))
        firstText.signal()
    }
    func transportEnd(_ id: String) {
        append(.end)
        finished.signal()
    }
    func transportFail(_ id: String, code: String, message: String) {
        append(.fail(code, message))
        finished.signal()
    }

    private func append(_ event: Event) {
        lock.lock()
        stored.append(event)
        lock.unlock()
    }

    var events: [Event] {
        lock.lock()
        defer { lock.unlock() }
        return stored
    }

    var text: String {
        events.compactMap { if case .text(let t) = $0 { return t } else { return nil } }.joined()
    }

    func waitFinished(_ timeout: TimeInterval = 10) -> Bool { finished.wait(timeout: .now() + timeout) == .success }
    func waitFirstText(_ timeout: TimeInterval = 10) -> Bool { firstText.wait(timeout: .now() + timeout) == .success }
}
