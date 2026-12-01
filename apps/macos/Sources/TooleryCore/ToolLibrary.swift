import Foundation

/// The tools of one core: the bundled ones and the user's, found by one
/// `ToolDiscovery` and loaded the same way, and the installing and removing
/// of the user's tools. The core validates every manifest; this class only
/// moves folders and reloads.
///
/// Not thread-safe: use it from one thread (the app's main thread).
public final class ToolLibrary {
    public let host: CoreHost
    public let discovery: ToolDiscovery
    /// The last load: bundled tools first, then the user's.
    public private(set) var loaded = LoadToolsResult(tools: [], problems: [])
    /// Called after every reload, on the thread that caused it.
    public var onChange: (() -> Void)?

    public var tools: [ToolSummary] { loaded.tools }

    /// Loads the tools at once.
    public init(host: CoreHost, discovery: ToolDiscovery) {
        self.host = host
        self.discovery = discovery
        reload()
    }

    /// Finds and loads every tool again. Files that cannot be read and
    /// manifests the core rejects are logged and left out.
    @discardableResult
    public func reload() -> LoadToolsResult {
        let found = discovery.discover(into: host.folders)
        let logger = host.configuration.logger
        for problem in found.unreadable { logger.log(.warn, "Unreadable tool file: \(problem)", dataJSON: "") }
        loaded = host.loadTools(found.request)
        for problem in loaded.problems { logger.log(.warn, problem.description, dataJSON: "") }
        onChange?()
        return loaded
    }

    /// Whether the tool is one the user installed (as opposed to bundled).
    public func isInstalled(_ tool: ToolSummary) -> Bool { ToolDiscovery.isUserFolder(tool.folder) }

    /// Whether any removed bundled tool can be restored without colliding with an installed tool.
    public var hasRemovedBundledTools: Bool { !restorableBundledNames().isEmpty }

    /// The folder the tool was loaded from.
    public func directory(of tool: ToolSummary) -> URL? { host.folders.directory(for: tool.folder) }

    /// What the core makes of the tool in `folder` if it were installed:
    /// its summary, or the problem: a broken manifest or an id another tool
    /// already has (the core's words), or a file the manifest names that is
    /// not in the folder, as in a tool's source folder before `toolery build`.
    /// Nothing is copied or kept.
    public func inspect(_ folder: URL) throws -> ToolSummary {
        let handle = "candidate"
        let file = "\(folder.lastPathComponent)/\(ToolDiscovery.manifestName)"
        guard FileManager.default.fileExists(atPath: folder.appendingPathComponent(ToolDiscovery.manifestName).path) else {
            throw ErrorInfo(code: "invalid_manifest", message: "\(folder.path) has no \(ToolDiscovery.manifestName)")
        }
        host.folders.register(handle, directory: folder)
        defer { host.folders.unregister(handle) }
        let text = try host.folders.readText(handle, ToolDiscovery.manifestName)
        let found = discovery.discover(into: host.folders)
        let trial = host.tryTools(found.request, adding: ManifestSource(folder: handle, file: file, text: text))
        if let problem = trial.problems.first(where: { $0.file == file }) {
            throw ErrorInfo(code: problem.code, message: problem.message)
        }
        guard let summary = trial.tools.first(where: { $0.folder == handle }) else {
            throw ErrorInfo(code: "invalid_manifest", message: "The core did not load \(file)")
        }
        for path in summary.files where !FileManager.default.fileExists(atPath: try host.folders.fileURL(handle, path).path) {
            throw ErrorInfo(
                code: "invalid_manifest",
                message: "\(folder.lastPathComponent) has no \(path.dropFirst(2)), which its \(ToolDiscovery.manifestName) names. "
                    + "Run `toolery build` on the tool and install the folder the build writes.")
        }
        return summary
    }

    /// Checks the tool in `folder` (`inspect`), copies the folder into the
    /// user's tools folder under the tool's id and reloads. Returns the
    /// installed tool.
    @discardableResult
    public func install(_ folder: URL) throws -> ToolSummary {
        let candidate = try inspect(folder)
        guard let userDirectory = discovery.userDirectory else {
            throw ErrorInfo(code: "not_configured", message: "There is no folder for installed tools")
        }
        let destination = userDirectory.appendingPathComponent(candidate.id, isDirectory: true)
        guard !FileManager.default.fileExists(atPath: destination.path) else {
            throw ErrorInfo(code: "bad_request", message: "\(destination.path) already exists")
        }
        do {
            try FileManager.default.createDirectory(at: userDirectory, withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: folder, to: destination)
        } catch {
            try? FileManager.default.removeItem(at: destination)
            throw ErrorInfo(code: "unknown", message: "Could not copy the tool: \(error.localizedDescription)")
        }
        reload()
        guard let installed = tools.first(where: { $0.id == candidate.id && isInstalled($0) }) else {
            let problem = loaded.problems.first { $0.toolId == candidate.id }
            throw ErrorInfo(code: "invalid_manifest", message: problem?.message ?? "\(candidate.id) did not load after copying")
        }
        return installed
    }

    /// Removes a tool and reloads. Deletes an installed tool's folder; for a
    /// bundled tool, records it as removed so it is skipped on load without
    /// modifying the app bundle.
    public func remove(_ tool: ToolSummary) throws {
        if isInstalled(tool) {
            guard let directory = directory(of: tool) else {
                throw ErrorInfo(code: "not_configured", message: "Unknown folder for \(tool.id)")
            }
            do {
                try FileManager.default.removeItem(at: directory)
            } catch {
                throw ErrorInfo(code: "unknown", message: "Could not remove \(directory.path): \(error.localizedDescription)")
            }
            host.folders.unregister(tool.folder)
            reload()
            return
        }
        guard let name = ToolDiscovery.bundledFolderName(tool.folder) else {
            throw ErrorInfo(code: "permission_denied", message: "\(tool.id) cannot be removed")
        }
        var removed = discovery.removedBundledNames()
        removed.insert(name)
        try writeRemovedBundled(removed)
        host.folders.unregister(tool.folder)
        reload()
    }

    /// Restores removed bundled tools whose ids are not taken by an installed tool, and reloads.
    public func restoreBundled() throws {
        let restorable = restorableBundledNames()
        guard !restorable.isEmpty else { return }
        let remaining = discovery.removedBundledNames().subtracting(restorable)
        try writeRemovedBundled(remaining)
        reload()
    }

    private func restorableBundledNames() -> Set<String> {
        guard let bundledDirectory = discovery.bundledDirectory else { return [] }
        let installedIds = Set(tools.filter(isInstalled).map(\.id))
        return discovery.removedBundledNames().filter { name in
            guard !installedIds.contains(name) else { return false }
            let manifest = bundledDirectory
                .appendingPathComponent(name, isDirectory: true)
                .appendingPathComponent(ToolDiscovery.manifestName)
            return FileManager.default.fileExists(atPath: manifest.path)
        }
    }

    private func writeRemovedBundled(_ names: Set<String>) throws {
        guard let userDirectory = discovery.userDirectory, let url = discovery.removedBundledURL else {
            throw ErrorInfo(code: "not_configured", message: "There is no folder for installed tools")
        }
        if names.isEmpty {
            if FileManager.default.fileExists(atPath: url.path) {
                do {
                    try FileManager.default.removeItem(at: url)
                } catch {
                    throw ErrorInfo(code: "unknown", message: "Could not update \(url.path): \(error.localizedDescription)")
                }
            }
            return
        }
        do {
            try FileManager.default.createDirectory(at: userDirectory, withIntermediateDirectories: true)
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            let data = try encoder.encode(names.sorted())
            try data.write(to: url, options: .atomic)
        } catch {
            throw ErrorInfo(code: "unknown", message: "Could not save removed bundled tools: \(error.localizedDescription)")
        }
    }
}
