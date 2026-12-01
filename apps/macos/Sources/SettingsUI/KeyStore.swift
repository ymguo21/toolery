import Foundation
import TooleryCore

/// Where the settings window keeps provider keys. The window only ever asks
/// whether a key exists; it never shows one.
protocol ProviderKeyStore: AnyObject {
    func hasKey(for providerId: String) -> Bool
    /// Stores or replaces the key; nil deletes it.
    func setKey(_ key: String?, for providerId: String) throws
}

/// The key file the core reads keys from.
extension FileCredentialStore: ProviderKeyStore {
    func hasKey(for providerId: String) -> Bool {
        ((try? credential(for: providerId)) ?? nil) != nil
    }

    func setKey(_ key: String?, for providerId: String) throws {
        try set(key, for: providerId)
    }
}
