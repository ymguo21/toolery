import Foundation

/// Receives the outcome of one request. Called on the transport's own queue;
/// for one id: `head` at most once, `text` any number of times, then exactly
/// one of `end` or `fail` — and nothing at all after `cancel(id)`.
public protocol TransportSink: AnyObject {
    func transportHead(_ id: String, status: Int, headers: [String: String])
    func transportText(_ id: String, _ text: String)
    func transportEnd(_ id: String)
    /// `code` is one of the protocol's `TransportFailure` codes.
    func transportFail(_ id: String, code: String, message: String)
}

/// Sends the gateway's requests to AI providers with URLSession: origin check,
/// credentials, streaming UTF-8 decoding, first-byte and idle timeouts,
/// cancellation, no redirects.
public final class ProviderTransport: NSObject, URLSessionDataDelegate {
    /// Header names that carry credentials. The gateway never sets them; any found are removed.
    public static let credentialHeaders: Set<String> = ["authorization", "x-api-key", "x-goog-api-key", "proxy-authorization", "cookie"]

    public static let defaultFirstByteMs: Double = 60_000
    public static let defaultIdleMs: Double = 90_000

    /// The header that carries a provider's key.
    public static func credentialHeader(kind: ProviderKind, key: String) -> (name: String, value: String) {
        switch kind {
        case .anthropic: ("x-api-key", key)
        case .gemini: ("x-goog-api-key", key)
        case .openAICompatible: ("Authorization", "Bearer \(key)")
        }
    }

    private final class Pending {
        let id: String
        let sink: TransportSink
        let idleMs: Double
        var task: URLSessionDataTask?
        var decoder = UTF8StreamDecoder()
        var timer: DispatchWorkItem?
        var finished = false

        init(id: String, sink: TransportSink, idleMs: Double) {
            self.id = id
            self.sink = sink
            self.idleMs = idleMs
        }
    }

    private let credentials: CredentialStore
    private let queue = DispatchQueue(label: "dev.toolery.transport")
    private var session: URLSession!
    /// Only touched on `queue`.
    private var pending: [String: Pending] = [:]
    private var byTask: [Int: Pending] = [:]

    /// `configuration` is copied; tests pass one with a URLProtocol stub.
    public init(credentials: CredentialStore, configuration: URLSessionConfiguration = .ephemeral) {
        self.credentials = credentials
        super.init()
        let config = configuration.copy() as! URLSessionConfiguration
        // Our own timers enforce the protocol's timeouts; URLSession's are only a backstop.
        config.timeoutIntervalForRequest = 600
        config.timeoutIntervalForResource = 3600
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.waitsForConnectivity = false
        let delegateQueue = OperationQueue()
        delegateQueue.underlyingQueue = queue
        delegateQueue.maxConcurrentOperationCount = 1
        session = URLSession(configuration: config, delegate: self, delegateQueue: delegateQueue)
    }

    /// Cancels everything and releases the session. URLSession keeps its
    /// delegate (this object) alive until then, so an owner must call it.
    public func invalidate() {
        queue.async { [self] in
            for state in Array(pending.values) { finish(state) }
            session.invalidateAndCancel()
        }
    }

    /// Starts a request whose provider and origin the caller has already
    /// checked (see `CoreHost`). Returns at once; the sink hears the rest.
    /// Reading the credential (a file read) happens here, off the caller's queue.
    public func send(id: String, request: ProviderHttpRequest, provider: ProviderConfig, sink: TransportSink) {
        queue.async { [self] in
            let state = Pending(id: id, sink: sink, idleMs: request.idleTimeoutMs ?? Self.defaultIdleMs)
            pending[id] = state
            let key: String?
            do {
                key = try credentials.credential(for: provider.id)
            } catch {
                return fail(state, "not_configured", "Could not read the key for \"\(provider.id)\": \(error)")
            }
            guard let key, !key.isEmpty else {
                return fail(state, "not_configured", "No API key is stored for provider \"\(provider.id)\"")
            }
            guard let url = URL(string: request.url) else {
                return fail(state, "permission_denied", "Not a URL: \(request.url)")
            }
            var urlRequest = URLRequest(url: url)
            urlRequest.httpMethod = request.method == "GET" ? "GET" : "POST"
            for (name, value) in request.headers ?? [:] where !Self.credentialHeaders.contains(name.lowercased()) {
                urlRequest.setValue(value, forHTTPHeaderField: name)
            }
            let header = Self.credentialHeader(kind: provider.kind, key: key)
            urlRequest.setValue(header.value, forHTTPHeaderField: header.name)
            if let body = request.body, urlRequest.httpMethod == "POST" { urlRequest.httpBody = Data(body.utf8) }
            let task = session.dataTask(with: urlRequest)
            state.task = task
            byTask[task.taskIdentifier] = state
            arm(state, ms: request.timeoutMs ?? Self.defaultFirstByteMs, what: "response")
            task.resume()
        }
    }

    /// Fails a request without sending it (e.g. refused by the origin check), asynchronously like any outcome.
    public func refuse(id: String, sink: TransportSink, code: String, message: String) {
        queue.async { [self] in
            let state = Pending(id: id, sink: sink, idleMs: 0)
            pending[id] = state
            fail(state, code, message)
        }
    }

    /// Stops a request. The sink hears nothing more about it.
    public func cancel(id: String) {
        queue.async { [self] in
            guard let state = pending[id] else { return }
            finish(state)
            state.task?.cancel()
        }
    }

    /// Requests started and not yet finished. For tests and diagnostics.
    public func activeCount() -> Int { queue.sync { pending.count } }

    // MARK: - state changes (on `queue`)

    private func finish(_ state: Pending) {
        state.finished = true
        state.timer?.cancel()
        state.timer = nil
        pending[state.id] = nil
        if let task = state.task { byTask[task.taskIdentifier] = nil }
    }

    private func fail(_ state: Pending, _ code: String, _ message: String) {
        guard !state.finished else { return }
        finish(state)
        state.task?.cancel()
        state.sink.transportFail(state.id, code: code, message: message)
    }

    private func arm(_ state: Pending, ms: Double, what: String) {
        state.timer?.cancel()
        guard ms > 0, ms.isFinite else { return }
        let item = DispatchWorkItem { [weak self, weak state] in
            guard let self, let state, !state.finished else { return }
            self.fail(state, "timeout", "No \(what) within \(Int(ms)) ms")
        }
        state.timer = item
        queue.asyncAfter(deadline: .now() + ms / 1000, execute: item)
    }

    private func state(for task: URLSessionTask) -> Pending? {
        guard let state = byTask[task.taskIdentifier], !state.finished else { return nil }
        return state
    }

    // MARK: - URLSessionDataDelegate (on `queue`)

    public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let state = state(for: dataTask) else { return completionHandler(.cancel) }
        guard let http = response as? HTTPURLResponse else {
            completionHandler(.cancel)
            return fail(state, "network", "The response is not HTTP")
        }
        var headers: [String: String] = [:]
        for (name, value) in http.allHeaderFields {
            guard let name = name as? String else { continue }
            headers[name.lowercased()] = (value as? String) ?? "\(value)"
        }
        arm(state, ms: state.idleMs, what: "data")
        state.sink.transportHead(state.id, status: http.statusCode, headers: headers)
        completionHandler(.allow)
    }

    public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let state = state(for: dataTask) else { return }
        arm(state, ms: state.idleMs, what: "data")
        let text = state.decoder.decode(data)
        if !text.isEmpty { state.sink.transportText(state.id, text) }
    }

    public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let state = state(for: task) else { return }
        if let error {
            return fail(state, "network", error.localizedDescription)
        }
        let rest = state.decoder.finish()
        finish(state)
        if !rest.isEmpty { state.sink.transportText(state.id, rest) }
        state.sink.transportEnd(state.id)
    }

    /// Redirects are not followed: the 3xx reaches the gateway as it is, so a
    /// key is never sent to wherever a redirect points.
    public func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
