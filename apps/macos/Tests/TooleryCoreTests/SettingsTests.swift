import XCTest

@testable import TooleryCore

final class SettingsTests: XCTestCase {
    private func provider(_ id: String, name: String? = nil, baseUrl: String = "https://x.test/v1") -> ProviderConfig {
        ProviderConfig(id: id, name: name, kind: .openAICompatible, baseUrl: baseUrl, model: "m-\(id)")
    }

    func testNamesAndFields() {
        let ai = AiConfig(providers: [provider("ai-a", name: "Alpha"), provider("ai-b", name: "  ")])
        XCTAssertEqual(ProviderList.displayName(ai.providers[0]), "Alpha")
        XCTAssertEqual(ProviderList.displayName(ai.providers[1]), "ai-b")
        XCTAssertEqual(ProviderList.fields("ai-a", in: ai), ProviderList.Fields(name: "Alpha", kind: .openAICompatible, baseUrl: "https://x.test/v1", model: "m-ai-a"))
        XCTAssertNil(ProviderList.fields("nope", in: ai))
    }

    func testSaveAppendsOrEditsInPlaceKeepingWhatTheFormDoesNotShow() {
        var ai = AiConfig()
        ProviderList.save(ProviderList.Fields(name: " GPT ", kind: .anthropic, baseUrl: " https://api.example/v1 ", model: " m1 "), id: "ai-1", in: &ai)
        XCTAssertEqual(ai.providers, [ProviderConfig(id: "ai-1", name: "GPT", kind: .anthropic, baseUrl: "https://api.example/v1", model: "m1")])

        ProviderList.save(ProviderList.Fields(name: "Two", kind: .gemini, baseUrl: "https://g.test", model: "g"), id: "ai-2", in: &ai)
        ai.providers[0].headers = ["X-Org": "o"]
        ai.providers[0].temperature = 0.2
        ai.providers[0].maxTokens = 900
        ProviderList.save(ProviderList.Fields(name: "GPT", kind: .openAICompatible, baseUrl: "https://other.test", model: "m2"), id: "ai-1", in: &ai)
        XCTAssertEqual(ai.providers.map(\.id), ["ai-1", "ai-2"])
        XCTAssertEqual(ai.providers[0], ProviderConfig(
            id: "ai-1", name: "GPT", kind: .openAICompatible, baseUrl: "https://other.test", model: "m2",
            headers: ["X-Org": "o"], temperature: 0.2, maxTokens: 900))
    }

    func testRemoveDropsTheProviderAndTheToolsChoiceOfIt() {
        var settings = AppSettings(ai: AiConfig(providers: [provider("a"), provider("b")]), toolProviders: ["translate": "b", "grammar-review": "a"])
        ProviderList.remove("b", from: &settings)
        XCTAssertEqual(settings.ai.providers.map(\.id), ["a"])
        XCTAssertEqual(settings.toolProviders, ["grammar-review": "a"])
        ProviderList.remove("nope", from: &settings)
        XCTAssertEqual(settings.ai.providers.map(\.id), ["a"])
    }

    func testNewIds() {
        let ai = AiConfig(providers: [provider("a")])
        let id = ProviderList.newId(for: ai)
        XCTAssertNotNil(id.range(of: "^ai-[0-9a-f]{8}$", options: .regularExpression), id)
        XCTAssertNotEqual(ProviderList.newId(for: ai), id)
    }

    func testEachToolUsesItsChoiceWhileItExistsOtherwiseTheFirst() {
        let settings = AppSettings(ai: AiConfig(providers: [provider("first"), provider("second")]), toolProviders: ["translate": "second", "grammar-review": "gone"])
        XCTAssertEqual(ProviderList.effective(for: "translate", in: settings), "second")
        XCTAssertEqual(ProviderList.effective(for: "grammar-review", in: settings), "first")
        XCTAssertEqual(ProviderList.effective(for: "formula-latex", in: settings), "first")
        XCTAssertNil(ProviderList.effective(for: "translate", in: AppSettings()))
    }

    func testCoreSettings() throws {
        let file = AppSettings(ai: AiConfig(providers: [provider("first")]), locale: "fr", toolParams: ["translate": ["target": "en"]], toolProviders: ["translate": "first"])
        let made = CoreSettings.make(file, theme: .dark, preferred: ["zh-Hant-TW", "en"])
        XCTAssertEqual(made, HostSettings(
            ai: file.ai, languages: UserLanguages(primary: "zh-Hans", secondary: "en"), locale: "zh-Hans", theme: .dark,
            toolParams: file.toolParams, toolProviders: file.toolProviders))
        let english = CoreSettings.make(AppSettings(), theme: .light, preferred: ["fr-FR", "zh-Hans"])
        XCTAssertEqual(english.locale, "en")
        XCTAssertEqual(english.languages, UserLanguages(primary: "en", secondary: "zh-Hans"))
        XCTAssertEqual(english.ai.providers, [])

        // The JSON the core reads has exactly the protocol's fields.
        let json = try JSONValue.parse(jsonText(made))
        XCTAssertEqual(json.objectValue.map { Set($0.keys) }, ["ai", "languages", "locale", "theme", "toolParams", "toolProviders"])
        XCTAssertEqual(json["toolProviders"]?["translate"], "first")
        XCTAssertEqual(json["ai"]?["providers"]?[0]?["model"], "m-first")
    }

    func testLanguagesFollowTheSystem() {
        XCTAssertEqual(CoreSettings.languages(preferred: ["zh-Hans-CN"]), UserLanguages(primary: "zh-Hans", secondary: "en"))
        XCTAssertEqual(CoreSettings.languages(preferred: ["zh-Hant-TW"]).primary, "zh-Hans")
        XCTAssertEqual(CoreSettings.languages(preferred: ["en-US"]), UserLanguages(primary: "en", secondary: "zh-Hans"))
        XCTAssertEqual(CoreSettings.languages(preferred: ["ja-JP", "zh-Hans"]).primary, "en")
        XCTAssertEqual(CoreSettings.language(preferred: []), "en")
    }

    func testInterfaceLanguage() throws {
        let chinese = ["zh-Hans-CN"], english = ["en-US"]
        func language(_ locale: String) -> String { CoreSettings.interfaceLanguage(AppSettings(locale: locale), preferred: chinese) }
        XCTAssertEqual(language("auto"), "zh-Hans")
        XCTAssertEqual(CoreSettings.interfaceLanguage(AppSettings(locale: "auto"), preferred: english), "en")
        XCTAssertEqual(language("en"), "en")
        XCTAssertEqual(CoreSettings.interfaceLanguage(AppSettings(locale: "zh-Hans"), preferred: english), "zh-Hans")
        // Anything else follows the system.
        XCTAssertEqual(language("fr"), "zh-Hans")
        XCTAssertEqual(language("zh-Hant"), "zh-Hans")
        XCTAssertEqual(CoreSettings.interfaceChoice(AppSettings(locale: "fr")), "auto")
        XCTAssertEqual(CoreSettings.interfaceChoice(AppSettings(locale: "en")), "en")
        // A file without the field means "auto".
        let file = try JSONDecoder().decode(AppSettings.self, from: Data("{}".utf8))
        XCTAssertEqual(file, AppSettings())
        XCTAssertEqual(CoreSettings.interfaceLanguage(file, preferred: english), "en")

        // The core gets the interface language as `locale`; `languages` stay the system's.
        let made = CoreSettings.make(AppSettings(locale: "en"), theme: .light, preferred: chinese)
        XCTAssertEqual(made.locale, "en")
        XCTAssertEqual(made.languages, UserLanguages(primary: "zh-Hans", secondary: "en"))
    }
}
