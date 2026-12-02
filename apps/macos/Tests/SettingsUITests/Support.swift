import AppContracts
import AppKit
import Foundation
import TooleryCore
@testable import SettingsUI

/// A fresh directory for one test, under TOOLERY_TEST_TMP when set.
func makeTemporaryDirectory(_ name: String = #function) throws -> URL {
    let base = ProcessInfo.processInfo.environment["TOOLERY_TEST_TMP"].map { URL(fileURLWithPath: $0, isDirectory: true) }
        ?? FileManager.default.temporaryDirectory.appendingPathComponent("toolery-tests", isDirectory: true)
    let safe = name.filter { $0.isLetter || $0.isNumber }
    let url = base.appendingPathComponent("\(safe)-\(UUID().uuidString.prefix(8))", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

/// A `UserDefaults` suite of its own, removed again by `dispose`.
final class ScratchDefaults {
    let name = "dev.toolery.tests.\(UUID().uuidString)"
    lazy var defaults = UserDefaults(suiteName: name)!

    func dispose() { defaults.removePersistentDomain(forName: name) }
}

/// A tool summary as the core would list it.
func tool(_ id: String, input: [String] = ["text"], params: [String: Any] = [:]) -> ToolSummary {
    let object: [String: Any] = [
        "id": id, "name": id, "displayName": id, "version": "1.0.0", "folder": "bundled/\(id)", "input": input, "panel": "hotkey",
        "params": params, "paramOrder": params.keys.sorted(), "actions": [], "view": ["use": "core/markdown"], "files": [],
    ]
    let data = try! JSONSerialization.data(withJSONObject: object)
    return try! JSONDecoder().decode(ToolSummary.self, from: data)
}

/// A core on the bundled core.js whose bundled tools are the manifests
/// given (id to the JSON spliced into the manifest), written to `directory`.
/// User tools go to `directory/Tools`. Shut the host down after the test.
func makeLibrary(in directory: URL, tools: [(String, String)]) throws -> ToolLibrary {
    let bundled = directory.appendingPathComponent("Bundled", isDirectory: true)
    for (id, extra) in tools {
        let folder = bundled.appendingPathComponent(id, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data(manifest(id, extra: extra).utf8).write(to: folder.appendingPathComponent("tool.json"))
    }
    let host = try CoreHost.bundled(settings: { HostSettings() }, credentials: MemoryCredentialStore(), logger: RecordingLogger())
    return ToolLibrary(host: host, discovery: ToolDiscovery(bundledDirectory: bundled, userDirectory: directory.appendingPathComponent("Tools", isDirectory: true)))
}

/// A minimal valid manifest; `extra` is spliced into the object.
func manifest(_ id: String, extra: String = "") -> String {
    #"{"api":0,"id":"\#(id)","name":"\#(id)","version":"1.0.0","input":["text"],"steps":[],"view":{"use":"core/markdown"}\#(extra)}"#
}

final class MemoryKeyStore: ProviderKeyStore {
    var keys: [String: String] = [:]

    func hasKey(for providerId: String) -> Bool { keys[providerId] != nil }

    func setKey(_ key: String?, for providerId: String) throws { keys[providerId] = key }
}

/// Records which names are listened to; `press` plays a hotkey.
final class RecordingHotkeys: HotkeyBackend {
    var actions: [String: () -> Void] = [:]
    var log: [String] = []
    /// The names shown on menu items, in order.
    var shown: [String] = []

    func listen(_ name: String, action: @escaping () -> Void) {
        actions[name] = action
        log.append("+\(name)")
    }

    func stopListening(_ name: String) {
        actions[name] = nil
        log.append("-\(name)")
    }

    func showShortcut(_ name: String, in item: NSMenuItem) { shown.append(name) }

    func press(_ name: String) { actions[name]?() }
}

/// Answers every check at once with what `answer` gives, and records the providers asked.
final class InstantChecker: ProviderChecker {
    var asked: [String] = []
    var answer: (String) -> Result<ProviderCheck, ErrorInfo> = { .success(ProviderCheck(provider: $0, model: "m", latencyMs: 1234, text: "OK")) }

    func check(_ providerId: String, completion: @escaping (Result<ProviderCheck, ErrorInfo>) -> Void) {
        asked.append(providerId)
        completion(answer(providerId))
    }
}
