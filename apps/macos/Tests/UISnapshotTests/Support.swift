import Foundation

@testable import SettingsUI

/// A `UserDefaults` suite of its own, removed again by `dispose`.
final class ScratchDefaults {
    let name = "dev.toolery.snapshots.\(UUID().uuidString)"
    lazy var defaults = UserDefaults(suiteName: name)!

    func dispose() { defaults.removePersistentDomain(forName: name) }
}

/// Keys in memory: the AI Provider page shows which providers have one.
final class MemoryKeyStore: ProviderKeyStore {
    var keys: [String: String] = [:]

    func hasKey(for providerId: String) -> Bool { keys[providerId] != nil }

    func setKey(_ key: String?, for providerId: String) throws { keys[providerId] = key }
}

/// Hotkeys that are never registered with the system.
final class SilentHotkeys: HotkeyBackend {
    func listen(_ name: String, action: @escaping () -> Void) {}
    func stopListening(_ name: String) {}
    func label(_ name: String) -> String? { nil }
}
