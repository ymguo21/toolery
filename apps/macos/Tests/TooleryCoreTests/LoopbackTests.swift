import Foundation
import Network
import XCTest

@testable import TooleryCore

/// A tiny HTTP/1.1 server on 127.0.0.1 for what a URLProtocol stub cannot
/// show: real sockets, chunked bodies split inside UTF-8 characters,
/// redirects, and the command-line tool talking to a "provider".
final class LoopbackServer {
    struct Request {
        var method: String
        var path: String
        var headers: [String: String]
        var body: String
    }

    enum Reply {
        /// Chunked body, each piece written separately after `gap`.
        case stream(status: Int, contentType: String, pieces: [Data], gap: TimeInterval)
        case redirect(location: String)
    }

    private let listener: NWListener
    private let queue = DispatchQueue(label: "loopback-server")
    private let lock = NSLock()
    private var received: [Request] = []
    private let respond: (Request) -> Reply
    private(set) var port: UInt16 = 0

    init(respond: @escaping (Request) -> Reply) throws {
        self.respond = respond
        let parameters = NWParameters.tcp
        // Loopback only: nothing outside this machine can connect.
        parameters.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
        let ready = DispatchSemaphore(value: 0)
        listener.stateUpdateHandler = { state in
            if case .ready = state { ready.signal() }
        }
        listener.newConnectionHandler = { [weak self] connection in self?.serve(connection) }
        listener.start(queue: queue)
        guard ready.wait(timeout: .now() + 5) == .success, let port = listener.port?.rawValue else {
            throw ErrorInfo(code: "network", message: "loopback listener did not start")
        }
        self.port = port
    }

    deinit { listener.cancel() }

    var baseURL: String { "http://127.0.0.1:\(port)" }

    var requests: [Request] {
        lock.lock()
        defer { lock.unlock() }
        return received
    }

    private func serve(_ connection: NWConnection) {
        connection.start(queue: queue)
        read(connection, buffer: Data())
    }

    private func read(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, complete, error in
            guard let self else { return }
            var buffer = buffer
            if let data { buffer.append(data) }
            if let request = Self.parse(buffer) {
                self.lock.lock()
                self.received.append(request)
                self.lock.unlock()
                self.reply(connection, self.respond(request))
            } else if complete || error != nil {
                connection.cancel()
            } else {
                self.read(connection, buffer: buffer)
            }
        }
    }

    private static func parse(_ data: Data) -> Request? {
        guard let end = data.range(of: Data("\r\n\r\n".utf8)) else { return nil }
        let head = String(decoding: data[..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
        let parts = head.first?.split(separator: " ") ?? []
        var headers: [String: String] = [:]
        for line in head.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        let length = Int(headers["content-length"] ?? "0") ?? 0
        let body = data[end.upperBound...]
        guard body.count >= length else { return nil }
        return Request(method: parts.first.map(String.init) ?? "", path: parts.dropFirst().first.map(String.init) ?? "", headers: headers, body: String(decoding: body.prefix(length), as: UTF8.self))
    }

    private func reply(_ connection: NWConnection, _ reply: Reply) {
        switch reply {
        case .redirect(let location):
            let head = "HTTP/1.1 302 Found\r\nLocation: \(location)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            connection.send(content: Data(head.utf8), contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in connection.cancel() })
        case let .stream(status, contentType, pieces, gap):
            let head = "HTTP/1.1 \(status) OK\r\nContent-Type: \(contentType)\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n"
            connection.send(content: Data(head.utf8), completion: .contentProcessed { _ in })
            var delay = gap
            for piece in pieces {
                var chunk = Data(String(piece.count, radix: 16).utf8)
                chunk.append(Data("\r\n".utf8))
                chunk.append(piece)
                chunk.append(Data("\r\n".utf8))
                let framed = chunk
                queue.asyncAfter(deadline: .now() + delay) { connection.send(content: framed, completion: .contentProcessed { _ in }) }
                delay += gap
            }
            queue.asyncAfter(deadline: .now() + delay) {
                connection.send(content: Data("0\r\n\r\n".utf8), contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in connection.cancel() })
            }
        }
    }
}

final class LoopbackTests: XCTestCase {
    func testRealSocketsSplitInsideCharactersAndRedirectsAreNotFollowed() throws {
        let text = openAIEvents(["你好", "，世界 😀👍🏽"])
        let server = try LoopbackServer { request in
            request.path == "/v1/chat/completions"
                ? .redirect(location: "/elsewhere")
                : .stream(status: 200, contentType: "text/event-stream", pieces: byteChunks(text, size: 5), gap: 0.005)
        }
        let transport = ProviderTransport(credentials: MemoryCredentialStore(["p": "sk-loop"]))
        defer { transport.invalidate() }
        let provider = ProviderConfig(id: "p", kind: .openAICompatible, baseUrl: "\(server.baseURL)/v1", model: "m")

        let redirected = RecordingSink()
        transport.send(id: "h1", request: ProviderHttpRequest(providerId: "p", url: "\(server.baseURL)/v1/chat/completions", body: "{}"), provider: provider, sink: redirected)
        XCTAssertTrue(redirected.waitFinished())
        guard case .head(302, let headers)? = redirected.events.first else { return XCTFail("\(redirected.events)") }
        XCTAssertEqual(headers["location"], "/elsewhere")
        XCTAssertEqual(server.requests.map(\.path), ["/v1/chat/completions"], "the redirect was not followed")

        let streamed = RecordingSink()
        transport.send(id: "h2", request: ProviderHttpRequest(providerId: "p", url: "\(server.baseURL)/v1/stream", body: #"{"x":1}"#), provider: provider, sink: streamed)
        XCTAssertTrue(streamed.waitFinished())
        XCTAssertEqual(streamed.events.last, .end)
        XCTAssertEqual(streamed.text, text)
        for case .text(let piece) in streamed.events { XCTAssertFalse(piece.contains("\u{FFFD}")) }
        XCTAssertEqual(server.requests.last?.headers["authorization"], "Bearer sk-loop")
        XCTAssertEqual(server.requests.last?.body, #"{"x":1}"#)
    }

    /// Runs the built `toolery-run` against a loopback "provider". Skipped when
    /// the executable has not been built next to the test bundle.
    func testCommandLineToolRunsBundledAndAddedTools() throws {
        let products = Bundle(for: Self.self).bundleURL.deletingLastPathComponent()
        let tool = products.appendingPathComponent("toolery-run")
        try XCTSkipUnless(FileManager.default.isExecutableFile(atPath: tool.path), "toolery-run is not built; run `swift build` first")

        let server = try LoopbackServer { request in
            let pieces = request.body.contains("data:image/png;base64,") ? ["```latex\n", "E = mc^2", "\n```"] : ["你好", "，朋友。"]
            return .stream(status: 200, contentType: "text/event-stream", pieces: byteChunks(openAIEvents(pieces), size: 4), gap: 0.002)
        }
        let directory = try makeTemporaryDirectory()
        let settingsURL = directory.appendingPathComponent("settings.json")
        var settings = testSettings
        // One provider as the main window saves it; every tool uses it.
        settings.ai.providers = [ProviderConfig(id: "loop", name: "Loop", kind: .openAICompatible, baseUrl: "\(server.baseURL)/v1", model: "m")]
        try SettingsStore(url: settingsURL).save(AppSettings(ai: settings.ai))

        func run(_ arguments: [String], key: String? = "sk-cli") throws -> (status: Int32, out: String, err: String) {
            let process = Process()
            process.executableURL = tool
            process.arguments = arguments
            var environment = ["PATH": "/usr/bin:/bin"]
            if let key { environment["TOOLERY_KEY_LOOP"] = key }
            process.environment = environment
            let out = Pipe(), err = Pipe()
            process.standardOutput = out
            process.standardError = err
            try process.run()
            let outData = out.fileHandleForReading.readDataToEndOfFile()
            let errData = err.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            return (process.terminationStatus, String(decoding: outData, as: UTF8.self), String(decoding: errData, as: UTF8.self))
        }

        let ok = try run(["translate", "--text", "Hello, friend.", "--settings", settingsURL.path])
        XCTAssertEqual(ok.status, 0, ok.err)
        let state = try JSONValue.parse(ok.out)
        XCTAssertEqual(state["status"], "done")
        XCTAssertEqual(state["steps"]?["translate"]?["output"]?["text"], "你好，朋友。")
        XCTAssertEqual(server.requests.last?.headers["authorization"], "Bearer sk-cli")

        let png = directory.appendingPathComponent("formula.png")
        try makePNG(width: 3000, height: 600).write(to: png)
        let formula = try run(["formula-latex", "--image", png.path, "--settings", settingsURL.path])
        XCTAssertEqual(formula.status, 0, formula.err)
        XCTAssertEqual(try JSONValue.parse(formula.out)["steps"]?["clean"]?["output"]?["latex"], "E = mc^2")
        XCTAssertTrue(server.requests.last?.body.contains("data:image/png;base64,") == true)

        // A text tool gets a screenshot as the app gives it: recognised text with the image.
        // Translate sends the image itself (here a blank one: no text, so the image decides).
        let screenshot = try run(["translate", "--image", png.path, "--settings", settingsURL.path])
        XCTAssertEqual(screenshot.status, 0, screenshot.err)
        XCTAssertEqual(try JSONValue.parse(screenshot.out)["steps"]?["prompt"]?["output"]?["mode"], "screenshot")
        XCTAssertTrue(server.requests.last?.body.contains("data:image/png;base64,") == true)

        let noKey = try run(["translate", "--text", "Hello.", "--settings", settingsURL.path], key: nil)
        XCTAssertEqual(noKey.status, 1)
        XCTAssertTrue(noKey.err.contains("not_configured"), noKey.err)
        XCTAssertTrue(noKey.err.contains("No API key"), noKey.err)

        try FileCredentialStore(settings: settingsURL).set("sk-file", for: "loop")
        let fileKey = try run(["translate", "--text", "Hello, friend.", "--settings", settingsURL.path], key: nil)
        XCTAssertEqual(fileKey.status, 0, fileKey.err)
        XCTAssertEqual(server.requests.last?.headers["authorization"], "Bearer sk-file")

        // Without a settings file there is no provider: the run ends as not_configured.
        let noSettings = try run(["translate", "--text", "x", "--settings", directory.appendingPathComponent("missing.json").path])
        XCTAssertEqual(noSettings.status, 1)
        XCTAssertTrue(noSettings.err.contains("not_configured"), noSettings.err)
        XCTAssertTrue(noSettings.err.contains("sets up no AI provider"), noSettings.err)

        let unknown = try run(["nope", "--text", "x", "--settings", settingsURL.path])
        XCTAssertEqual(unknown.status, 2)
        XCTAssertTrue(unknown.err.contains("no tool \"nope\""), unknown.err)

        // More tools with --tools, after the bundled ones: a tool as `toolery new` writes it, and one taking a bundled id.
        let tools = directory.appendingPathComponent("more-tools")
        try write(
            #"{"api":0,"id":"echo-ai","name":"Echo AI","version":"0.1.0","input":["text"],"steps":[{"id":"answer","use":"core/llm","with":{"systemFile":"prompts/system.md","promptFile":"prompts/user.md","vars":{"text":"$input.text"}}}],"view":{"use":"core/markdown","with":{"text":"$steps.answer.text"}},"actions":["copy","close"]}"#,
            to: tools.appendingPathComponent("echo-ai/tool.json"))
        try write("You repeat things.", to: tools.appendingPathComponent("echo-ai/prompts/system.md"))
        try write("<text>{{text}}</text>", to: tools.appendingPathComponent("echo-ai/prompts/user.md"))
        try write(manifest("translate"), to: tools.appendingPathComponent("translate/tool.json"))
        let added = try run(["echo-ai", "--text", "Hello.", "--settings", settingsURL.path, "--tools", tools.path])
        XCTAssertEqual(added.status, 0, added.err)
        XCTAssertEqual(try JSONValue.parse(added.out)["steps"]?["answer"]?["output"]?["text"], "你好，朋友。")
        XCTAssertTrue(server.requests.last?.body.contains("You repeat things.") == true)

        let list = try run(["--list", "--settings", settingsURL.path, "--tools", tools.path])
        XCTAssertEqual(list.status, 0, list.err)
        XCTAssertTrue(list.out.contains("grammar-review\tEnglish grammar\tbundled"), list.out)
        XCTAssertTrue(list.out.contains("echo-ai\tEcho AI\tuser"), list.out)
        XCTAssertTrue(list.out.contains("problem\tuser/translate/tool.json\tinvalid_manifest"), list.out)
    }
}
