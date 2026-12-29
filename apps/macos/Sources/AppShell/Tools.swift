import AppContracts
import Foundation
import TooleryCore

// The rules behind the tool list, the input a tool gets, the actions' payloads
// and the parameter controls: plain functions, so they can be tested.

enum ToolList {
    /// The enabled tools in the user's order. Entries for tools that are not loaded are skipped.
    static func enabled(_ tools: [ToolSummary], entries: [ToolEntry]) -> [ToolSummary] {
        let byId = Dictionary(tools.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var seen = Set<String>()
        return entries.compactMap { entry in
            guard entry.enabled, seen.insert(entry.toolId).inserted else { return nil }
            return byId[entry.toolId]
        }
    }

    /// `selected` when it is a row, otherwise the first row; nil when there are none.
    static func normalize(selected: Int?, count: Int) -> Int? {
        if let selected, (0..<count).contains(selected) { return selected }
        return count > 0 ? 0 : nil
    }

    /// One row up (-1) or down from `selected`, staying put at the ends.
    static func move(from selected: Int?, by step: Int, count: Int) -> Int? {
        guard count > 0 else { return nil }
        guard let selected else { return 0 }
        return min(max(selected + step, 0), count - 1)
    }

    /// The first non-empty line of the selection, trimmed and cut to `limit`
    /// characters with an ellipsis. Nil when the text is only whitespace.
    static func preview(_ text: String, limit: Int = 60) -> String? {
        guard let line = text.split(whereSeparator: \.isNewline).lazy
            .map({ $0.trimmingCharacters(in: .whitespaces) }).first(where: { !$0.isEmpty })
        else { return nil }
        return line.count > limit ? String(line.prefix(limit)) + "…" : line
    }
}

/// What a tool needs before it can start.
enum InputChoice: Equatable {
    /// The tool takes only images and there is no screenshot yet: let the user pick a region.
    case captureRegion
    /// The screenshot, as an image.
    case image(ImageRef)
    /// The screenshot, but the tool takes only text: recognise its text first.
    case recognize(ImageRef)
    /// Text: the selection, or what the user typed into the panel.
    case text(String, InputSource)

    /// Picking a tool in the panel. `entry` is the manifest's `panel`: with
    /// "screenshot" the user picks a screen region first (unless a screenshot
    /// was already taken in the panel), as with the tool's screenshot hotkey.
    /// Otherwise it is the tool's hotkey and never takes a screenshot: a
    /// screenshot taken in the panel, the selection or the typed text, and
    /// nil (stay in the panel, to type) when there is none of these.
    static func panel(entry: String?, inputs: [String], text: (String, InputSource)?, typed: String, screenshot: ImageRef?) -> InputChoice? {
        if entry == "screenshot" && screenshot == nil { return .captureRegion }
        let choice = choose(inputs: inputs, text: text, typed: typed, screenshot: screenshot)
        return entry != "screenshot" && choice == .captureRegion ? nil : choice
    }

    /// A tool's hotkey, which never takes a screenshot: nil when there is
    /// nothing to work on (no selection, or a tool that takes only images),
    /// and the panel opens on the tool instead, for the user to type into.
    static func hotkey(inputs: [String], text: (String, InputSource)?) -> InputChoice? {
        let choice = choose(inputs: inputs, text: text, typed: "", screenshot: nil)
        return choice == .captureRegion ? nil : choice
    }

    /// The common rule. `text` is the selection. With a screenshot, a tool
    /// that takes images gets it and a text tool gets its recognised text.
    /// Otherwise a tool that takes text gets `text`, or else what the user
    /// typed into the panel. With none of these (or for an image-only tool)
    /// the user picks a screen region first.
    static func choose(inputs: [String], text: (String, InputSource)?, typed: String, screenshot: ImageRef?) -> InputChoice {
        if let screenshot { return inputs.contains("image") ? .image(screenshot) : .recognize(screenshot) }
        if inputs.contains("text") {
            if let text { return .text(text.0, text.1) }
            if !typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return .text(typed, .typed) }
        }
        return .captureRegion
    }
}

/// Reads the payloads of host actions (packages/protocol/src/view.ts):
/// copy, replace-selection and insert-after-selection carry `{ text }`,
/// open-url carries `{ url }`, speak carries `{ text, language? }`, close carries nothing.
enum ActionPayload {
    struct Speech: Equatable {
        /// Empty (or only whitespace) means: stop.
        var text: String
        var language: String?
    }

    static func speech(_ payload: JSONValue) -> Result<Speech, ErrorInfo> {
        text(payload).map { Speech(text: $0, language: payload["language"]?.stringValue) }
    }

    static func text(_ payload: JSONValue) -> Result<String, ErrorInfo> {
        guard let text = payload["text"]?.stringValue else { return .failure(ErrorInfo(code: "bad_request", message: "The payload has no \"text\" string")) }
        return .success(text)
    }

    /// Only http and https addresses are opened.
    static func webURL(_ payload: JSONValue) -> Result<URL, ErrorInfo> {
        guard let text = payload["url"]?.stringValue else { return .failure(ErrorInfo(code: "bad_request", message: "The payload has no \"url\" string")) }
        guard let url = URL(string: text), let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https", url.host?.isEmpty == false else {
            return .failure(ErrorInfo(code: "permission_denied", message: "Only http and https addresses are opened"))
        }
        return .success(url)
    }
}

/// A tool parameter offered as a native control (`ParamSpec` of packages/protocol/src/tool.ts).
struct ParamField: Equatable {
    enum Kind: Equatable {
        /// Value and label of each option.
        case choice([Option])
        case toggle
        case number(min: Double?, max: Double?)
        case text
    }

    struct Option: Equatable {
        var value: String
        var label: String
    }

    var name: String
    var label: String
    var kind: Kind

    /// Nil for a spec of an unknown type. Labels in the interface language;
    /// a parameter or option without a label shows its name or value.
    static func parse(name: String, spec: JSONValue, locale: String) -> ParamField? {
        let label = localizedText(spec["label"], locale: locale) ?? name
        switch spec["type"]?.stringValue {
        case "enum":
            let options = (spec["options"]?.arrayValue ?? []).compactMap { option -> Option? in
                guard let value = option["value"]?.stringValue else { return nil }
                return Option(value: value, label: localizedText(option["label"], locale: locale) ?? value)
            }
            return ParamField(name: name, label: label, kind: .choice(options))
        case "boolean":
            return ParamField(name: name, label: label, kind: .toggle)
        case "number":
            return ParamField(name: name, label: label, kind: .number(min: spec["min"]?.numberValue, max: spec["max"]?.numberValue))
        case "string":
            return ParamField(name: name, label: label, kind: .text)
        default:
            return nil
        }
    }

    /// The value to rerun with for what the user typed into a number or text field. Nil for a number that does not parse.
    func value(fromTyped text: String) -> JSONValue? {
        switch kind {
        case .number:
            guard let number = Double(text.trimmingCharacters(in: .whitespaces)) else { return nil }
            return .number(number)
        default:
            return .string(text)
        }
    }
}

/// `display` for a number value: no ".0" for whole numbers.
func displayNumber(_ value: Double) -> String {
    value.rounded() == value && abs(value) < 1e15 ? String(Int64(value)) : String(value)
}
