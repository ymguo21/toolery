import Foundation

/// What the app stores in the settings file, edited by the main window (or
/// by hand). The core gets `HostSettings`, made from it by `CoreSettings.make`;
/// the languages and the theme come from the system, not from the file.
public struct AppSettings: Codable, Equatable, Sendable {
    /// The AI providers, in the order the main window lists them.
    public var ai: AiConfig
    /// The interface language the user chose: "auto" (follow the system),
    /// "zh-Hans" or "en"; anything else counts as "auto".
    public var locale: String
    /// Per tool, parameter values that differ from the manifest's defaults.
    public var toolParams: [String: [String: JSONValue]]
    /// Per tool, the id of the provider it uses. A tool without an entry, or
    /// with an id that no longer exists, uses the first provider.
    public var toolProviders: [String: String]

    public init(
        ai: AiConfig = AiConfig(),
        locale: String = "auto",
        toolParams: [String: [String: JSONValue]] = [:],
        toolProviders: [String: String] = [:]
    ) {
        self.ai = ai
        self.locale = locale
        self.toolParams = toolParams
        self.toolProviders = toolProviders
    }

    /// Missing fields take their defaults, so a hand-written file may hold only what it changes.
    public init(from decoder: Decoder) throws {
        let keyed = try decoder.container(keyedBy: CodingKeys.self)
        ai = try keyed.decodeIfPresent(AiConfig.self, forKey: .ai) ?? AiConfig()
        locale = try keyed.decodeIfPresent(String.self, forKey: .locale) ?? "auto"
        toolParams = try keyed.decodeIfPresent([String: [String: JSONValue]].self, forKey: .toolParams) ?? [:]
        toolProviders = try keyed.decodeIfPresent([String: String].self, forKey: .toolProviders) ?? [:]
    }
}

/// The AI providers as the main window edits them: exactly `ai.providers`,
/// plus each tool's choice in `toolProviders`.
public enum ProviderList {
    /// The fields the main window edits.
    public struct Fields: Equatable, Sendable {
        public var name: String
        public var kind: ProviderKind
        public var baseUrl: String
        public var model: String

        public init(name: String, kind: ProviderKind, baseUrl: String, model: String) {
            self.name = name
            self.kind = kind
            self.baseUrl = baseUrl
            self.model = model
        }
    }

    /// The provider's `name`, or its id when it has none.
    public static func displayName(_ provider: ProviderConfig) -> String {
        let name = provider.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? provider.id : name
    }

    /// What the form shows for a provider. Nil for an unknown id.
    public static func fields(_ id: String, in ai: AiConfig) -> Fields? {
        guard let provider = ai.providers.first(where: { $0.id == id }) else { return nil }
        return Fields(name: displayName(provider), kind: provider.kind, baseUrl: provider.baseUrl, model: provider.model)
    }

    /// The provider a tool uses: its choice while that provider exists,
    /// otherwise the first. Nil when there is none. The core applies the same rule.
    public static func effective(for toolId: String, in settings: AppSettings) -> String? {
        if let chosen = settings.toolProviders[toolId], settings.ai.providers.contains(where: { $0.id == chosen }) { return chosen }
        return settings.ai.providers.first?.id
    }

    /// Writes the provider `id` from the form: in place when it exists
    /// (keeping its headers, temperature and token limit, which the form does
    /// not show), appended otherwise. Text fields are trimmed.
    public static func save(_ fields: Fields, id: String, in ai: inout AiConfig) {
        let trimmed = { (text: String) in text.trimmingCharacters(in: .whitespacesAndNewlines) }
        if let index = ai.providers.firstIndex(where: { $0.id == id }) {
            ai.providers[index].name = trimmed(fields.name)
            ai.providers[index].kind = fields.kind
            ai.providers[index].baseUrl = trimmed(fields.baseUrl)
            ai.providers[index].model = trimmed(fields.model)
        } else {
            ai.providers.append(ProviderConfig(id: id, name: trimmed(fields.name), kind: fields.kind, baseUrl: trimmed(fields.baseUrl), model: trimmed(fields.model)))
        }
    }

    /// Removes the provider and every tool's choice of it; those tools use the first provider again.
    public static func remove(_ id: String, from settings: inout AppSettings) {
        settings.ai.providers.removeAll { $0.id == id }
        settings.toolProviders = settings.toolProviders.filter { $0.value != id }
    }

    /// "ai-" and 8 lower-case hex digits, not used by any provider yet.
    public static func newId(for ai: AiConfig) -> String {
        while true {
            let id = "ai-" + String(format: "%08x", UInt32.random(in: .min ... .max))
            if !ai.providers.contains(where: { $0.id == id }) { return id }
        }
    }
}

/// The settings the core gets, made from the settings file the same way by
/// the app and by `toolery-run`.
public enum CoreSettings {
    /// The interface languages the user can choose; "auto" follows the system.
    public static let interfaceChoices = ["auto", "zh-Hans", "en"]

    /// The language of the system: "zh-Hans" when its first preferred
    /// language is Chinese (any "zh" tag), otherwise "en".
    public static func language(preferred: [String] = Locale.preferredLanguages) -> String {
        preferred.first?.lowercased().hasPrefix("zh") == true ? "zh-Hans" : "en"
    }

    /// The system language first and the other one second. Translation and
    /// grammar explanations follow these, never the interface language.
    public static func languages(preferred: [String] = Locale.preferredLanguages) -> UserLanguages {
        let primary = language(preferred: preferred)
        return UserLanguages(primary: primary, secondary: primary == "en" ? "zh-Hans" : "en")
    }

    /// The user's choice as one of `interfaceChoices`: the file's `locale`
    /// when it is "zh-Hans" or "en", otherwise "auto".
    public static func interfaceChoice(_ file: AppSettings) -> String {
        file.locale == "zh-Hans" || file.locale == "en" ? file.locale : "auto"
    }

    /// The interface language of the app and the views: the chosen one, or
    /// the system's (`language`) for "auto" and anything unknown.
    public static func interfaceLanguage(_ file: AppSettings, preferred: [String] = Locale.preferredLanguages) -> String {
        let choice = interfaceChoice(file)
        return choice == "auto" ? language(preferred: preferred) : choice
    }

    /// The file's providers, tool parameters and tool choices, with the
    /// interface language as `locale`, the system's `languages` and `theme`.
    public static func make(_ file: AppSettings, theme: Theme, preferred: [String] = Locale.preferredLanguages) -> HostSettings {
        HostSettings(
            ai: file.ai, languages: languages(preferred: preferred), locale: interfaceLanguage(file, preferred: preferred),
            theme: theme, toolParams: file.toolParams, toolProviders: file.toolProviders)
    }
}
