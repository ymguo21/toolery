import Foundation
import JavaScriptCore

/// Runs the portable core (`core.js` of packages/core) in JavaScriptCore
/// and implements its native interface, the boundary described in
/// packages/core/README.md.
///
/// Threading: one serial queue, the core queue, owns the JSContext. Every
/// call into JavaScript happens on it, and every native function the core
/// calls runs on it. The public methods of this class may be called from any
/// thread; they hop to the core queue synchronously (or run inline when
/// already on it), so they must not be called while holding a lock the core
/// queue might wait for. Answers from elsewhere (URLSession, timers, file
/// reads, actions) are sent back to the queue asynchronously, and each one
/// first checks that its id is still live, so nothing reaches the core after
/// a cancel.
public final class CoreHost {
    /// The `NATIVE_API_VERSION` of packages/core this host implements.
    public static let nativeAPIVersion = 1

    public struct Configuration {
        /// Text of core.js.
        public var coreScript: String
        /// For stack traces.
        public var coreScriptURL: URL?
        /// Current settings; called on the core queue at the start of every
        /// run and every AI call, so it must be quick (cache the file).
        public var settings: () -> HostSettings
        public var credentials: CredentialStore
        public var folders: ToolFolders
        public var images: ImageStore
        public var actions: ActionPerformer
        public var logger: CoreLogger
        public var events: CoreEventHandler?
        /// URLSession configuration for provider requests; tests pass one with a stub protocol.
        public var urlSessionConfiguration: URLSessionConfiguration
        /// Lets Safari's Web Inspector attach to the core's context (Develop menu). For debugging only.
        public var inspectable = false

        public init(
            coreScript: String,
            coreScriptURL: URL? = nil,
            settings: @escaping () -> HostSettings,
            credentials: CredentialStore,
            folders: ToolFolders = ToolFolders(),
            images: ImageStore = ImageStore(),
            actions: ActionPerformer = UnsupportedActionPerformer(),
            logger: CoreLogger = SystemLogger(),
            events: CoreEventHandler? = nil,
            urlSessionConfiguration: URLSessionConfiguration = .ephemeral
        ) {
            self.coreScript = coreScript
            self.coreScriptURL = coreScriptURL
            self.settings = settings
            self.credentials = credentials
            self.folders = folders
            self.images = images
            self.actions = actions
            self.logger = logger
            self.events = events
            self.urlSessionConfiguration = urlSessionConfiguration
        }
    }

    /// core.js and the bundled tools shipped in this package's resources
    /// (put there by scripts/bundle-resources.sh).
    public enum Bundled {
        public static var coreScriptURL: URL? { Bundle.module.url(forResource: "core", withExtension: "js", subdirectory: "Core") }
        public static var toolsDirectory: URL? { Bundle.module.url(forResource: "Tools", withExtension: nil) }

        public static func coreScript() throws -> (text: String, url: URL) {
            guard let url = coreScriptURL, let text = try? String(contentsOf: url, encoding: .utf8) else {
                throw ErrorInfo(code: "not_configured", message: "core.js is missing from the TooleryCore resources; run apps/macos/scripts/bundle-resources.sh")
            }
            return (text, url)
        }
    }

    public let configuration: Configuration
    public var folders: ToolFolders { configuration.folders }
    public var images: ImageStore { configuration.images }

    private let queue = DispatchQueue(label: "dev.toolery.core")
    private let queueKey = DispatchSpecificKey<Bool>()
    /// For file reads and image work, off the core queue.
    private let workQueue = DispatchQueue(label: "dev.toolery.core-work", qos: .userInitiated, attributes: .concurrent)

    // Everything below is touched only on the core queue.
    private var context: JSContext!
    private var core: JSValue!
    private var originChecker: OriginChecker!
    private var transport: ProviderTransport!
    private lazy var sink = Sink(host: self)
    private var timers: [String: DispatchWorkItem] = [:]
    private var liveRequests: Set<String> = []
    private var liveCalls: Set<String> = []
    private var channels: [String: ViewChannel] = [:]
    private var runObservers: [String: (String) -> Void] = [:]
    private var providerChecks: [String: (Result<ProviderCheck, ErrorInfo>) -> Void] = [:]
    private var lastException: String?
    private var disposed = false

    /// Loads core.js, checks its boundary version and creates the core.
    public init(_ configuration: Configuration) throws {
        self.configuration = configuration
        queue.setSpecific(key: queueKey, value: true)
        try onQueue { try self.boot() }
    }

    /// A host on the bundled core.js. Load tools with a `ToolLibrary`.
    public static func bundled(
        settings: @escaping () -> HostSettings,
        credentials: CredentialStore,
        actions: ActionPerformer = UnsupportedActionPerformer(),
        logger: CoreLogger = SystemLogger(),
        events: CoreEventHandler? = nil,
        urlSessionConfiguration: URLSessionConfiguration = .ephemeral
    ) throws -> CoreHost {
        let script = try Bundled.coreScript()
        return try CoreHost(Configuration(
            coreScript: script.text, coreScriptURL: script.url, settings: settings, credentials: credentials,
            actions: actions, logger: logger, events: events, urlSessionConfiguration: urlSessionConfiguration))
    }

    // MARK: - Public API (any thread)

    /// Validates the tools in the core; replaces the previous set.
    public func loadTools(_ request: LoadToolsRequest) -> LoadToolsResult {
        onQueue {
            let text = call("loadTools", [jsonText(request)])?.toString() ?? ""
            if let result = try? decodeJSON(LoadToolsResult.self, from: text) { return result }
            return LoadToolsResult(tools: [], problems: [LoadProblem(file: "(core)", code: "invalid_manifest", message: "loadTools returned \(text)")])
        }
    }

    /// What the core makes of `candidate` loaded after the tools of
    /// `request`, without keeping it: the tools of `request` are loaded again
    /// before anything else can reach the core.
    public func tryTools(_ request: LoadToolsRequest, adding candidate: ManifestSource) -> LoadToolsResult {
        onQueue {
            let trial = loadTools(LoadToolsRequest(tools: request.tools + [candidate]))
            _ = loadTools(request)
            return trial
        }
    }

    /// Starts a tool in a new session and returns the run id. With `view`,
    /// the session shows in that panel: pass `request.view` too.
    public func start(_ request: StartRequest, view: ViewChannel? = nil) throws -> String {
        try onQueue {
            if let view { channels[request.sessionId] = view }
            struct Started: Decodable { let runId: String }
            let text = call("start", [jsonText(request)])?.toString() ?? ""
            do {
                return try decodeJSON(CoreResult<Started>.self, from: text).get().runId
            } catch {
                if view != nil { channels[request.sessionId] = nil }
                throw (error as? ErrorInfo) ?? ErrorInfo(code: "unknown", message: "start returned \(text)")
            }
        }
    }

    /// Stops the session's current run; the session stays open.
    public func cancel(session: String) { onQueue { _ = call("cancel", [session]) } }

    /// Closes a session: cancels its run, forgets its view and its messages.
    /// Call it whenever a panel goes away and after a headless run ended.
    public func close(session: String) {
        onQueue {
            _ = call("close", [session])
            channels[session] = nil
            runObservers[session] = nil
        }
    }

    /// Starts the session's pipeline again (a native parameter control changed).
    public func rerun(session: String, text: String? = nil, params: [String: JSONValue]? = nil) throws -> String {
        try onQueue {
            var change: [String: JSONValue] = [:]
            if let text { change["text"] = .string(text) }
            if let params { change["params"] = .object(params) }
            struct Started: Decodable { let runId: String }
            let result = call("rerun", [session, JSONValue.object(change).jsonText])?.toString() ?? ""
            return try decodeJSON(CoreResult<Started>.self, from: result).get().runId
        }
    }

    /// The user invoked a command of the session's view on the native toolbar.
    public func command(session: String, id: String) { onQueue { _ = call("command", [session, id]) } }

    /// The user typed a follow-up instruction in the panel's input bar.
    /// Throws the core's `ErrorInfo` ("bad_request") when it is refused: the
    /// tool has no follow-up, no run of the session has ended "done" since
    /// the last rerun, or the instruction is empty after trimming.
    public func followUp(session: String, instruction: String) throws {
        try onQueue {
            struct Accepted: Decodable {}
            let text = call("followUp", [session, instruction])?.toString() ?? ""
            do {
                _ = try decodeJSON(CoreResult<Accepted>.self, from: text).get()
            } catch {
                throw (error as? ErrorInfo) ?? ErrorInfo(code: "unknown", message: "followUp returned \(text)")
            }
        }
    }

    /// The user pressed the undo control beside the input bar: the previous
    /// version of the result becomes the session's run again. Throws the
    /// core's `ErrorInfo` ("bad_request") when refused: a follow-up is in
    /// flight, or there is nothing to go back to.
    public func followUpUndo(session: String) throws {
        try onQueue {
            struct Accepted: Decodable {}
            let text = call("followUpUndo", [session])?.toString() ?? ""
            do {
                _ = try decodeJSON(CoreResult<Accepted>.self, from: text).get()
            } catch {
                throw (error as? ErrorInfo) ?? ErrorInfo(code: "unknown", message: "followUpUndo returned \(text)")
            }
        }
    }

    /// A message from the session's page (`ViewToRuntimeMessage` JSON). May
    /// arrive before `start`; the core holds it.
    public func viewMessage(session: String, json: String) {
        // Asynchronous: called from WKWebView's message handler on the main
        // thread, which must never wait for the core.
        queue.async { [self] in _ = call("viewMessage", [session, json]) }
    }

    public func setNativeToolbar(session: String, enabled: Bool) { onQueue { _ = call("setNativeToolbar", [session, enabled]) } }

    /// The system appearance, the interface language or a display setting
    /// (text size, revision marks, palette) changed; open panels follow at once.
    public func setAppearance(theme: Theme? = nil, locale: String? = nil, textSize: String? = nil, markRevisions: Bool? = nil, palette: String? = nil) {
        var change: [String: JSONValue] = [:]
        if let theme { change["theme"] = .string(theme.rawValue) }
        if let locale { change["locale"] = .string(locale) }
        if let textSize { change["textSize"] = .string(textSize) }
        if let markRevisions { change["markRevisions"] = .bool(markRevisions) }
        if let palette { change["palette"] = .string(palette) }
        onQueue { _ = call("setAppearance", [JSONValue.object(change).jsonText]) }
    }

    /// The current run's `PipelineState`, or nil for an unknown session.
    public func state(session: String) -> JSONValue? {
        onQueue {
            guard let text = call("sessionState", [session])?.toString(), let value = try? JSONValue.parse(text), value != .null else { return nil }
            return value
        }
    }

    /// The origin the core derives from a base URL, or an error for an unusable one.
    public func providerOrigin(_ baseUrl: String) throws -> String {
        try onQueue { try originChecker.providerOrigin(baseUrl) }
    }

    /// Checks that the provider `providerId` of the current settings answers:
    /// sends its model one short message. `completion` is called once, on the
    /// core queue; with `cancelled` when the host shuts down first.
    public func checkProvider(_ providerId: String, completion: @escaping (Result<ProviderCheck, ErrorInfo>) -> Void) {
        onQueue {
            guard !disposed else { return completion(.failure(ErrorInfo(code: "cancelled", message: "The core has shut down"))) }
            let id = "check-\(UUID().uuidString)"
            providerChecks[id] = completion
            call("checkProvider", [id, providerId])
        }
    }

    /// Runs a tool without a view and waits for the end. Not on the core queue.
    public func runHeadless(toolId: String, input: PipelineInput, params: [String: JSONValue]? = nil, timeout: TimeInterval = 300) throws -> JSONValue {
        precondition(DispatchQueue.getSpecific(key: queueKey) == nil, "runHeadless would block the core queue")
        let session = "headless-\(UUID().uuidString)"
        let done = DispatchSemaphore(value: 0)
        var final: String?
        onQueue {
            runObservers[session] = { state in
                final = state
                done.signal()
            }
        }
        defer { close(session: session) }
        do {
            _ = try start(StartRequest(sessionId: session, toolId: toolId, input: input, params: params))
        } catch {
            onQueue { runObservers[session] = nil }
            throw error
        }
        guard done.wait(timeout: .now() + timeout) == .success else {
            cancel(session: session)
            throw ErrorInfo(code: "timeout", message: "The run did not end within \(Int(timeout)) s")
        }
        let text = onQueue { final } ?? "null"
        return try JSONValue.parse(text)
    }

    /// Cancels everything and releases the network session. The host is useless afterwards.
    public func shutdown() {
        onQueue {
            guard !disposed else { return }
            _ = call("dispose", [])
            disposed = true
            for timer in timers.values { timer.cancel() }
            timers.removeAll()
            liveRequests.removeAll()
            liveCalls.removeAll()
            channels.removeAll()
            runObservers.removeAll()
            let checks = providerChecks.values
            providerChecks.removeAll()
            for completion in checks { completion(.failure(ErrorInfo(code: "cancelled", message: "The core has shut down"))) }
            transport.invalidate()
        }
    }

    /// Outstanding timers, requests and calls. For tests.
    public func outstanding() -> (timers: Int, requests: Int, calls: Int) {
        onQueue { (timers.count, liveRequests.count, liveCalls.count) }
    }

    // MARK: - Boot (core queue)

    private func boot() throws {
        guard let machine = JSVirtualMachine(), let context = JSContext(virtualMachine: machine) else {
            throw ErrorInfo(code: "unknown", message: "Could not create a JavaScript context")
        }
        context.name = "Toolery core"
        // Set explicitly: a debug build is otherwise inspectable by default, and
        // JavaScriptCore prints a notice about it to standard error.
        context.isInspectable = configuration.inspectable
        context.exceptionHandler = { [weak self] _, exception in
            let text = exception?.toString() ?? "unknown exception"
            let stack = exception?.objectForKeyedSubscript("stack")?.toString() ?? ""
            self?.lastException = text
            self?.configuration.logger.log(.error, "JavaScript exception: \(text)", dataJSON: stack.isEmpty || stack == "undefined" ? "" : JSONValue.string(stack).jsonText)
        }
        self.context = context
        lastException = nil
        context.evaluateScript(configuration.coreScript, withSourceURL: configuration.coreScriptURL)
        // Take the reference now, before any tool code can run in this context.
        guard lastException == nil, let global = context.objectForKeyedSubscript("tooleryCore"), global.isObject else {
            throw ErrorInfo(code: "unknown", message: "core.js did not load: \(lastException ?? "tooleryCore is missing")")
        }
        let version = global.objectForKeyedSubscript("nativeApiVersion")?.toInt32() ?? 0
        guard version == Self.nativeAPIVersion else {
            throw ErrorInfo(code: "unknown", message: "core.js implements native API version \(version), this host \(Self.nativeAPIVersion)")
        }
        originChecker = try OriginChecker(coreScript: configuration.coreScript, sourceURL: configuration.coreScriptURL)
        transport = ProviderTransport(credentials: configuration.credentials, configuration: configuration.urlSessionConfiguration)
        let native = try makeNative(in: context)
        guard let core = global.invokeMethod("createCore", withArguments: [native]), core.isObject, lastException == nil else {
            throw ErrorInfo(code: "unknown", message: "createCore failed: \(lastException ?? "no core")")
        }
        self.core = core
    }

    // MARK: - Calling into JS (core queue)

    @discardableResult
    private func call(_ method: String, _ arguments: [Any]) -> JSValue? {
        guard !disposed, let core else { return nil }
        return core.invokeMethod(method, withArguments: arguments)
    }

    private func onQueue<T>(_ body: () throws -> T) rethrows -> T {
        if DispatchQueue.getSpecific(key: queueKey) == true { return try body() }
        return try queue.sync(execute: body)
    }

    /// Hops back to the core queue to answer call `id`, if it is still waited for.
    private func answer(_ id: String, _ body: @escaping () -> Void) {
        queue.async { [self] in
            guard liveCalls.remove(id) != nil else { return }
            body()
        }
    }

    // MARK: - NativeHost (core queue)

    private func makeNative(in context: JSContext) throws -> JSValue {
        guard let native = JSValue(newObjectIn: context) else { throw ErrorInfo(code: "unknown", message: "Could not create the native object") }
        func set(_ name: String, _ block: Any) { native.setObject(block, forKeyedSubscript: name as NSString) }

        // Blocks hold the host weakly: host → context → JS heap → block → host would be a cycle.
        let settings: @convention(block) () -> String = { [weak self] in
            guard let self else { return "{}" }
            return jsonText(self.configuration.settings())
        }
        let now: @convention(block) () -> Double = { ProcessInfo.processInfo.systemUptime * 1000 }
        let log: @convention(block) (String, String, String) -> Void = { [weak self] level, message, data in
            self?.configuration.logger.log(LogLevel(rawValue: level) ?? .info, message, dataJSON: data)
        }
        let startTimer: @convention(block) (String, Double) -> Void = { [weak self] id, delay in self?.startTimer(id, delay) }
        let cancelTimer: @convention(block) (String) -> Void = { [weak self] id in self?.timers.removeValue(forKey: id)?.cancel() }
        let httpSend: @convention(block) (String, String) -> Void = { [weak self] id, json in self?.httpSend(id, json) }
        let httpCancel: @convention(block) (String) -> Void = { [weak self] id in
            guard let self, self.liveRequests.remove(id) != nil else { return }
            self.transport.cancel(id: id)
        }
        let readText: @convention(block) (String, String, String) -> Void = { [weak self] id, folder, path in self?.readText(id, folder, path) }
        let imageData: @convention(block) (String, String, String) -> Void = { [weak self] id, image, options in self?.imageData(id, image, options) }
        let performAction: @convention(block) (String, String, String, String) -> Void = { [weak self] id, action, payload, context in
            self?.performAction(id, action, payload, context)
        }
        let postToView: @convention(block) (String, String) -> Void = { [weak self] session, json in self?.channels[session]?.deliver(json) }
        let viewResized: @convention(block) (String, Double) -> Void = { [weak self] session, height in self?.channels[session]?.resized(height) }
        let viewCommandsChanged: @convention(block) (String, String) -> Void = { [weak self] session, json in self?.channels[session]?.toolbarChanged(json) }
        let followUpChanged: @convention(block) (String, String) -> Void = { [weak self] session, json in self?.channels[session]?.followUpChanged(json) }
        let runEnded: @convention(block) (String, String) -> Void = { [weak self] session, state in
            guard let self else { return }
            self.configuration.events?.runEnded(session: session, stateJSON: state)
            self.runObservers.removeValue(forKey: session)?(state)
        }
        let reportError: @convention(block) (String, String) -> Void = { [weak self] session, error in
            self?.configuration.events?.reportError(session: session, errorJSON: error)
        }
        let providerChecked: @convention(block) (String, String) -> Void = { [weak self] id, json in
            guard let completion = self?.providerChecks.removeValue(forKey: id) else { return }
            do {
                completion(.success(try decodeJSON(CoreResult<ProviderCheck>.self, from: json).get()))
            } catch {
                completion(.failure((error as? ErrorInfo) ?? ErrorInfo(code: "unknown", message: "providerChecked sent \(json)")))
            }
        }
        // Step scripts are evaluated through this so their stack traces carry
        // a file name and line: JavaScriptCore ignores `//# sourceURL` in eval code.
        let evaluateScript: @convention(block) (String, String) -> JSValue? = { source, url in
            JSContext.current()?.evaluateScript(source, withSourceURL: URL(string: url))
        }

        set("settings", settings)
        set("now", now)
        set("log", log)
        set("startTimer", startTimer)
        set("cancelTimer", cancelTimer)
        set("httpSend", httpSend)
        set("httpCancel", httpCancel)
        set("readText", readText)
        set("imageData", imageData)
        set("performAction", performAction)
        set("postToView", postToView)
        set("viewResized", viewResized)
        set("viewCommandsChanged", viewCommandsChanged)
        set("followUpChanged", followUpChanged)
        set("runEnded", runEnded)
        set("reportError", reportError)
        set("providerChecked", providerChecked)
        set("evaluateScript", evaluateScript)
        return native
    }

    private func startTimer(_ id: String, _ delay: Double) {
        let item = DispatchWorkItem { [weak self] in
            guard let self, self.timers.removeValue(forKey: id) != nil else { return }
            self.call("timerFired", [id])
        }
        timers[id]?.cancel()
        timers[id] = item
        // asyncAfter, even for 0: the contract says never before startTimer returned.
        queue.asyncAfter(deadline: .now() + max(0, delay.isFinite ? delay : 0) / 1000, execute: item)
    }

    private func httpSend(_ id: String, _ json: String) {
        liveRequests.insert(id)
        let request: ProviderHttpRequest
        do {
            request = try decodeJSON(ProviderHttpRequest.self, from: json)
        } catch {
            return transport.refuse(id: id, sink: sink, code: "network", message: "Malformed request from the core: \(error)")
        }
        guard let provider = configuration.settings().provider(request.providerId) else {
            return transport.refuse(id: id, sink: sink, code: "not_configured", message: "No provider \"\(request.providerId)\" in settings")
        }
        guard originChecker.allows(request.url, baseUrl: provider.baseUrl) else {
            let origin = (try? originChecker.providerOrigin(provider.baseUrl)) ?? "(unusable base URL)"
            return transport.refuse(
                id: id, sink: sink, code: "permission_denied",
                message: "Refusing to send the key of \"\(provider.id)\" to \(Self.originForDisplay(request.url)); its origin is \(origin)")
        }
        transport.send(id: id, request: request, provider: provider, sink: sink)
    }

    private static func originForDisplay(_ url: String) -> String {
        guard let components = URLComponents(string: url), let scheme = components.scheme, let host = components.host else { return "an unusable URL" }
        return "\(scheme)://\(host)\(components.port.map { ":\($0)" } ?? "")"
    }

    private func readText(_ id: String, _ folder: String, _ path: String) {
        liveCalls.insert(id)
        let folders = configuration.folders
        workQueue.async { [weak self] in
            let result = Result { try folders.readText(folder, path) }
            self?.answer(id) { [weak self] in
                switch result {
                case .success(let text): self?.call("resolveText", [id, text])
                case .failure(let error): self?.call("rejectCall", [id, Self.errorJSON(error)])
                }
            }
        }
    }

    private func imageData(_ id: String, _ imageJSON: String, _ optionsJSON: String) {
        liveCalls.insert(id)
        let images = configuration.images
        workQueue.async { [weak self] in
            let result = Result { () throws -> String in
                let ref = try decodeJSON(ImageRef.self, from: imageJSON)
                let options = (try? decodeJSON(ImageDataOptions.self, from: optionsJSON)) ?? ImageDataOptions()
                return jsonText(try images.data(for: ref, options: options))
            }
            self?.answer(id) { [weak self] in
                switch result {
                case .success(let json): self?.call("resolveCall", [id, json])
                case .failure(let error): self?.call("rejectCall", [id, Self.errorJSON(error)])
                }
            }
        }
    }

    private func performAction(_ id: String, _ action: String, _ payloadJSON: String, _ contextJSON: String) {
        liveCalls.insert(id)
        let payload = (try? JSONValue.parse(payloadJSON)) ?? .object([:])
        guard let context = try? decodeJSON(ActionContext.self, from: contextJSON) else {
            return answer(id) { [weak self] in self?.call("rejectCall", [id, Self.errorJSON(ErrorInfo(code: "bad_request", message: "Malformed action context"))]) }
        }
        configuration.actions.perform(action, payload: payload, context: context) { [weak self] result in
            self?.answer(id) { [weak self] in
                switch result {
                case .success(let json): self?.call("resolveCall", [id, json])
                case .failure(let error): self?.call("rejectCall", [id, error.json])
                }
            }
        }
    }

    private static func errorJSON(_ error: Error) -> String {
        ((error as? ErrorInfo) ?? ErrorInfo(code: "unknown", message: "\(error)")).json
    }

    /// Forwards transport events to the core queue, dropping those for requests the core no longer waits for.
    private final class Sink: TransportSink {
        weak var host: CoreHost?

        init(host: CoreHost) { self.host = host }

        private func deliver(_ id: String, final: Bool, _ body: @escaping (CoreHost) -> Void) {
            guard let host else { return }
            host.queue.async { [weak host] in
                guard let host, host.liveRequests.contains(id) else { return }
                if final { host.liveRequests.remove(id) }
                body(host)
            }
        }

        func transportHead(_ id: String, status: Int, headers: [String: String]) {
            let json = jsonText(headers)
            deliver(id, final: false) { $0.call("httpHead", [id, status, json]) }
        }

        func transportText(_ id: String, _ text: String) {
            deliver(id, final: false) { $0.call("httpText", [id, text]) }
        }

        func transportEnd(_ id: String) {
            deliver(id, final: true) { $0.call("httpEnd", [id]) }
        }

        func transportFail(_ id: String, code: String, message: String) {
            deliver(id, final: true) { $0.call("httpFail", [id, code, message]) }
        }
    }
}
