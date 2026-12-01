import Foundation
import TooleryCore

/// One sentence for the user, in Simplified Chinese when that is the first
/// preferred language, otherwise English.
func localized(_ english: String, _ chinese: String) -> String {
    let first = Locale.preferredLanguages.first ?? "en"
    return first.hasPrefix("zh") ? chinese : english
}

func userError(_ code: String, _ english: String, _ chinese: String) -> ErrorInfo {
    ErrorInfo(code: code, message: localized(english, chinese))
}

/// Runs `body` on the main thread, synchronously.
func onMain(_ body: () -> Void) {
    if Thread.isMainThread { body() } else { DispatchQueue.main.sync(execute: body) }
}
