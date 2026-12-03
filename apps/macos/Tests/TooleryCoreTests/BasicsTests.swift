import Foundation
import XCTest

@testable import TooleryCore

final class UTF8StreamDecoderTests: XCTestCase {
    let sample = "Größe 漢字 ok 😀👍🏽 end"

    func testEverySplitPointGivesTheSameTextWithoutReplacementCharacters() {
        let bytes = Array(sample.utf8)
        for cut in 0...bytes.count {
            var decoder = UTF8StreamDecoder()
            let first = decoder.decode(Data(bytes[0..<cut]))
            let second = decoder.decode(Data(bytes[cut...]))
            let rest = decoder.finish()
            XCTAssertFalse(first.contains("\u{FFFD}"), "cut \(cut)")
            XCTAssertEqual(first + second + rest, sample, "cut \(cut)")
        }
    }

    func testByteByByteHoldsBackAtMostThreeBytes() {
        var decoder = UTF8StreamDecoder()
        var out = ""
        for byte in sample.utf8 {
            out += decoder.decode(Data([byte]))
            XCTAssertLessThanOrEqual(decoder.heldBack, 3)
        }
        out += decoder.finish()
        XCTAssertEqual(out, sample)
    }

    func testInvalidBytesBecomeReplacementCharacters() {
        var decoder = UTF8StreamDecoder()
        XCTAssertEqual(decoder.decode(Data([0x61, 0xFF, 0x62])), "a\u{FFFD}b")
        XCTAssertEqual(decoder.decode(Data([0xE6, 0xBC])), "")
        XCTAssertEqual(decoder.finish(), "\u{FFFD}")
        XCTAssertEqual(decoder.finish(), "")
    }
}

final class ToolFoldersTests: XCTestCase {
    var root: URL!
    var outside: URL!
    let folders = ToolFolders()

    override func setUpWithError() throws {
        let base = try makeTemporaryDirectory()
        root = base.appendingPathComponent("tool", isDirectory: true)
        outside = base.appendingPathComponent("outside", isDirectory: true)
        try write("hello prompt", to: root.appendingPathComponent("prompts/a.md"))
        try write("\u{FEFF}with bom", to: root.appendingPathComponent("bom.md"))
        try write("secret", to: outside.appendingPathComponent("secret.txt"))
        try Data([0xFF, 0xFE, 0x00]).write(to: root.appendingPathComponent("binary.md"))
        let fm = FileManager.default
        try fm.createSymbolicLink(at: root.appendingPathComponent("escape.md"), withDestinationURL: outside.appendingPathComponent("secret.txt"))
        try fm.createSymbolicLink(at: root.appendingPathComponent("linked-dir"), withDestinationURL: outside)
        try fm.createSymbolicLink(at: root.appendingPathComponent("inside.md"), withDestinationURL: root.appendingPathComponent("prompts/a.md"))
        folders.register("m", directory: root)
    }

    func code(_ path: String) -> String? {
        do {
            _ = try folders.readText("m", path)
            return nil
        } catch {
            return (error as? ErrorInfo)?.code
        }
    }

    func testReadsFilesInsideTheFolder() throws {
        XCTAssertEqual(try folders.readText("m", "prompts/a.md"), "hello prompt")
        XCTAssertEqual(try folders.readText("m", "./prompts/a.md"), "hello prompt")
        XCTAssertEqual(try folders.readText("m", "inside.md"), "hello prompt", "a link that stays inside is fine")
        XCTAssertEqual(try folders.readText("m", "bom.md"), "with bom")
    }

    func testRefusesPathsThatLeaveTheFolder() {
        XCTAssertEqual(code("../outside/secret.txt"), "permission_denied")
        XCTAssertEqual(code("prompts/../../outside/secret.txt"), "permission_denied")
        XCTAssertEqual(code("/etc/hosts"), "permission_denied")
        XCTAssertEqual(code("escape.md"), "permission_denied", "symbolic link to a file outside")
        XCTAssertEqual(code("linked-dir/secret.txt"), "permission_denied", "symbolic link to a folder outside")
        XCTAssertEqual(code(""), "permission_denied")
        XCTAssertEqual(code("a\\b"), "permission_denied")
    }

    func testMissingDirectoryBinaryAndUnknownFolderAreStepFailures() {
        XCTAssertEqual(code("prompts/missing.md"), "step_failed")
        XCTAssertEqual(code("prompts"), "step_failed")
        XCTAssertEqual(code("binary.md"), "step_failed")
        XCTAssertThrowsError(try folders.readText("nope", "a.md")) { XCTAssertEqual(($0 as? ErrorInfo)?.code, "step_failed") }
    }

    func testFileURLsAreConfinedTheSameWay() throws {
        XCTAssertEqual(try folders.fileURL("m", "prompts/a.md").lastPathComponent, "a.md")
        XCTAssertThrowsError(try folders.fileURL("m", "escape.md")) { XCTAssertEqual(($0 as? ErrorInfo)?.code, "permission_denied") }
        folders.unregister("m")
        XCTAssertNil(folders.directory(for: "m"))
    }
}

final class ImageStoreTests: XCTestCase {
    let store = ImageStore()

    func testPutReadsSizeAndType() throws {
        let ref = try store.put(makePNG(width: 400, height: 200))
        XCTAssertEqual([ref.width, ref.height], [400, 200])
        XCTAssertEqual(ref.mime, "image/png")
        XCTAssertThrowsError(try store.put(Data("not an image".utf8))) { XCTAssertEqual(($0 as? ErrorInfo)?.code, "unsupported_input") }
    }

    func testUnchangedImagesAreReturnedAsStored() throws {
        let png = makePNG(width: 40, height: 20)
        let ref = try store.put(png)
        let data = try store.data(for: ref, options: ImageDataOptions(maxEdge: 100))
        XCTAssertEqual(data.base64, png.base64EncodedString())
        XCTAssertEqual([data.width, data.height], [40, 20])
    }

    func testResizesToTheLongestEdgeKeepingTheAspectRatio() throws {
        let ref = try store.put(makePNG(width: 400, height: 200))
        let data = try store.data(for: ref, options: ImageDataOptions(maxEdge: 100))
        XCTAssertEqual(data.mime, "image/png")
        XCTAssertEqual([data.width, data.height], [100, 50])
        let decoded = try XCTUnwrap(imageSize(base64: data.base64))
        XCTAssertEqual([decoded.0, decoded.1], [100, 50])
        let tall = try store.put(makePNG(width: 300, height: 900))
        let tallData = try store.data(for: tall, options: ImageDataOptions(maxEdge: 90))
        XCTAssertEqual([tallData.width, tallData.height], [30, 90])
    }

    func testTranscodesToJPEGWithQuality() throws {
        let ref = try store.put(makePNG(width: 300, height: 300))
        let high = try store.data(for: ref, options: ImageDataOptions(format: "jpeg", quality: 1))
        let low = try store.data(for: ref, options: ImageDataOptions(format: "jpeg", quality: 0.1))
        XCTAssertEqual(high.mime, "image/jpeg")
        XCTAssertEqual([high.width, high.height], [300, 300])
        XCTAssertLessThan(low.base64.count, high.base64.count)
        XCTAssertEqual(Data(base64Encoded: low.base64)?.prefix(2), Data([0xFF, 0xD8]))
    }

    func testUnknownImageAndFormat() throws {
        XCTAssertThrowsError(try store.data(for: ImageRef(id: "gone", mime: "image/png", width: 1, height: 1))) {
            XCTAssertEqual(($0 as? ErrorInfo)?.code, "unsupported_input")
        }
        let ref = try store.put(makePNG(width: 4, height: 4))
        XCTAssertThrowsError(try store.data(for: ref, options: ImageDataOptions(format: "webp"))) { XCTAssertEqual(($0 as? ErrorInfo)?.code, "bad_request") }
        store.remove(ref.id)
        XCTAssertThrowsError(try store.data(for: ref))
    }
}

final class OriginCheckerTests: XCTestCase {
    func testFollowsTheGatewayRuleAndFoundationAgrees() throws {
        let checker = try OriginChecker(coreScript: try CoreHost.Bundled.coreScript().text)
        let cases: [(String, String, Bool)] = [
            ("api.openai.com", "https://api.openai.com/v1/chat/completions", true),
            ("  https://API.OpenAI.com/v1/ ", "https://api.openai.com/v1/chat/completions", true),
            ("localhost:11434", "http://localhost:11434/v1/chat/completions", true),
            ("http://127.0.0.1:8080/v1", "http://127.0.0.1:8080/v1/chat/completions", true),
            ("localhost:11434", "https://localhost:11434/v1/chat/completions", false),
            ("https://api.openai.com", "https://api.openai.com.evil.test/v1", false),
            ("https://api.openai.com", "https://api.openai.com@evil.test/v1", false),
            ("https://api.openai.com", "https://user@api.openai.com/v1", false),
            ("https://api.openai.com", "https://api.openai.com:8443/v1", false),
            ("https://api.openai.com", "http://api.openai.com/v1", false),
            ("https://api.openai.com", "not a url", false),
            ("", "https://api.openai.com/v1", false),
        ]
        for (base, url, expected) in cases {
            XCTAssertEqual(checker.allows(url, baseUrl: base), expected, "\(base) → \(url)")
        }
        XCTAssertEqual(try checker.providerOrigin(" generativelanguage.googleapis.com "), "https://generativelanguage.googleapis.com")
        XCTAssertThrowsError(try checker.providerOrigin("  ")) { XCTAssertEqual(($0 as? ErrorInfo)?.code, "not_configured") }
    }
}

final class CredentialsAndSettingsTests: XCTestCase {
    func testEnvironmentNamesAndChaining() throws {
        XCTAssertEqual(EnvironmentCredentialStore.variableName(for: "my-proxy.v2"), "TOOLERY_KEY_MY_PROXY_V2")
        let environment = EnvironmentCredentialStore(environment: ["TOOLERY_KEY_OPENAI": " sk-env \n", "TOOLERY_KEY_EMPTY": " "])
        XCTAssertEqual(try environment.credential(for: "openai"), "sk-env")
        XCTAssertNil(try environment.credential(for: "empty"))
        let memory = MemoryCredentialStore(["openai": "sk-memory", "other": "sk-other"])
        let chain = ChainedCredentialStore([environment, memory])
        XCTAssertEqual(try chain.credential(for: "openai"), "sk-env")
        XCTAssertEqual(try chain.credential(for: "other"), "sk-other")
        XCTAssertNil(try chain.credential(for: "none"))
        memory.set(nil, for: "other")
        XCTAssertNil(try chain.credential(for: "other"))
    }

    func testKeyFile() throws {
        let directory = try makeTemporaryDirectory()
        let store = FileCredentialStore(settings: directory.appendingPathComponent("settings.json"))
        XCTAssertEqual(store.url.lastPathComponent, "keys.json")
        XCTAssertNil(try store.credential(for: "ai-1"), "no file: no key")
        try store.set(" sk-file \n", for: "ai-1")
        try store.set("sk-two", for: "ai-2")
        XCTAssertEqual(try store.credential(for: "ai-1"), "sk-file")
        let permissions = try FileManager.default.attributesOfItem(atPath: store.url.path)[.posixPermissions] as? Int
        XCTAssertEqual(permissions, 0o600)
        try store.set(nil, for: "ai-1")
        XCTAssertNil(try store.credential(for: "ai-1"))
        XCTAssertEqual(try FileCredentialStore(url: store.url).credential(for: "ai-2"), "sk-two", "another instance reads the same file")
        try Data("[]".utf8).write(to: store.url)
        XCTAssertThrowsError(try store.credential(for: "ai-2")) { XCTAssertEqual(($0 as? ErrorInfo)?.code, "not_configured") }
    }

    func testCredentialHeaderPerKind() {
        XCTAssertTrue(ProviderTransport.credentialHeader(kind: .openAICompatible, key: "k") == ("Authorization", "Bearer k"))
        XCTAssertTrue(ProviderTransport.credentialHeader(kind: .anthropic, key: "k") == ("x-api-key", "k"))
        XCTAssertTrue(ProviderTransport.credentialHeader(kind: .gemini, key: "k") == ("x-goog-api-key", "k"))
    }

    func testSettingsFileRoundTripMissingAndBroken() throws {
        let url = try makeTemporaryDirectory().appendingPathComponent("settings.json")
        let fallback = AppSettings(locale: "fr")
        let store = SettingsStore(url: url, fallback: fallback)
        XCTAssertEqual(store.current(), fallback)
        XCTAssertNil(store.problem)
        XCTAssertEqual(SettingsStore(url: url).current(), AppSettings(), "the default follows the system and has no provider")
        let saved = AppSettings(ai: testSettings.ai, locale: "zh-Hans", toolParams: ["translate": ["target": "en"]], toolProviders: ["translate": "smart"])
        try store.save(saved)
        XCTAssertEqual(SettingsStore(url: url).current(), saved)
        // The file is exactly what the app stores: no languages, no theme.
        let json = try JSONValue.parse(String(contentsOf: url, encoding: .utf8))
        XCTAssertEqual(json.objectValue.map { Set($0.keys) }, ["ai", "locale", "toolParams", "toolProviders"])
        XCTAssertEqual(json["ai"]?["providers"]?[0], ["id": "replay", "name": "Replay", "kind": "openai-compatible", "baseUrl": " llm.example.test/v1 ", "model": "fast-model"])
        // Edits on disk apply without a restart; partial files get defaults.
        Thread.sleep(forTimeInterval: 0.01)
        try write(#"{ "locale": "ja", "toolParams": { "translate": { "target": "en" } } }"#, to: url)
        XCTAssertEqual(store.current().locale, "ja")
        XCTAssertEqual(store.current().toolParams["translate"]?["target"], "en")
        XCTAssertEqual(store.current().ai, AiConfig())
        XCTAssertEqual(store.current().toolProviders, [:])
        Thread.sleep(forTimeInterval: 0.01)
        try write("{ broken", to: url)
        XCTAssertEqual(store.current(), fallback)
        XCTAssertNotNil(store.problem)
        // A provider must have its model.
        Thread.sleep(forTimeInterval: 0.01)
        try write(#"{ "ai": { "providers": [{ "id": "p", "kind": "anthropic", "baseUrl": "x" }] } }"#, to: url)
        XCTAssertEqual(store.current(), fallback)
        XCTAssertNotNil(store.problem)
    }
}

final class DiscoveryTests: XCTestCase {
    func testFindsBundledToolsFirstThenTheUsersInOrder() throws {
        let base = try makeTemporaryDirectory()
        let bundled = base.appendingPathComponent("Bundled")
        let user = base.appendingPathComponent("Tools")
        try write(manifest("zeta"), to: bundled.appendingPathComponent("zeta/tool.json"))
        try write(manifest("alpha"), to: bundled.appendingPathComponent("alpha/tool.json"))
        try write(manifest("echo"), to: user.appendingPathComponent("echo/tool.json"))
        try write(manifest("alpha"), to: user.appendingPathComponent("aaa/tool.json"))
        try write("not a tool", to: user.appendingPathComponent("stray.txt"))
        try FileManager.default.createDirectory(at: user.appendingPathComponent("empty"), withIntermediateDirectories: true)
        try write(manifest("hidden"), to: user.appendingPathComponent(".hidden/tool.json"))
        let folders = ToolFolders()
        let found = ToolDiscovery(bundledDirectory: bundled, userDirectory: user).discover(into: folders)
        XCTAssertEqual(found.request.tools.map(\.folder), ["bundled/alpha", "bundled/zeta", "user/aaa", "user/echo"])
        XCTAssertEqual(found.request.tools.map(\.file), ["bundled/alpha/tool.json", "bundled/zeta/tool.json", "user/aaa/tool.json", "user/echo/tool.json"])
        XCTAssertEqual(found.unreadable, [])
        XCTAssertEqual(folders.directory(for: "user/echo")?.lastPathComponent, "echo")
        XCTAssertTrue(ToolDiscovery.isUserFolder("user/echo"))
        XCTAssertFalse(ToolDiscovery.isUserFolder("bundled/alpha"))
    }

    func testTheBundledToolsAreInstallableFolders() throws {
        let folders = ToolFolders()
        let found = ToolDiscovery(bundledDirectory: CoreHost.Bundled.toolsDirectory).discover(into: folders)
        XCTAssertEqual(found.request.tools.map(\.folder), ["bundled/explain", "bundled/formula-latex", "bundled/grammar-review", "bundled/table-extract", "bundled/translate"])
        XCTAssertFalse(try folders.readText("bundled/translate", "prompts/translate.user.md").isEmpty)
        XCTAssertFalse(try folders.readText("bundled/translate", "steps/build-prompt.js").isEmpty)
        XCTAssertFalse(try folders.readText("bundled/translate", "view/index.html").isEmpty)
        XCTAssertFalse(try folders.readText("bundled/explain", "steps/build-prompt.js").isEmpty)
        XCTAssertFalse(try folders.readText("bundled/table-extract", "steps/parse.js").isEmpty)
        XCTAssertFalse(try folders.readText("bundled/table-extract", "view/index.html").isEmpty)
    }

    func testMissingFoldersAreEmpty() {
        let found = ToolDiscovery(bundledDirectory: nil, userDirectory: URL(fileURLWithPath: "/nonexistent-toolery")).discover(into: ToolFolders())
        XCTAssertEqual(found.request.tools, [])
        XCTAssertEqual(ToolDiscovery.defaultUserDirectory.lastPathComponent, "Tools")
        XCTAssertEqual(ToolDiscovery.defaultUserDirectory.deletingLastPathComponent(), SettingsStore.defaultURL.deletingLastPathComponent())
    }
}

final class ToolLibraryTests: XCTestCase {
    var host: CoreHost!
    var base: URL!
    var library: ToolLibrary!
    var changes = 0

    override func setUpWithError() throws {
        base = try makeTemporaryDirectory()
        host = try CoreHost.bundled(settings: { testSettings }, credentials: MemoryCredentialStore(), logger: RecordingLogger())
        library = ToolLibrary(host: host, discovery: ToolDiscovery(bundledDirectory: CoreHost.Bundled.toolsDirectory, userDirectory: base.appendingPathComponent("Tools")))
        library.onChange = { [unowned self] in changes += 1 }
    }

    override func tearDown() {
        host.shutdown()
    }

    func testInstallCopiesUnderTheIdAndReloads() throws {
        let source = base.appendingPathComponent("Downloads/some-folder-name")
        try write(manifest("echo", extra: #","description":{"en":"Says it again"},"actions":["copy","close"]"#), to: source.appendingPathComponent("tool.json"))
        try write("Hi", to: source.appendingPathComponent("prompts/system.md"))
        let seen = try library.inspect(source)
        XCTAssertEqual(seen.id, "echo")
        XCTAssertEqual(seen.version, "1.0.0")
        XCTAssertEqual(seen.actions, ["copy", "close"])
        XCTAssertEqual(library.tools.map(\.id), ["explain", "formula-latex", "grammar-review", "table-extract", "translate"], "inspecting keeps nothing")
        XCTAssertNil(host.folders.directory(for: "candidate"))

        let installed = try library.install(source)
        XCTAssertEqual(installed.folder, "user/echo")
        XCTAssertEqual(library.tools.map(\.id), ["explain", "formula-latex", "grammar-review", "table-extract", "translate", "echo"])
        XCTAssertTrue(library.isInstalled(installed))
        XCTAssertEqual(library.directory(of: installed)?.standardizedFileURL, base.appendingPathComponent("Tools/echo").standardizedFileURL)
        XCTAssertEqual(try String(contentsOf: base.appendingPathComponent("Tools/echo/prompts/system.md"), encoding: .utf8), "Hi")
        XCTAssertTrue(FileManager.default.fileExists(atPath: source.path), "the chosen folder stays where it was")
        XCTAssertEqual(changes, 1)

        try library.remove(installed)
        XCTAssertFalse(FileManager.default.fileExists(atPath: base.appendingPathComponent("Tools/echo").path))
        XCTAssertEqual(library.tools.map(\.id), ["explain", "formula-latex", "grammar-review", "table-extract", "translate"])
        XCTAssertEqual(changes, 2)
    }

    func testBrokenDuplicateAndMissingManifestsAreRefusedWithTheCoresProblem() throws {
        let broken = base.appendingPathComponent("broken")
        try write(#"{"api":0,"id":"Bad Id","name":"x","version":"1","input":["text"],"steps":[],"view":{"use":"core/markdown"}}"#, to: broken.appendingPathComponent("tool.json"))
        XCTAssertThrowsError(try library.install(broken)) {
            XCTAssertEqual(($0 as? ErrorInfo)?.code, "invalid_manifest")
            XCTAssertTrue(($0 as? ErrorInfo)?.message.contains("id") == true, "\($0)")
        }
        let duplicate = base.appendingPathComponent("dup")
        try write(manifest("translate"), to: duplicate.appendingPathComponent("tool.json"))
        XCTAssertThrowsError(try library.install(duplicate)) {
            XCTAssertTrue(($0 as? ErrorInfo)?.message.contains("already has the id \"translate\"") == true, "\($0)")
        }
        XCTAssertThrowsError(try library.install(base)) { XCTAssertTrue("\($0)".contains("has no tool.json"), "\($0)") }
        XCTAssertFalse(FileManager.default.fileExists(atPath: base.appendingPathComponent("Tools").path), "nothing was copied")
        XCTAssertEqual(changes, 0)
        XCTAssertEqual(library.tools.map(\.id), ["explain", "formula-latex", "grammar-review", "table-extract", "translate"])

        // Installed once, the same tool is a duplicate of itself.
        let echo = base.appendingPathComponent("echo")
        try write(manifest("echo"), to: echo.appendingPathComponent("tool.json"))
        try library.install(echo)
        XCTAssertThrowsError(try library.install(echo)) { XCTAssertTrue("\($0)".contains("already has the id"), "\($0)") }
    }

    func testASourceFolderWithoutTheFilesItsManifestNamesIsRefused() throws {
        let source = base.appendingPathComponent("shout")
        try write(
            #"{"api":0,"id":"shout","name":"Shout","version":"1.0.0","input":["text"],"steps":[{"id":"upper","use":"./steps/upper.js"}],"view":{"use":"./view/index.html"}}"#,
            to: source.appendingPathComponent("tool.json"))
        try write("export default {};", to: source.appendingPathComponent("steps/upper.ts"))
        try write("<!doctype html>", to: source.appendingPathComponent("view/index.html"))
        XCTAssertThrowsError(try library.inspect(source)) {
            let message = ($0 as? ErrorInfo)?.message ?? ""
            XCTAssertTrue(message.contains("steps/upper.js") && message.contains("toolery build"), message)
        }
        XCTAssertThrowsError(try library.install(source))
        XCTAssertFalse(FileManager.default.fileExists(atPath: base.appendingPathComponent("Tools/shout").path), "nothing was copied")

        try write(#"exports.default = { name: "upper", run: () => ({}) };"#, to: source.appendingPathComponent("steps/upper.js"))
        XCTAssertEqual(try library.inspect(source).files, ["./steps/upper.js", "./view/index.html"])
    }

    func testTheBundledToolsDeclareTheirIcons() throws {
        let icons = library.tools.map { [$0.id, $0.icon?.symbol ?? "", $0.icon?.color ?? ""] }
        XCTAssertEqual(icons, [
            ["explain", "lightbulb", "orange"],
            ["formula-latex", "function", "purple"],
            ["grammar-review", "text.badge.checkmark", "green"],
            ["table-extract", "tablecells", "teal"],
            ["translate", "character.bubble", "blue"],
        ])
    }

    func testBundledToolsCanBeRemovedReplacedAndRestored() throws {
        let translate = try XCTUnwrap(library.tools.first { $0.id == "translate" })
        let bundledDir = try XCTUnwrap(library.directory(of: translate))
        XCTAssertFalse(library.isInstalled(translate))
        XCTAssertFalse(library.hasRemovedBundledTools)

        try library.remove(translate)
        XCTAssertEqual(library.tools.map(\.id), ["explain", "formula-latex", "grammar-review", "table-extract"])
        XCTAssertTrue(FileManager.default.fileExists(atPath: bundledDir.path), "the app bundle is untouched")
        XCTAssertTrue(library.hasRemovedBundledTools)
        XCTAssertEqual(changes, 1)

        // Persists across a fresh ToolLibrary on the same user directory.
        let fresh = ToolLibrary(host: host, discovery: library.discovery)
        XCTAssertEqual(fresh.tools.map(\.id), ["explain", "formula-latex", "grammar-review", "table-extract"])
        XCTAssertTrue(fresh.hasRemovedBundledTools)

        // Freeing the bundled id lets the user install their own tool with that id.
        let customSource = base.appendingPathComponent("Downloads/custom-translate")
        try write(manifest("translate"), to: customSource.appendingPathComponent("tool.json"))
        let custom = try library.install(customSource)
        XCTAssertTrue(library.isInstalled(custom))
        XCTAssertEqual(library.tools.map(\.id), ["explain", "formula-latex", "grammar-review", "table-extract", "translate"])
        XCTAssertFalse(library.hasRemovedBundledTools, "cannot restore while an installed tool uses that id")

        // Removing the custom tool leaves the bundled one removed until explicitly restored.
        try library.remove(custom)
        XCTAssertEqual(library.tools.map(\.id), ["explain", "formula-latex", "grammar-review", "table-extract"])
        XCTAssertTrue(library.hasRemovedBundledTools)

        try library.restoreBundled()
        XCTAssertEqual(library.tools.map(\.id), ["explain", "formula-latex", "grammar-review", "table-extract", "translate"])
        XCTAssertFalse(library.hasRemovedBundledTools)
        XCTAssertFalse(library.isInstalled(try XCTUnwrap(library.tools.first { $0.id == "translate" })))
    }
}
