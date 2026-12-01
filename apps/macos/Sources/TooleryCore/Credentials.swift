import Foundation

/// Where provider API keys come from. Keys never enter JavaScript: only the
/// transport reads them, after the origin check, to attach them to a request.
public protocol CredentialStore: AnyObject {
    /// The key for a provider id, or nil when there is none. May be called on any thread.
    func credential(for providerId: String) throws -> String?
}

/// Keys held in memory. For tests and previews.
public final class MemoryCredentialStore: CredentialStore {
    private let lock = NSLock()
    private var keys: [String: String]

    public init(_ keys: [String: String] = [:]) { self.keys = keys }

    public func credential(for providerId: String) throws -> String? {
        lock.lock()
        defer { lock.unlock() }
        return keys[providerId]
    }

    public func set(_ key: String?, for providerId: String) {
        lock.lock()
        keys[providerId] = key
        lock.unlock()
    }
}

/// Keys from environment variables `TOOLERY_KEY_<ID>`, where `<ID>` is the
/// provider id in upper case with every character other than A–Z and 0–9
/// replaced by "_" (provider "my-proxy" → `TOOLERY_KEY_MY_PROXY`). The same
/// convention as the development host. For the command-line tool and scripts.
public final class EnvironmentCredentialStore: CredentialStore {
    private let environment: [String: String]

    public init(environment: [String: String] = ProcessInfo.processInfo.environment) {
        self.environment = environment
    }

    public static func variableName(for providerId: String) -> String {
        let upper = providerId.uppercased().unicodeScalars.map { scalar -> Character in
            ("A"..."Z").contains(scalar) || ("0"..."9").contains(scalar) ? Character(scalar) : "_"
        }
        return "TOOLERY_KEY_" + String(upper)
    }

    public func credential(for providerId: String) throws -> String? {
        guard let value = environment[Self.variableName(for: providerId)]?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else {
            return nil
        }
        return value
    }
}

/// The first store that has a key wins.
public final class ChainedCredentialStore: CredentialStore {
    private let stores: [CredentialStore]

    public init(_ stores: [CredentialStore]) { self.stores = stores }

    public func credential(for providerId: String) throws -> String? {
        for store in stores {
            if let key = try store.credential(for: providerId) { return key }
        }
        return nil
    }
}

/// Keys in a JSON file of provider id to key, `keys.json` next to the
/// settings file. It is kept apart from `settings.json` because the settings
/// go to the core's JavaScript and keys never do. The file is written with
/// permissions 0600 and read again on every request, so a key typed in the
/// main window (or into the file by hand) applies to the next run.
public final class FileCredentialStore: CredentialStore {
    public let url: URL
    private let lock = NSLock()

    public init(url: URL) { self.url = url }

    /// The key file that goes with a settings file.
    public convenience init(settings: URL) {
        self.init(url: settings.deletingLastPathComponent().appendingPathComponent("keys.json"))
    }

    public func credential(for providerId: String) throws -> String? {
        let key = try lock.withLock { try read() }[providerId]?.trimmingCharacters(in: .whitespacesAndNewlines)
        return key?.isEmpty == false ? key : nil
    }

    /// Stores or replaces the key; nil deletes it.
    public func set(_ key: String?, for providerId: String) throws {
        try lock.withLock {
            var keys = try read()
            keys[providerId] = key
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
            let data = try encoder.encode(keys)
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: url, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        }
    }

    /// An empty table while the file does not exist.
    private func read() throws -> [String: String] {
        guard let data = try? Data(contentsOf: url) else { return [:] }
        do {
            return try JSONDecoder().decode([String: String].self, from: data)
        } catch {
            throw ErrorInfo(code: "not_configured", message: "\(url.path) is not a JSON object of provider id to key: \(error)")
        }
    }
}
