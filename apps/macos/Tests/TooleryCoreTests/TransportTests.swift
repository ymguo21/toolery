import Foundation
import XCTest

@testable import TooleryCore

final class TransportTests: XCTestCase {
    let provider = ProviderConfig(id: "replay", kind: .openAICompatible, baseUrl: "https://llm.example.test/v1", model: "m")
    var transport: ProviderTransport!
    var credentials: MemoryCredentialStore!

    override func setUp() {
        credentials = MemoryCredentialStore(["replay": "sk-secret"])
        transport = ProviderTransport(credentials: credentials, configuration: StubURLProtocol.configuration())
    }

    override func tearDown() {
        transport.invalidate()
    }

    func request(timeoutMs: Double? = nil, idleTimeoutMs: Double? = nil, headers: [String: String]? = nil) -> ProviderHttpRequest {
        ProviderHttpRequest(
            providerId: "replay", url: "https://llm.example.test/v1/chat/completions", method: "POST",
            headers: headers ?? ["content-type": "application/json"], body: #"{"model":"m","messages":[]}"#,
            timeoutMs: timeoutMs, idleTimeoutMs: idleTimeoutMs)
    }

    func testStreamsTextDecodedAcrossSplitCharacters() {
        let pieces = ["你好", "，世界", " 😀👍🏽", " end"]
        StubURLProtocol.reset { _ in StubReply(chunks: byteChunks(openAIEvents(pieces), size: 5), gap: 0.001) }
        let sink = RecordingSink()
        transport.send(id: "h1", request: request(), provider: provider, sink: sink)
        XCTAssertTrue(sink.waitFinished())
        XCTAssertEqual(sink.events.first, .head(200, ["content-type": "text/event-stream"]))
        XCTAssertEqual(sink.events.last, .end)
        XCTAssertEqual(sink.text, openAIEvents(pieces))
        for case .text(let piece) in sink.events { XCTAssertFalse(piece.contains("\u{FFFD}")) }
        XCTAssertEqual(transport.activeCount(), 0)
    }

    func testAttachesTheCredentialAndDropsCredentialHeadersFromTheCore() {
        StubURLProtocol.reset { _ in sseReply(["x"]) }
        let sink = RecordingSink()
        transport.send(
            id: "h1", request: request(headers: ["content-type": "application/json", "Authorization": "Bearer stolen", "Cookie": "a=b", "x-extra": "1"]),
            provider: provider, sink: sink)
        XCTAssertTrue(sink.waitFinished())
        let seen = StubURLProtocol.seen
        XCTAssertEqual(seen.count, 1)
        let headers = Dictionary(uniqueKeysWithValues: seen[0].headers.map { ($0.key.lowercased(), $0.value) })
        XCTAssertEqual(headers["authorization"], "Bearer sk-secret")
        XCTAssertNil(headers["cookie"])
        XCTAssertEqual(headers["x-extra"], "1")
        XCTAssertEqual(seen[0].body, #"{"model":"m","messages":[]}"#)
        XCTAssertEqual(seen[0].method, "POST")

        let gemini = ProviderConfig(id: "replay", kind: .gemini, baseUrl: "https://llm.example.test", model: "m")
        let second = RecordingSink()
        transport.send(id: "h2", request: request(), provider: gemini, sink: second)
        XCTAssertTrue(second.waitFinished())
        let geminiHeaders = Dictionary(uniqueKeysWithValues: StubURLProtocol.seen[1].headers.map { ($0.key.lowercased(), $0.value) })
        XCTAssertEqual(geminiHeaders["x-goog-api-key"], "sk-secret")
        XCTAssertNil(geminiHeaders["authorization"])
    }

    func testMissingKeyIsNotConfiguredAndNothingIsSent() {
        StubURLProtocol.reset { _ in sseReply(["x"]) }
        credentials.set(nil, for: "replay")
        let sink = RecordingSink()
        transport.send(id: "h1", request: request(), provider: provider, sink: sink)
        XCTAssertTrue(sink.waitFinished())
        guard case .fail("not_configured", let message)? = sink.events.first else { return XCTFail("\(sink.events)") }
        XCTAssertTrue(message.contains("replay"))
        XCTAssertEqual(StubURLProtocol.seen.count, 0)
    }

    func testFirstByteTimeout() {
        StubURLProtocol.reset { _ in StubReply(chunks: [Data("late".utf8)], headDelay: 2) }
        let sink = RecordingSink()
        let started = Date()
        transport.send(id: "h1", request: request(timeoutMs: 150, idleTimeoutMs: 5000), provider: provider, sink: sink)
        XCTAssertTrue(sink.waitFinished())
        guard case .fail("timeout", _)? = sink.events.first else { return XCTFail("\(sink.events)") }
        XCTAssertEqual(sink.events.count, 1)
        XCTAssertLessThan(Date().timeIntervalSince(started), 1.5)
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertEqual(sink.events.count, 1, "nothing after the timeout")
    }

    func testIdleTimeoutBetweenChunks() {
        StubURLProtocol.reset { _ in StubReply(chunks: [Data("data: 1\n\n".utf8), Data("never".utf8)], gap: 0.01, stallAfter: 1) }
        let sink = RecordingSink()
        transport.send(id: "h1", request: request(timeoutMs: 5000, idleTimeoutMs: 200), provider: provider, sink: sink)
        XCTAssertTrue(sink.waitFinished())
        XCTAssertEqual(sink.events.count, 3, "\(sink.events)")
        XCTAssertEqual(sink.events[1], .text("data: 1\n\n"))
        guard case .fail("timeout", let message) = sink.events[2] else { return XCTFail("\(sink.events)") }
        XCTAssertTrue(message.contains("data"))
    }

    func testNothingAfterCancel() {
        StubURLProtocol.reset { _ in StubReply(chunks: (0..<50).map { Data("chunk \($0)\n".utf8) }, gap: 0.02) }
        let sink = RecordingSink()
        transport.send(id: "h1", request: request(), provider: provider, sink: sink)
        XCTAssertTrue(sink.waitFirstText())
        transport.cancel(id: "h1")
        let count = transport.activeCount() == 0 ? sink.events.count : -1
        Thread.sleep(forTimeInterval: 0.4)
        XCTAssertEqual(sink.events.count, count)
        XCTAssertFalse(sink.events.contains(.end))
        XCTAssertFalse(sink.events.contains { if case .fail = $0 { return true } else { return false } })
    }

    func testErrorStatusesPassThroughWithTheirBody() {
        StubURLProtocol.reset { _ in
            StubReply(status: 401, headers: ["Content-Type": "application/json"], chunks: [Data(#"{"error":{"message":"bad key"}}"#.utf8)])
        }
        let sink = RecordingSink()
        transport.send(id: "h1", request: request(), provider: provider, sink: sink)
        XCTAssertTrue(sink.waitFinished())
        XCTAssertEqual(sink.events, [.head(401, ["content-type": "application/json"]), .text(#"{"error":{"message":"bad key"}}"#), .end])
    }

    func testRefuseFailsAsynchronously() {
        let sink = RecordingSink()
        transport.refuse(id: "h9", sink: sink, code: "permission_denied", message: "no")
        XCTAssertTrue(sink.waitFinished())
        XCTAssertEqual(sink.events, [.fail("permission_denied", "no")])
    }
}
