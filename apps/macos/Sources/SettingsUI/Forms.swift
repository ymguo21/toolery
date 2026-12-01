import Foundation
import TooleryCore

/// What can be wrong with the provider form.
enum FormProblem: Equatable {
    case nameEmpty
    case baseUrlEmpty
    case modelEmpty
}

/// The provider form. `key` empty means "keep the stored key".
struct ProviderDraft: Equatable {
    var name = ""
    var kind: ProviderKind = .openAICompatible
    var baseUrl = ""
    var model = ""
    var key = ""

    init() {}

    init(_ fields: ProviderList.Fields) {
        name = fields.name
        kind = fields.kind
        baseUrl = fields.baseUrl
        model = fields.model
    }

    var fields: ProviderList.Fields { ProviderList.Fields(name: name, kind: kind, baseUrl: baseUrl, model: model) }
    var trimmedKey: String { key.trimmingCharacters(in: .whitespacesAndNewlines) }

    func problems() -> [FormProblem] {
        func empty(_ text: String) -> Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        var problems: [FormProblem] = []
        if empty(name) { problems.append(.nameEmpty) }
        if empty(baseUrl) { problems.append(.baseUrlEmpty) }
        if empty(model) { problems.append(.modelEmpty) }
        return problems
    }

    /// A new AI provider, filled in for the kind's own service (named after it,
    /// with its address and a current model), so pasting a key is enough.
    static func suggested(_ kind: ProviderKind) -> ProviderDraft {
        var draft = ProviderDraft()
        draft.kind = kind
        draft.name = suggestedName(kind)
        draft.baseUrl = exampleBaseUrl(kind)
        draft.model = exampleModel(kind)
        return draft
    }

    /// Changes the kind. With `followSuggestion` (a provider not saved yet),
    /// fields that are empty or still hold the old kind's suggestion take the
    /// new kind's; what the user typed stays.
    mutating func switchKind(to new: ProviderKind, followSuggestion: Bool) {
        let old = kind
        kind = new
        guard followSuggestion, old != new else { return }
        func follow(_ value: inout String, _ suggestion: (ProviderKind) -> String) {
            if value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || value == suggestion(old) { value = suggestion(new) }
        }
        follow(&name, Self.suggestedName)
        follow(&baseUrl, Self.exampleBaseUrl)
        follow(&model, Self.exampleModel)
    }

    static func suggestedName(_ kind: ProviderKind) -> String {
        switch kind {
        case .openAICompatible: return "OpenAI"
        case .anthropic: return "Anthropic"
        case .gemini: return "Gemini"
        }
    }

    /// The address each kind usually has.
    static func exampleBaseUrl(_ kind: ProviderKind) -> String {
        switch kind {
        case .openAICompatible: return "https://api.openai.com/v1"
        case .anthropic: return "https://api.anthropic.com"
        case .gemini: return "https://generativelanguage.googleapis.com"
        }
    }

    /// A current fast model of each kind's own service (checked 2026-11): tools
    /// such as translation want short replies quickly.
    static func exampleModel(_ kind: ProviderKind) -> String {
        switch kind {
        case .openAICompatible: return "gpt-6-luna"
        case .anthropic: return "claude-haiku-5-5"
        case .gemini: return "gemini-3.8-flash"
        }
    }
}

/// The text of a localized manifest value: a string, or a map from language
/// tag to string. Exact tag, then same base language, then "en", then any.
func localizedText(_ value: JSONValue?, locale: String) -> String {
    switch value {
    case .string(let text)?:
        return text
    case .object(let map)?:
        let base = locale.split(separator: "-").first.map(String.init) ?? locale
        let key = map.keys.first { $0 == locale } ?? map.keys.sorted().first { $0.split(separator: "-").first.map(String.init) == base }
        if let key, case .string(let text)? = map[key] { return text }
        if case .string(let text)? = map["en"] { return text }
        for key in map.keys.sorted() { if case .string(let text)? = map[key] { return text } }
        return ""
    default:
        return ""
    }
}
