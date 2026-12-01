import Foundation
import JavaScriptCore

/// Decides whether a request URL may carry a provider's credential.
///
/// The rule (how a base URL the user typed becomes an origin) exists only in
/// the gateway's `providerOrigin`, inside the core script. This checker runs
/// that script in a JSContext of its own, in its own virtual machine, that
/// never loads tool code and never creates a core, and asks
/// `tooleryCore.sameOrigin` there. The main context is not asked because
/// tool steps run in it and could tamper with built-ins the answer depends on.
///
/// On top of that, Foundation must parse the request URL to the same scheme,
/// host and port as the origin, and the URL must carry no user info, so that
/// the address URLSession connects to is the one the rule approved.
///
/// Not thread-safe: use it from one queue (the core queue).
public final class OriginChecker {
    private let context: JSContext
    private let api: JSValue

    public init(coreScript: String, sourceURL: URL? = nil) throws {
        guard let machine = JSVirtualMachine(), let context = JSContext(virtualMachine: machine) else {
            throw ErrorInfo(code: "unknown", message: "Could not create a JavaScript context for the origin check")
        }
        if #available(macOS 13.3, *) { context.isInspectable = false }
        var failure: String?
        context.exceptionHandler = { _, exception in failure = exception?.toString() }
        context.evaluateScript(coreScript, withSourceURL: sourceURL)
        guard failure == nil, let api = context.objectForKeyedSubscript("tooleryCore"), api.isObject else {
            throw ErrorInfo(code: "unknown", message: "The core script did not load for the origin check: \(failure ?? "no tooleryCore")")
        }
        self.context = context
        self.api = api
    }

    /// The origin (`scheme://host[:port]`) of a base URL as the gateway derives it.
    public func providerOrigin(_ baseUrl: String) throws -> String {
        guard let text = api.invokeMethod("providerOrigin", withArguments: [baseUrl])?.toString() else {
            throw ErrorInfo(code: "unknown", message: "providerOrigin returned nothing")
        }
        struct Origin: Decodable { let origin: String }
        return try decodeJSON(CoreResult<Origin>.self, from: text).get().origin
    }

    /// Whether `url` may carry the credential of the provider configured with `baseUrl`.
    public func allows(_ url: String, baseUrl: String) -> Bool {
        guard api.invokeMethod("sameOrigin", withArguments: [baseUrl, url])?.toBool() == true,
            let origin = try? providerOrigin(baseUrl),
            let expected = URLComponents(string: origin), let actual = URLComponents(string: url)
        else { return false }
        guard actual.user == nil, actual.password == nil, expected.user == nil, expected.password == nil else { return false }
        let scheme = actual.scheme?.lowercased()
        guard scheme == "http" || scheme == "https", scheme == expected.scheme?.lowercased(),
            let host = actual.host?.lowercased(), !host.isEmpty, host == expected.host?.lowercased()
        else { return false }
        let defaultPort = scheme == "https" ? 443 : 80
        return (actual.port ?? defaultPort) == (expected.port ?? defaultPort)
    }
}
