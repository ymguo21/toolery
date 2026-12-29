import Foundation

// Swift mirrors of the JSON shapes that cross the boundary. The TypeScript
// definitions are the source of truth: packages/protocol/src (HostSettings,
// PipelineInput, ErrorInfo, …) and packages/core/src/native.ts (the
// boundary's own shapes). Fields the Swift side never reads stay JSONValue.

// MARK: - Errors

/// `ErrorInfo` of the protocol: what every failure looks like on both sides.
public struct ErrorInfo: Codable, Equatable, Error, Sendable, CustomStringConvertible {
    /// One of the protocol's `ErrorCode` values ("network", "permission_denied", …).
    public var code: String
    public var message: String
    public var step: String?
    public var status: Int?
    public var provider: String?
    public var retryable: Bool?
    public var detail: JSONValue?

    public init(code: String, message: String, step: String? = nil, status: Int? = nil, provider: String? = nil) {
        self.code = code
        self.message = message
        self.step = step
        self.status = status
        self.provider = provider
    }

    public var description: String { "\(code): \(message)" }

    var json: String { jsonText(self) }
}

/// A `Result<…>` the core returned: `{ ok: true, … }` or `{ ok: false, error }`.
struct CoreResult<Value: Decodable>: Decodable {
    let value: Value?
    let error: ErrorInfo?

    private enum Keys: String, CodingKey { case ok, error }

    init(from decoder: Decoder) throws {
        let keyed = try decoder.container(keyedBy: Keys.self)
        if try keyed.decode(Bool.self, forKey: .ok) {
            value = try Value(from: decoder)
            error = nil
        } else {
            value = nil
            error = try keyed.decode(ErrorInfo.self, forKey: .error)
        }
    }

    func get() throws -> Value {
        if let value { return value }
        throw error ?? ErrorInfo(code: "unknown", message: "The core returned neither a value nor an error")
    }
}

// MARK: - Settings

public enum ProviderKind: String, Codable, Sendable {
    case openAICompatible = "openai-compatible"
    case anthropic
    case gemini
}

/// `ProviderConfig`: one AI the user has set up. No secrets: the key for
/// `id` lives in the credential store.
public struct ProviderConfig: Codable, Equatable, Sendable {
    /// Stable, e.g. "ai-1a2b3c4d"; also the key under which the credential is stored.
    public var id: String
    /// What the user calls it. Display only.
    public var name: String?
    public var kind: ProviderKind
    /// As the user typed it. Never parse it in Swift; see `OriginChecker`.
    public var baseUrl: String
    /// Model id as the provider knows it.
    public var model: String
    public var headers: [String: String]?
    /// Defaults the gateway applies when a request does not set them.
    public var temperature: Double?
    public var maxTokens: Int?

    public init(
        id: String, name: String? = nil, kind: ProviderKind, baseUrl: String, model: String,
        headers: [String: String]? = nil, temperature: Double? = nil, maxTokens: Int? = nil
    ) {
        self.id = id
        self.name = name
        self.kind = kind
        self.baseUrl = baseUrl
        self.model = model
        self.headers = headers
        self.temperature = temperature
        self.maxTokens = maxTokens
    }
}

/// `AiConfig`.
public struct AiConfig: Codable, Equatable, Sendable {
    /// In the order the user sees them; a tool without a choice uses the first.
    public var providers: [ProviderConfig]

    public init(providers: [ProviderConfig] = []) {
        self.providers = providers
    }
}

public struct UserLanguages: Codable, Equatable, Sendable {
    /// BCP 47.
    public var primary: String
    public var secondary: String

    public init(primary: String, secondary: String) {
        self.primary = primary
        self.secondary = secondary
    }
}

public enum Theme: String, Codable, Sendable {
    case light, dark
}

/// `HostSettings` of the protocol, exactly as the core reads it. Made from
/// the settings file by `CoreSettings.make`.
public struct HostSettings: Codable, Equatable, Sendable {
    public var ai: AiConfig
    /// The system's languages (`CoreSettings.languages`).
    public var languages: UserLanguages
    /// BCP 47 tag of the interface language.
    public var locale: String
    public var theme: Theme
    /// Per tool, parameter values the user changed.
    public var toolParams: [String: [String: JSONValue]]
    /// Per tool, the id of the provider its AI calls go to. The core uses the
    /// first provider for a tool that is not listed or names an unknown one.
    public var toolProviders: [String: String]

    public init(
        ai: AiConfig = AiConfig(),
        languages: UserLanguages = UserLanguages(primary: "en", secondary: "zh-Hans"),
        locale: String = "en",
        theme: Theme = .light,
        toolParams: [String: [String: JSONValue]] = [:],
        toolProviders: [String: String] = [:]
    ) {
        self.ai = ai
        self.languages = languages
        self.locale = locale
        self.theme = theme
        self.toolParams = toolParams
        self.toolProviders = toolProviders
    }

    public func provider(_ id: String) -> ProviderConfig? {
        ai.providers.first { $0.id == id }
    }
}

/// `ProviderCheck` (packages/core/src/native.ts): a provider answered `CoreHost.checkProvider`.
public struct ProviderCheck: Codable, Equatable, Sendable {
    /// Provider id and model id that served the request.
    public var provider: String
    public var model: String
    /// From sending the request to the complete answer.
    public var latencyMs: Double
    /// The answer; any answer counts.
    public var text: String

    public init(provider: String, model: String, latencyMs: Double, text: String) {
        self.provider = provider
        self.model = model
        self.latencyMs = latencyMs
        self.text = text
    }
}

// MARK: - Input

/// `ImageRef`: a handle to an image the host holds (see `ImageStore`).
public struct ImageRef: Codable, Equatable, Hashable, Sendable {
    public var id: String
    public var mime: String
    public var width: Int
    public var height: Int

    public init(id: String, mime: String, width: Int, height: Int) {
        self.id = id
        self.mime = mime
        self.width = width
        self.height = height
    }
}

public enum InputSource: String, Codable, Sendable {
    case selection, screenshot, typed, file
}

public struct AppInfo: Codable, Equatable, Sendable {
    public var bundleId: String?
    public var name: String?

    public init(bundleId: String? = nil, name: String? = nil) {
        self.bundleId = bundleId
        self.name = name
    }
}

/// `PipelineInput`. OCR results travel as JSON (`TextInput.ocr`).
public enum PipelineInput: Encodable, Equatable, Sendable {
    case text(String, source: InputSource, app: AppInfo? = nil, ocr: JSONValue? = nil, image: ImageRef? = nil)
    case image(ImageRef, source: InputSource, app: AppInfo? = nil)

    private enum Keys: String, CodingKey { case kind, text, source, app, ocr, image }

    public func encode(to encoder: Encoder) throws {
        var keyed = encoder.container(keyedBy: Keys.self)
        switch self {
        case let .text(text, source, app, ocr, image):
            try keyed.encode("text", forKey: .kind)
            try keyed.encode(text, forKey: .text)
            try keyed.encode(source, forKey: .source)
            try keyed.encodeIfPresent(app, forKey: .app)
            try keyed.encodeIfPresent(ocr, forKey: .ocr)
            try keyed.encodeIfPresent(image, forKey: .image)
        case let .image(image, source, app):
            try keyed.encode("image", forKey: .kind)
            try keyed.encode(image, forKey: .image)
            try keyed.encode(source, forKey: .source)
            try keyed.encodeIfPresent(app, forKey: .app)
        }
    }
}

// MARK: - Boundary shapes (packages/core/src/native.ts)

/// `ManifestSource`.
public struct ManifestSource: Codable, Equatable, Sendable {
    /// Folder handle; `ToolFolders` maps it back to a directory.
    public var folder: String
    /// For problem reports.
    public var file: String
    public var text: String

    public init(folder: String, file: String, text: String) {
        self.folder = folder
        self.file = file
        self.text = text
    }
}

/// `LoadToolsRequest`.
public struct LoadToolsRequest: Codable, Equatable, Sendable {
    /// In order: a tool whose id an earlier one has is rejected.
    public var tools: [ManifestSource]

    public init(tools: [ManifestSource]) {
        self.tools = tools
    }
}

/// `LoadProblem`.
public struct LoadProblem: Codable, Equatable, Sendable, CustomStringConvertible {
    public var file: String
    /// "invalid_manifest".
    public var code: String
    public var message: String
    public var toolId: String?

    public init(file: String, code: String, message: String, toolId: String? = nil) {
        self.file = file
        self.code = code
        self.message = message
        self.toolId = toolId
    }

    public var description: String { "\(file): \(message)" }
}

/// `ToolSummary`: what the host needs to list a tool and show its view.
public struct ToolSummary: Codable, Equatable, Sendable {
    public var id: String
    public var name: JSONValue
    /// `name` in the interface language of the settings at load time.
    public var displayName: String
    public var description: JSONValue?
    public var version: String
    /// The folder handle the tool was loaded from (see `ToolFolders`).
    public var folder: String
    public var input: [String]
    /// Which entry picking the tool in the panel stands for: "hotkey" (the
    /// selection) or "screenshot" (a region screenshot first).
    public var panel: String
    public var params: [String: JSONValue]
    /// The names of `params` in declaration order (a decoded object keeps none).
    public var paramOrder: [String]
    public var actions: [String]
    public var view: ViewRef
    /// Every "./" path the manifest names (its steps and its view page),
    /// each once: the files that must exist in `folder`.
    public var files: [String]
    public var icon: Icon?
    /// The manifest's `followUp`, or nil for a tool without one (the core
    /// sends `null`; older cores leave the key out).
    public var followUp: FollowUp?

    /// `ToolSummary.followUp`: the user can keep working on a finished result
    /// by typing below it, a question or a change to make (the tool decides
    /// which, per message).
    public struct FollowUp: Codable, Equatable, Sendable {
        /// The id of the step that gets the instruction.
        public var step: String
        /// The hint for the input field, in the interface language of the settings at load time.
        public var placeholder: String?

        public init(step: String, placeholder: String? = nil) {
            self.step = step
            self.placeholder = placeholder
        }
    }

    public struct ViewRef: Codable, Equatable, Sendable {
        /// "core/<name>" for a core view, otherwise "./<path>" of the tool's own page in `folder`.
        public var use: String
    }

    /// `ToolIcon`: the symbol the tool asks for, and a tint for hosts that draw one.
    public struct Icon: Codable, Equatable, Sendable {
        /// An SF Symbols name.
        public var symbol: String
        /// "blue", "green", "purple", "orange", "red", "pink", "teal", "yellow" or "gray"; nil for the default.
        public var color: String?
    }
}

/// `LoadToolsResult`.
public struct LoadToolsResult: Codable, Equatable, Sendable {
    public var tools: [ToolSummary]
    public var problems: [LoadProblem]

    public init(tools: [ToolSummary], problems: [LoadProblem]) {
        self.tools = tools
        self.problems = problems
    }
}

/// `FollowUpState` (packages/protocol/src/view.ts), as far as the app needs
/// it for the input bar: what `followUpChanged` passes. The completed
/// messages are only counted; their content is the view's to show.
public struct FollowUpState: Decodable, Equatable, Sendable {
    /// The manifest's placeholder in the interface language, or nil.
    public var placeholder: String?
    /// A follow-up would be accepted now.
    public var available: Bool
    /// How many messages have completed (answers and revisions).
    public var turnCount: Int
    /// The message in progress, or the last one that failed or was stopped.
    public var pending: Pending?
    /// How many times the user can undo now (0 to 5; one more while a failed or stopped revision is shown).
    public var undoable: Int

    public struct Pending: Decodable, Equatable, Sendable {
        public var instruction: String
        /// "running" or "error".
        public var status: String
        /// "answer" or "revision"; nil until the tool has said which it is.
        public var kind: String?
        /// The code of the error of a failed message; "cancelled" when it was stopped.
        public var errorCode: String?

        public var isRunning: Bool { status == "running" }

        public init(instruction: String, status: String, kind: String? = nil, errorCode: String? = nil) {
            self.instruction = instruction
            self.status = status
            self.kind = kind
            self.errorCode = errorCode
        }

        private enum Keys: String, CodingKey { case instruction, status, kind, error }
        private struct Failure: Decodable { let code: String? }

        public init(from decoder: Decoder) throws {
            let keyed = try decoder.container(keyedBy: Keys.self)
            instruction = try keyed.decode(String.self, forKey: .instruction)
            status = try keyed.decode(String.self, forKey: .status)
            kind = try keyed.decodeIfPresent(String.self, forKey: .kind)
            errorCode = try keyed.decodeIfPresent(Failure.self, forKey: .error)?.code
        }
    }

    public init(placeholder: String? = nil, available: Bool, turnCount: Int = 0, pending: Pending? = nil, undoable: Int = 0) {
        self.placeholder = placeholder
        self.available = available
        self.turnCount = turnCount
        self.pending = pending
        self.undoable = undoable
    }

    private enum Keys: String, CodingKey { case placeholder, available, turns, pending, undoable }

    public init(from decoder: Decoder) throws {
        let keyed = try decoder.container(keyedBy: Keys.self)
        placeholder = try keyed.decodeIfPresent(String.self, forKey: .placeholder)
        available = try keyed.decode(Bool.self, forKey: .available)
        turnCount = try keyed.decodeIfPresent([JSONValue].self, forKey: .turns)?.count ?? 0
        pending = try keyed.decodeIfPresent(Pending.self, forKey: .pending)
        undoable = try keyed.decodeIfPresent(Int.self, forKey: .undoable) ?? 0
    }

    /// Parses the JSON of `NativeHost.followUpChanged`; nil when it is not a follow-up state.
    public static func parse(_ json: String) -> FollowUpState? {
        try? decodeJSON(FollowUpState.self, from: json)
    }
}

/// `StartRequest`.
public struct StartRequest: Encodable, Sendable {
    public var sessionId: String
    public var toolId: String
    public var input: PipelineInput
    public var params: [String: JSONValue]?
    /// Present when a panel shows the run.
    public var view: ViewOptions?

    public struct ViewOptions: Codable, Equatable, Sendable {
        public var nativeToolbar: Bool

        public init(nativeToolbar: Bool) { self.nativeToolbar = nativeToolbar }
    }

    public init(sessionId: String, toolId: String, input: PipelineInput, params: [String: JSONValue]? = nil, view: ViewOptions? = nil) {
        self.sessionId = sessionId
        self.toolId = toolId
        self.input = input
        self.params = params
        self.view = view
    }
}

/// `ActionContext`: what `performAction` receives besides the payload.
public struct ActionContext: Codable, Equatable, Sendable {
    public var sessionId: String
    public var runId: String
    public var toolId: String
}

/// `ImageDataOptions`.
public struct ImageDataOptions: Codable, Equatable, Sendable {
    /// Longest edge in pixels after resizing.
    public var maxEdge: Int?
    /// "png" or "jpeg".
    public var format: String?
    /// 0…1, for jpeg.
    public var quality: Double?

    public init(maxEdge: Int? = nil, format: String? = nil, quality: Double? = nil) {
        self.maxEdge = maxEdge
        self.format = format
        self.quality = quality
    }
}

/// `ImageData`.
public struct ImageDataResult: Codable, Equatable, Sendable {
    public var base64: String
    public var mime: String
    public var width: Int
    public var height: Int
}

/// `ProviderHttpRequest`.
public struct ProviderHttpRequest: Codable, Equatable, Sendable {
    public var providerId: String
    public var url: String
    /// "GET" or "POST".
    public var method: String
    public var headers: [String: String]?
    public var body: String?
    /// Time allowed until the response head arrives.
    public var timeoutMs: Double?
    /// Time allowed between two chunks once the body has started.
    public var idleTimeoutMs: Double?

    public init(providerId: String, url: String, method: String = "POST", headers: [String: String]? = nil, body: String? = nil, timeoutMs: Double? = nil, idleTimeoutMs: Double? = nil) {
        self.providerId = providerId
        self.url = url
        self.method = method
        self.headers = headers
        self.body = body
        self.timeoutMs = timeoutMs
        self.idleTimeoutMs = idleTimeoutMs
    }
}
