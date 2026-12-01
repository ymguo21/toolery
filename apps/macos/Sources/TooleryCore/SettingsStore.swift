import Foundation

/// The settings file: `AppSettings` as JSON, edited by the main window (or
/// by hand). What the core gets is made from it by `CoreSettings.make`.
///
/// Thread-safe. The file is read again whenever it changed on disk, so edits
/// apply from the next run without restarting.
public final class SettingsStore {
    /// `~/Library/Application Support/Toolery/settings.json`.
    public static var defaultURL: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
        return base.appendingPathComponent("Toolery", isDirectory: true).appendingPathComponent("settings.json")
    }

    public let url: URL
    private let lock = NSLock()
    private var cached: AppSettings
    private var cachedStamp: Date?
    private var lastProblem: String?
    private let fallback: AppSettings

    /// `fallback` is used while the file is missing or broken.
    public init(url: URL = SettingsStore.defaultURL, fallback: AppSettings = AppSettings()) {
        self.url = url
        self.fallback = fallback
        self.cached = fallback
    }

    /// The current settings. A missing file gives the fallback; a broken file
    /// gives the fallback too, and `problem` says why.
    public func current() -> AppSettings {
        lock.lock()
        defer { lock.unlock() }
        reloadIfChanged()
        return cached
    }

    /// Why the file could not be used, if it could not.
    public var problem: String? {
        lock.lock()
        defer { lock.unlock() }
        reloadIfChanged()
        return lastProblem
    }

    /// Writes the file atomically.
    public func save(_ settings: AppSettings) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        let data = try encoder.encode(settings)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url, options: .atomic)
        lock.lock()
        cached = settings
        cachedStamp = modificationDate()
        lastProblem = nil
        lock.unlock()
    }

    private func modificationDate() -> Date? {
        (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date
    }

    private func reloadIfChanged() {
        let stamp = modificationDate()
        guard let stamp else {
            cached = fallback
            cachedStamp = nil
            lastProblem = nil
            return
        }
        if stamp == cachedStamp { return }
        cachedStamp = stamp
        do {
            cached = try JSONDecoder().decode(AppSettings.self, from: Data(contentsOf: url))
            lastProblem = nil
        } catch {
            cached = fallback
            lastProblem = "\(url.path) is not valid settings JSON: \(error)"
        }
    }
}
