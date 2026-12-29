import AppContracts
import AppKit
import TooleryCore
import XCTest
@testable import SettingsUI

final class ToolOrderTests: XCTestCase {
    func testSavedOrderFirstNewToolsLastAndEnabledGoneToolsIgnored() {
        let saved = [ToolEntry(toolId: "c", enabled: false), ToolEntry(toolId: "gone"), ToolEntry(toolId: "a")]
        let merged = ToolOrder.merge(saved: saved, toolIds: ["a", "b", "c", "d"])
        XCTAssertEqual(merged, [
            ToolEntry(toolId: "c", enabled: false), ToolEntry(toolId: "a"),
            ToolEntry(toolId: "b"), ToolEntry(toolId: "d"),
        ])
    }

    func testNothingSavedKeepsTheToolOrder() {
        XCTAssertEqual(ToolOrder.merge(saved: [], toolIds: ["x", "y"]), [ToolEntry(toolId: "x"), ToolEntry(toolId: "y")])
    }

    func testADuplicateSavedEntryCountsOnce() {
        let saved = [ToolEntry(toolId: "a", enabled: false), ToolEntry(toolId: "a")]
        XCTAssertEqual(ToolOrder.merge(saved: saved, toolIds: ["a"]), [ToolEntry(toolId: "a", enabled: false)])
    }
}

final class SettingsControllerTests: XCTestCase {
    private var scratch: ScratchDefaults!
    private var directory: URL!
    private var store: SettingsStore!
    private var keys: MemoryKeyStore!
    private var hotkeys: RecordingHotkeys!
    private var controller: SettingsController!
    private var library: ToolLibrary?
    private var changes = 0

    override func setUpWithError() throws {
        scratch = ScratchDefaults()
        directory = try makeTemporaryDirectory()
        store = SettingsStore(url: directory.appendingPathComponent("settings.json"))
        keys = MemoryKeyStore()
        hotkeys = RecordingHotkeys()
        controller = SettingsController(store: store, keys: keys, defaults: scratch.defaults, hotkeys: hotkeys)
        changes = 0
        controller.onChange = { [unowned self] in changes += 1 }
    }

    override func tearDownWithError() throws {
        library?.host.shutdown()
        scratch.dispose()
        try? FileManager.default.removeItem(at: directory)
    }

    // MARK: Display

    func testDisplaySettingsAreSavedAndTellTheShell() {
        let model = controller.model
        XCTAssertEqual(model.display, DisplaySettings())
        model.setTextSize("large")
        model.setTextSize("large")
        model.setTextSize("enormous")
        model.setMarkRevisions(false)
        model.setPalette("paper")
        model.setPalette("paper")
        model.setPalette("vaporwave")
        XCTAssertEqual(changes, 3, "only real changes are announced")
        XCTAssertEqual(DisplaySettings.load(scratch.defaults), DisplaySettings(textSize: "large", markRevisions: false, palette: "paper"))
        XCTAssertEqual(model.zones, Zones("paper"), "the windows follow at once")
        let again = SettingsController(store: store, keys: keys, defaults: scratch.defaults, hotkeys: RecordingHotkeys())
        XCTAssertEqual(again.model.display.textSize, "large")
        XCTAssertEqual(again.model.display.palette, "paper")
    }

    func testReloadReadsTheDisplaySettingsAgain() {
        XCTAssertEqual(controller.model.display.palette, "neutral")
        DisplaySettings(textSize: "larger", palette: "slate").save(scratch.defaults)
        controller.model.reload()
        XCTAssertEqual(controller.model.display, DisplaySettings(textSize: "larger", palette: "slate"))
    }

    func testEveryPaletteHasANameInBothLanguages() {
        for language in ["zh-Hans", "en"] {
            let names = DisplaySettings.palettes.map(Strings(language: language).paletteName)
            XCTAssertEqual(Set(names).count, DisplaySettings.palettes.count, language)
        }
    }

    func testTheFollowUpUndoShortcutComesFromTheBackend() {
        XCTAssertNil(controller.followUpUndo, "the recording backend has none")
    }

    // MARK: Tools

    /// The main window on a library of the given tools.
    private func useLibrary(_ tools: [(String, String)]) throws {
        let library = try makeLibrary(in: directory, tools: tools)
        self.library = library
        controller.library = library
        controller.model.reload()
    }

    func testToolListChangesAreSavedAndReadBack() throws {
        try useLibrary([("translate", ""), ("grammar-review", ""), ("formula-latex", "")])
        XCTAssertEqual(controller.model.tools.map(\.toolId), ["formula-latex", "grammar-review", "translate"])
        controller.model.setEnabled("grammar-review", false)
        controller.model.moveTools(from: IndexSet(integer: 2), to: 0)
        XCTAssertEqual(changes, 2)

        // A new controller on the same defaults sees the same list; a tool
        // added since comes last, enabled.
        let again = SettingsController(store: store, keys: keys, defaults: scratch.defaults, hotkeys: RecordingHotkeys())
        XCTAssertEqual(again.tools(for: library!.tools + [tool("new-tool")]), [
            ToolEntry(toolId: "translate"), ToolEntry(toolId: "formula-latex"),
            ToolEntry(toolId: "grammar-review", enabled: false), ToolEntry(toolId: "new-tool"),
        ])
    }

    func testInstallAndRemoveThroughTheMainWindow() throws {
        try useLibrary([("translate", "")])
        var reloads = 0
        library?.onChange = { reloads += 1 }
        let model = controller.model
        let source = directory.appendingPathComponent("Downloads/echo")
        try FileManager.default.createDirectory(at: source, withIntermediateDirectories: true)
        try Data(manifest("echo", extra: #","actions":["copy","open-url"]"#).utf8).write(to: source.appendingPathComponent("tool.json"))

        let inspected = try model.inspectTool(source).get()
        XCTAssertEqual(inspected.actions, ["copy", "open-url"])
        XCTAssertEqual(model.tools.map(\.toolId), ["translate"], "nothing changes before the user confirms")
        let installed = try model.installTool(source).get()
        XCTAssertEqual(model.tools.map(\.toolId), ["translate", "echo"])
        XCTAssertTrue(model.isInstalled(installed))
        XCTAssertFalse(model.isInstalled(try XCTUnwrap(model.tool("translate"))))
        XCTAssertEqual(model.folder(of: installed)?.lastPathComponent, "echo")
        XCTAssertEqual(reloads, 1, "the shell hears of the new tool")

        guard case .failure(let duplicate) = model.installTool(source) else { return XCTFail("installed twice") }
        XCTAssertTrue(duplicate.message.contains("already has the id"), duplicate.message)

        XCTAssertNoThrow(try model.removeTool(installed).get())
        XCTAssertEqual(model.tools.map(\.toolId), ["translate"])
        XCTAssertEqual(reloads, 2)

        let bundled = try XCTUnwrap(model.tool("translate"))
        XCTAssertNoThrow(try model.removeTool(bundled).get())
        XCTAssertEqual(model.tools.map(\.toolId), [])
        XCTAssertTrue(model.hasRemovedBundledTools)
        XCTAssertEqual(reloads, 3)

        XCTAssertNoThrow(try model.restoreBundledTools().get())
        XCTAssertEqual(model.tools.map(\.toolId), ["translate"])
        XCTAssertFalse(model.hasRemovedBundledTools)
        XCTAssertEqual(reloads, 4)
    }

    func testInstallConfirmationSaysWhatTheToolDoes() {
        let english = Strings(language: "en").installDetails(version: "1.2.0", description: "Says it again.", inputs: ["text", "image"], actions: ["copy", "replace-selection", "open-url", "close"])
        XCTAssertEqual(english, """
            Version 1.2.0
            Says it again.
            Works on: selected or typed text, screenshots
            May: copy the result, replace the selected text, open web links (asking you first), close the panel
            It sends its input to the AI provider you choose for it.
            """)
        let chinese = Strings(language: "zh-Hans").installDetails(version: "1", description: "", inputs: ["text"], actions: [])
        XCTAssertEqual(chinese, "版本 1\n处理：选中或输入的文字\n可以：只显示结果\n它会把输入发给你为它选的 AI Provider。")
        for (language, phrase) in [("en", "May: read text aloud\n"), ("zh-Hans", "可以：朗读文字\n")] {
            let details = Strings(language: language).installDetails(version: "1", description: "", inputs: ["text"], actions: ["speak"])
            XCTAssertTrue(details.contains(phrase), details)
        }
    }

    func testInterfaceLanguageIsSavedAndUsedAtOnce() {
        controller.model.reload()
        controller.model.setInterfaceChoice("zh-Hans")
        XCTAssertEqual(store.current().locale, "zh-Hans")
        XCTAssertEqual(controller.model.strings.save, "保存")
        XCTAssertEqual(changes, 1, "the shell hears of it to update the menus and open views")
        controller.model.setInterfaceChoice("en")
        XCTAssertEqual(controller.model.strings.save, "Save")
        XCTAssertEqual(controller.model.interfaceChoice, "en")
    }

    // MARK: Hotkeys

    func testHotkeyNames() {
        XCTAssertEqual(HotkeyNames.panel, "panel")
        XCTAssertEqual(HotkeyNames.tool("grammar-review"), "tool-grammar-review")
        XCTAssertNotEqual(HotkeyNames.tool("panel"), HotkeyNames.panel)
        XCTAssertEqual(HotkeyNames.screenshot("translate"), "shot-translate")
    }

    func testOnlyToolsThatTakeTextHaveAScreenshotHotkey() {
        XCTAssertTrue(HotkeyNames.hasScreenshot(tool("grammar-review")))
        XCTAssertTrue(HotkeyNames.hasScreenshot(tool("translate", input: ["text", "image"])))
        XCTAssertFalse(HotkeyNames.hasScreenshot(tool("formula-latex", input: ["image"])))
    }

    func testSetToolsListensToExactlyTheGivenTools() {
        XCTAssertEqual(hotkeys.log, ["+panel"])
        controller.setTools(["a", "b"])
        controller.setTools(["b", "c"])
        XCTAssertEqual(Array(hotkeys.log.dropFirst()), ["+tool-a", "+shot-a", "+tool-b", "+shot-b", "-tool-a", "-shot-a", "+tool-c", "+shot-c"])
        XCTAssertEqual(Set(hotkeys.actions.keys), ["panel", "tool-b", "shot-b", "tool-c", "shot-c"])
        controller.setTools([])
        XCTAssertEqual(Set(hotkeys.actions.keys), ["panel"])
    }

    func testPressesReachTheHandlers() {
        var pressed: [String] = []
        controller.onPanel = { pressed.append("panel") }
        controller.onTool = { pressed.append($0) }
        controller.onToolScreenshot = { pressed.append("shot " + $0) }
        controller.setTools(["translate"])
        hotkeys.press("panel")
        hotkeys.press("tool-translate")
        hotkeys.press("shot-translate")
        XCTAssertEqual(pressed, ["panel", "translate", "shot translate"])
    }

    func testMenuItemsShowTheHotkeyRecordedForThem() {
        controller.showHotkey(forTool: nil, in: NSMenuItem())
        controller.showHotkey(forTool: "translate", in: NSMenuItem())
        XCTAssertEqual(hotkeys.shown, ["panel", "tool-translate"])
    }

    // MARK: Providers

    private func draft(_ name: String, model: String = "m", key: String = "") -> ProviderDraft {
        var draft = ProviderDraft()
        draft.name = name
        draft.baseUrl = "https://api.example/v1"
        draft.model = model
        draft.key = key
        return draft
    }

    func testProvidersAreSavedWithTheirKeysOutsideTheFile() throws {
        let model = controller.model
        model.reload()
        XCTAssertEqual(model.saveProvider(ProviderDraft(), id: nil), .invalid([.nameEmpty, .baseUrlEmpty, .modelEmpty]))
        XCTAssertEqual(store.current().ai, AiConfig())

        guard case .saved(let id) = model.saveProvider(draft("GPT", key: " sk-test "), id: nil) else { return XCTFail("not saved") }
        XCTAssertNotNil(id.range(of: "^ai-[0-9a-f]{8}$", options: .regularExpression), id)
        XCTAssertEqual(store.current().ai.providers, [ProviderConfig(id: id, name: "GPT", kind: .openAICompatible, baseUrl: "https://api.example/v1", model: "m")])
        XCTAssertEqual(keys.keys, [id: "sk-test"])
        XCTAssertEqual(model.keyStatus, [id: true])
        XCTAssertFalse(try String(contentsOf: store.url, encoding: .utf8).contains("sk-test"))

        // Editing with an empty key field keeps the key.
        XCTAssertEqual(model.saveProvider(draft("GPT 2", model: "m2"), id: id), .saved(id))
        XCTAssertEqual(model.providerName(id), "GPT 2")
        XCTAssertEqual(model.provider(id)?.model, "m2")
        XCTAssertEqual(keys.keys, [id: "sk-test"])

        guard case .saved(let second) = model.saveProvider(draft("Other"), id: nil) else { return XCTFail("not saved") }
        XCTAssertEqual(model.providerIds, [id, second])

        model.removeProvider(id)
        XCTAssertEqual(model.providerIds, [second])
        XCTAssertEqual(store.current().ai.providers.map(\.id), [second])
        XCTAssertEqual(keys.keys, [:])
        XCTAssertGreaterThanOrEqual(changes, 4)
    }

    func testEachToolsProviderAndParameters() throws {
        let params = #","params":{"target":{"type":"enum","default":"auto","options":[{"value":"auto"},{"value":"en"}]},"polite":{"type":"boolean","default":false}}"#
        try useLibrary([("translate", params)])
        let model = controller.model
        let translate = try XCTUnwrap(model.tool("translate"))
        XCTAssertNil(model.toolProvider("translate"))
        guard case .saved(let first) = model.saveProvider(draft("A"), id: nil), case .saved(let second) = model.saveProvider(draft("B"), id: nil) else { return XCTFail("not saved") }
        XCTAssertEqual(model.toolProvider("translate"), first)
        model.setToolProvider("translate", second)
        XCTAssertEqual(store.current().toolProviders, ["translate": second])
        XCTAssertEqual(model.toolProvider("translate"), second)
        model.removeProvider(second)
        XCTAssertEqual(model.toolProvider("translate"), first)
        XCTAssertEqual(store.current().toolProviders, [:])

        // In the manifest's order.
        let fields = ParamField.fields(of: translate, language: "en")
        XCTAssertEqual(fields.map(\.name), ["target", "polite"])
        let target = fields[0]
        XCTAssertEqual(model.paramValue(target, tool: "translate"), "auto")
        model.setParam("en", of: target, tool: "translate")
        model.setParam(true, of: fields[1], tool: "translate")
        XCTAssertEqual(store.current().toolParams, ["translate": ["target": "en", "polite": true]])
        model.setParam("auto", of: target, tool: "translate")
        model.setParam(false, of: fields[1], tool: "translate")
        XCTAssertEqual(store.current().toolParams, [:])
    }

    func testChecksGoToTheCheckerAndStayInMemory() {
        let checker = InstantChecker()
        controller.providerChecker = checker
        let model = controller.model
        model.reload()
        guard case .saved(let id) = model.saveProvider(draft("A"), id: nil) else { return XCTFail("not saved") }
        model.check(id)
        XCTAssertEqual(checker.asked, [id])
        XCTAssertEqual(model.checks[id], .passed(latencyMs: 1234))
        checker.answer = { _ in .failure(ErrorInfo(code: "auth", message: "401")) }
        model.check(id)
        XCTAssertEqual(model.checks[id], .failed(ErrorInfo(code: "auth", message: "401")))
        // Saving the provider again forgets the result, which was for the old values.
        _ = model.saveProvider(draft("A", model: "m2"), id: id)
        XCTAssertNil(model.checks[id])
        XCTAssertFalse(try! String(contentsOf: store.url, encoding: .utf8).contains("auth"))
    }
}

final class FormTests: XCTestCase {
    func testDraftProblemsAndFields() {
        var draft = ProviderDraft()
        draft.name = " "
        draft.baseUrl = "https://x"
        XCTAssertEqual(draft.problems(), [.nameEmpty, .modelEmpty])
        draft.name = "N"
        draft.model = "m"
        XCTAssertEqual(draft.problems(), [])
        let fields = ProviderList.Fields(name: "N", kind: .gemini, baseUrl: "https://g", model: "g1")
        XCTAssertEqual(ProviderDraft(fields).fields, fields)
    }

    func testANewProviderIsFilledInForOpenAIAndFollowsTheKind() {
        var draft = ProviderDraft.suggested(.openAICompatible)
        XCTAssertEqual(draft.name, "OpenAI")
        XCTAssertEqual(draft.baseUrl, "https://api.openai.com/v1")
        XCTAssertEqual(draft.problems(), [])
        draft.model = "my-model"
        draft.switchKind(to: .anthropic, followSuggestion: true)
        XCTAssertEqual(draft.name, "Anthropic")
        XCTAssertEqual(draft.baseUrl, "https://api.anthropic.com")
        XCTAssertEqual(draft.model, "my-model")
        draft.switchKind(to: .gemini, followSuggestion: false)
        XCTAssertEqual(draft.kind, .gemini)
        XCTAssertEqual(draft.name, "Anthropic")
    }

    func testParamFields() {
        let spec: [String: Any] = [
            "target": ["type": "enum", "label": ["en": "Target", "zh-Hans": "目标"], "default": "auto",
                       "options": [["value": "auto", "label": ["en": "Automatic", "zh-Hans": "自动"]], ["value": "en", "label": "English"], ["value": "ja"]]],
            "notes": ["type": "string", "default": "", "multiline": true],
            "count": ["type": "number", "default": 3],
            "mystery": ["type": "color", "default": "red"],
        ]
        let fields = ParamField.fields(of: tool("m", params: spec), language: "zh-Hans")
        XCTAssertEqual(fields.map(\.name), ["count", "notes", "target"])
        XCTAssertEqual(fields[0], ParamField(name: "count", label: "count", kind: .number, defaultValue: 3))
        XCTAssertEqual(fields[1].kind, .text(multiline: true))
        XCTAssertEqual(fields[2].label, "目标")
        XCTAssertEqual(fields[2].kind, .choice([.init(value: "auto", label: "自动"), .init(value: "en", label: "English"), .init(value: "ja", label: "ja")]))

        var settings = AppSettings(toolParams: ["m": ["other": 1]])
        ToolParams.set(5, of: fields[0], tool: "m", in: &settings)
        XCTAssertEqual(settings.toolParams, ["m": ["other": 1, "count": 5]])
        XCTAssertEqual(ToolParams.value(of: fields[0], tool: "m", in: settings), 5)
        ToolParams.set(3, of: fields[0], tool: "m", in: &settings)
        XCTAssertEqual(settings.toolParams, ["m": ["other": 1]])
        XCTAssertEqual(ToolParams.value(of: fields[0], tool: "m", in: settings), 3)
    }

    func testLocalizedText() {
        let map = JSONValue.object(["en": .string("Translate"), "zh-Hans": .string("翻译")])
        XCTAssertEqual(localizedText(map, locale: "zh-Hans"), "翻译")
        XCTAssertEqual(localizedText(map, locale: "zh"), "翻译")
        XCTAssertEqual(localizedText(map, locale: "fr"), "Translate")
        XCTAssertEqual(localizedText(.string("x"), locale: "fr"), "x")
        XCTAssertEqual(localizedText(nil, locale: "en"), "")
    }

    func testStringsInBothLanguages() {
        XCTAssertEqual(Strings(language: "zh-Hans").save, "保存")
        XCTAssertEqual(Strings(language: "en").save, "Save")
        XCTAssertEqual(Strings(language: "zh-Hans").available(seconds: 1.234), "可用 · 1.2 秒")
        XCTAssertEqual(Strings(language: "en").language, "en")
    }
}
