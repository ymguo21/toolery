import Foundation
import TooleryCore
import WebKit

/// The pages a panel shows, served to the web view under `toolery-view:`.
/// Each view has an origin of its own, and the two kinds can never share one:
///
///     toolery-view://core.<name>/…   a core view ("core/<name>" in a manifest),
///                                    from Views/<name> in this target's resources
///     toolery-view://tool.<id>/…     a tool's own view ("./view/index.html"),
///                                    from the folder that contains that page
///
/// Names and tool ids are lower-case letters, digits and "-", never a dot.
enum ViewFiles {
    static let scheme = "toolery-view"

    /// The core views in this target's resources (put there by scripts/bundle-resources.sh).
    static var coreDirectory: URL? { Bundle.module.url(forResource: "Views", withExtension: nil) }

    /// Where a manifest's `view.use` is served from.
    enum Location: Equatable {
        /// A core view, by name.
        case core(String)
        /// A tool's own page: the folder holding it (relative to the tool's
        /// folder, "" for the folder itself) and the page's file name.
        case tool(directory: String, page: String)

        var isCore: Bool { if case .core = self { true } else { false } }
    }

    private static func isName(_ text: Substring) -> Bool {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-")
        return !text.isEmpty && text.unicodeScalars.allSatisfy(allowed.contains)
    }

    /// Nil for anything that is neither "core/<name>" nor "./<path>" without
    /// "..", empty segments or a backslash.
    static func location(_ use: String) -> Location? {
        if use.hasPrefix("core/") {
            let name = use.dropFirst("core/".count)
            return isName(name) ? .core(String(name)) : nil
        }
        guard use.hasPrefix("./"), !use.contains("\\"), !use.contains("\0") else { return nil }
        let segments = use.dropFirst(2).split(separator: "/", omittingEmptySubsequences: false)
        guard let page = segments.last, !segments.contains(where: { $0.isEmpty || $0 == ".." || $0 == "." }) else { return nil }
        return .tool(directory: segments.dropLast().joined(separator: "/"), page: String(page))
    }

    /// The page to load for a tool's view.
    static func pageURL(toolId: String, location: Location) -> URL? {
        var components = URLComponents()
        components.scheme = scheme
        switch location {
        case .core(let name):
            components.host = "core.\(name)"
            components.path = "/index.html"
        case .tool(_, let page):
            guard isName(Substring(toolId)) else { return nil }
            components.host = "tool.\(toolId)"
            components.path = "/" + page
        }
        return components.url
    }

    /// Sent with every page, on top of the `<meta>` policy the views carry themselves.
    static let contentSecurityPolicy = [
        "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self' data: blob:",
        "connect-src 'none'", "media-src 'none'", "object-src 'none'", "frame-src 'none'", "child-src 'none'",
        "worker-src 'none'", "form-action 'none'", "base-uri 'none'",
    ].joined(separator: "; ")

    /// MIME type by extension. Unknown files go out as bytes, which WebKit neither runs nor styles with.
    static func mimeType(forExtension ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "ttf": return "font/ttf"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }

    /// The file `path` (already percent-decoded, as `URL.path` gives it) names
    /// inside `root`. With `page`, "/" means index.html. Nil when the path,
    /// after "." and ".." are resolved and symbolic links followed, leaves `root`.
    static func resolve(path: String, under root: URL, page: Bool = true) -> URL? {
        var path = path
        if page, path.isEmpty || path.hasSuffix("/") { path += "index.html" }
        let base = root.standardizedFileURL.resolvingSymlinksInPath()
        let file = base.appendingPathComponent(path).standardizedFileURL.resolvingSymlinksInPath()
        let prefix = base.path.hasSuffix("/") ? base.path : base.path + "/"
        return file.path.hasPrefix(prefix) ? file : nil
    }

    /// Status, MIME type and body for a request: 200 with the file, 403 for a
    /// path that leaves the view's folder, 404 for an unknown view or file.
    /// `root` gives the folder a host ("core.markdown", "tool.translate") is served from.
    static func response(for url: URL, root: (String) -> URL?) -> (status: Int, mime: String, body: Data) {
        guard let host = url.host, let directory = root(host) else { return (404, "text/plain; charset=utf-8", Data("not found".utf8)) }
        guard let file = resolve(path: url.path, under: directory) else {
            return (403, "text/plain; charset=utf-8", Data("forbidden".utf8))
        }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory), !isDirectory.boolValue, let data = try? Data(contentsOf: file) else {
            return (404, "text/plain; charset=utf-8", Data("not found".utf8))
        }
        return (200, mimeType(forExtension: file.pathExtension), data)
    }
}

/// Serves `toolery-view:` from the core views and from the folders of the
/// tools' own views. Used on the main thread.
final class ViewSchemeHandler: NSObject, WKURLSchemeHandler {
    let coreViews: URL
    /// Per tool id, the folder its own view page is in; set whenever the tools are loaded.
    var toolViews: [String: URL] = [:]

    init(coreViews: URL) { self.coreViews = coreViews }

    /// The folder for a host of the scheme, or nil for an unknown one.
    func root(forHost host: String) -> URL? {
        if host.hasPrefix("core."), ViewFiles.location("core/" + host.dropFirst("core.".count)) != nil {
            return coreViews.appendingPathComponent(String(host.dropFirst("core.".count)), isDirectory: true)
        }
        if host.hasPrefix("tool.") { return toolViews[String(host.dropFirst("tool.".count))] }
        return nil
    }

    /// The folders of the tools' own views: for each tool with a "./" view,
    /// the folder holding the page, resolved under the tool's folder (with
    /// symbolic links followed; one that leads outside is left out).
    static func toolViews(_ tools: [ToolSummary], folders: ToolFolders) -> [String: URL] {
        var result: [String: URL] = [:]
        for tool in tools {
            guard case .tool(let directory, _)? = ViewFiles.location(tool.view.use), let folder = folders.directory(for: tool.folder) else { continue }
            if directory.isEmpty {
                result[tool.id] = folder.standardizedFileURL.resolvingSymlinksInPath()
            } else if let resolved = ViewFiles.resolve(path: directory, under: folder, page: false) {
                result[tool.id] = resolved
            }
        }
        return result
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        let (status, mime, body) = ViewFiles.response(for: url) { self.root(forHost: $0) }
        var headers = ["Content-Type": mime, "Content-Length": String(body.count), "Cache-Control": "no-store"]
        if mime.hasPrefix("text/html") { headers["Content-Security-Policy"] = ViewFiles.contentSecurityPolicy }
        task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(body)
        task.didFinish()
    }

    // Every response is complete when `start` returns, so there is never anything to stop.
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// Blocks every network load of the pages, behind the content security
/// policy. Content rule regular expressions have no alternation, hence one
/// rule per scheme.
enum NetworkBlock {
    static let rules = #"""
    [{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}},
     {"trigger":{"url-filter":"^wss?://"},"action":{"type":"block"}},
     {"trigger":{"url-filter":"^ftp://"},"action":{"type":"block"}}]
    """#

    static func compile(completion: @escaping (WKContentRuleList?) -> Void) {
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "block-network", encodedContentRuleList: rules) { list, error in
            if let error { NSLog("Toolery: the network block rules did not compile: \(error)") }
            completion(list)
        }
    }
}
