import Foundation
import TooleryCore

/// One tool parameter as the tools page shows it (`ParamSpec` of
/// packages/protocol/src/tool.ts). Drawn the same way for every tool.
struct ParamField: Equatable {
    enum Kind: Equatable {
        /// Value and label of each option.
        case choice([Option])
        case toggle
        case number
        case text(multiline: Bool)
    }

    struct Option: Equatable {
        var value: String
        var label: String
    }

    var name: String
    var label: String
    var kind: Kind
    /// The manifest's default; a value equal to it is not stored.
    var defaultValue: JSONValue

    /// The tool's parameters in declaration order. Specs of unknown types are left out.
    static func fields(of tool: ToolSummary, language: String) -> [ParamField] {
        tool.paramOrder.compactMap { name in
            tool.params[name].flatMap { parse(name: name, spec: $0, language: language) }
        }
    }

    static func parse(name: String, spec: JSONValue, language: String) -> ParamField? {
        let label = localizedText(spec["label"], locale: language)
        let kind: Kind
        switch spec["type"]?.stringValue {
        case "enum":
            kind = .choice((spec["options"]?.arrayValue ?? []).compactMap { option in
                guard let value = option["value"]?.stringValue else { return nil }
                let text = localizedText(option["label"], locale: language)
                return Option(value: value, label: text.isEmpty ? value : text)
            })
        case "boolean": kind = .toggle
        case "number": kind = .number
        case "string": kind = .text(multiline: spec["multiline"]?.boolValue ?? false)
        default: return nil
        }
        return ParamField(name: name, label: label.isEmpty ? name : label, kind: kind, defaultValue: spec["default"] ?? .null)
    }
}

/// Parameter values in `AppSettings.toolParams[toolId][name]`.
enum ToolParams {
    /// The stored value, or the default.
    static func value(of field: ParamField, tool toolId: String, in settings: AppSettings) -> JSONValue {
        settings.toolParams[toolId]?[field.name] ?? field.defaultValue
    }

    /// Stores `value`; a value equal to the default removes the key, and a
    /// tool left with no values is removed too.
    static func set(_ value: JSONValue, of field: ParamField, tool toolId: String, in settings: inout AppSettings) {
        var values = settings.toolParams[toolId] ?? [:]
        // Not `= nil`: JSONValue is nil-literal convertible, which would store `.null`.
        if value == field.defaultValue {
            values.removeValue(forKey: field.name)
        } else {
            values[field.name] = value
        }
        settings.toolParams[toolId] = values.isEmpty ? nil : values
    }
}
