import Foundation

/// Folder handles the core sees ("bundled/translate", "user/my-tool")
/// mapped to directories, and the one way to read files in them.
///
/// Thread-safe.
public final class ToolFolders {
    /// Files larger than this are refused; prompts and step scripts are small.
    public static let maxFileBytes = 4 * 1024 * 1024

    private let lock = NSLock()
    private var folders: [String: URL] = [:]

    public init() {}

    public func register(_ handle: String, directory: URL) {
        lock.lock()
        folders[handle] = directory.standardizedFileURL
        lock.unlock()
    }

    public func unregister(_ handle: String) {
        lock.lock()
        folders[handle] = nil
        lock.unlock()
    }

    public func directory(for handle: String) -> URL? {
        lock.lock()
        defer { lock.unlock() }
        return folders[handle]
    }

    /// Reads a UTF-8 text file at `relativePath` inside the folder `handle`.
    ///
    /// Refused with "permission_denied": an absolute path, a path with ".."
    /// segments, and a path that leaves the folder once symbolic links are
    /// resolved (a link inside the tool pointing elsewhere). A missing file,
    /// a directory, a file that is not UTF-8 or too large is "step_failed".
    public func readText(_ handle: String, _ relativePath: String) throws -> String {
        let url = try fileURL(handle, relativePath)
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), !isDirectory.boolValue else {
            throw ErrorInfo(code: "step_failed", message: "No file \"\(relativePath)\" in \(handle)")
        }
        let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.intValue ?? 0
        guard size <= Self.maxFileBytes else {
            throw ErrorInfo(code: "step_failed", message: "\"\(relativePath)\" in \(handle) is larger than \(Self.maxFileBytes) bytes")
        }
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch {
            throw ErrorInfo(code: "step_failed", message: "Could not read \"\(relativePath)\" in \(handle): \(error.localizedDescription)")
        }
        guard let text = String(data: data, encoding: .utf8) else {
            throw ErrorInfo(code: "step_failed", message: "\"\(relativePath)\" in \(handle) is not UTF-8 text")
        }
        // A byte order mark is not part of the text.
        return text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
    }

    /// The file URL for `relativePath` in the folder `handle`, refused as
    /// `readText` describes when it leads outside the folder. The file need not exist.
    public func fileURL(_ handle: String, _ relativePath: String) throws -> URL {
        guard let root = directory(for: handle) else {
            throw ErrorInfo(code: "step_failed", message: "Unknown tool folder \"\(handle)\"")
        }
        return try Self.resolve(relativePath, in: root)
    }

    /// The file URL for `relativePath` under `root`, after the checks `readText` describes.
    static func resolve(_ relativePath: String, in root: URL) throws -> URL {
        var path = relativePath
        if path.hasPrefix("./") { path.removeFirst(2) }
        let segments = path.split(separator: "/", omittingEmptySubsequences: false)
        guard !path.isEmpty, !relativePath.hasPrefix("/"), !path.contains("\0"), !path.contains("\\"),
            !segments.contains(where: { $0 == ".." }) else {
            throw ErrorInfo(code: "permission_denied", message: "\"\(relativePath)\" is not a path inside the tool folder")
        }
        let realRoot = root.resolvingSymlinksInPath().standardizedFileURL
        let target = realRoot.appendingPathComponent(path).standardizedFileURL
        let realTarget = target.resolvingSymlinksInPath().standardizedFileURL
        let rootPath = realRoot.path.hasSuffix("/") ? realRoot.path : realRoot.path + "/"
        guard realTarget.path.hasPrefix(rootPath) else {
            throw ErrorInfo(code: "permission_denied", message: "\"\(relativePath)\" leads outside the tool folder")
        }
        return realTarget
    }
}

/// Finds the bundled tools and the user's tools and reads their manifests
/// for `CoreHost.loadTools`. Both are found and loaded the same way; the
/// only difference is the folder they are in. Validation happens in the
/// core; this only lists files.
///
/// Layout:
///
///     <bundled>/<name>/tool.json   shipped in the app's resources
///     <user>/<name>/tool.json      installed by the user
///
/// The bundled tools come first, so a user's tool cannot take the id of one.
public struct ToolDiscovery {
    public var bundledDirectory: URL?
    public var userDirectory: URL?

    /// `~/Library/Application Support/Toolery/Tools`, next to the settings file.
    public static var defaultUserDirectory: URL {
        SettingsStore.defaultURL.deletingLastPathComponent().appendingPathComponent("Tools", isDirectory: true)
    }

    public static let manifestName = "tool.json"
    /// File in `userDirectory` listing bundled tool folder names the user removed.
    public static let removedBundledFileName = ".removed-bundled.json"

    public init(bundledDirectory: URL?, userDirectory: URL? = nil) {
        self.bundledDirectory = bundledDirectory
        self.userDirectory = userDirectory
    }

    public struct Found {
        public var request: LoadToolsRequest
        /// Files that could not even be read (unreadable, not UTF-8).
        public var unreadable: [String]
    }

    /// File storing removed bundled tool folder names, when a user directory is configured.
    public var removedBundledURL: URL? {
        userDirectory?.appendingPathComponent(Self.removedBundledFileName)
    }

    /// Bundled tool folder names the user chose to remove.
    public func removedBundledNames() -> Set<String> {
        guard let url = removedBundledURL,
            let data = try? Data(contentsOf: url),
            let names = try? JSONDecoder().decode([String].self, from: data)
        else { return [] }
        return Set(names)
    }

    /// Lists every tool folder and registers its handle with `folders`.
    public func discover(into folders: ToolFolders) -> Found {
        var tools: [ManifestSource] = []
        var unreadable: [String] = []
        let removedBundled = removedBundledNames()
        for (prefix, directory) in [("bundled", bundledDirectory), ("user", userDirectory)] {
            guard let directory else { continue }
            for name in Self.sortedEntries(directory) {
                if prefix == "bundled" && removedBundled.contains(name) { continue }
                let folder = directory.appendingPathComponent(name, isDirectory: true)
                guard FileManager.default.fileExists(atPath: folder.appendingPathComponent(Self.manifestName).path) else { continue }
                let handle = "\(prefix)/\(name)"
                folders.register(handle, directory: folder)
                do {
                    let text = try folders.readText(handle, Self.manifestName)
                    tools.append(ManifestSource(folder: handle, file: "\(handle)/\(Self.manifestName)", text: text))
                } catch {
                    unreadable.append("\(handle)/\(Self.manifestName): \(error)")
                }
            }
        }
        return Found(request: LoadToolsRequest(tools: tools), unreadable: unreadable)
    }

    /// Whether the folder handle names one of the user's tools.
    public static func isUserFolder(_ handle: String) -> Bool { handle.hasPrefix("user/") }

    /// Folder name of a bundled tool handle ("bundled/<name>"), or nil.
    public static func bundledFolderName(_ handle: String) -> String? {
        let prefix = "bundled/"
        guard handle.hasPrefix(prefix) else { return nil }
        let name = String(handle.dropFirst(prefix.count))
        return name.isEmpty ? nil : name
    }

    private static func sortedEntries(_ directory: URL) -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []).filter { !$0.hasPrefix(".") }.sorted()
    }
}
