import Foundation

/// A selection read through Accessibility.
public struct AXSelectionRead {
    public var text: String
    /// The element that reported it: the focused element or one of its ancestors.
    public var element: AXHandle
    /// 0 = the focused element itself, n = its n-th ancestor.
    public var depth: Int
    /// `AXSelectedTextRange` of `element`, when it has one.
    public var range: UTF16Range?
}

/// Result of reading the selection through Accessibility.
public enum AXReadResult {
    case text(AXSelectionRead)
    /// Some attribute answered, but with an empty or whitespace-only string.
    case empty
    /// No attribute on the element or its ancestors gave a selection.
    case unavailable

    public var read: AXSelectionRead? { if case let .text(read) = self { return read } else { return nil } }
}

/// Slices `text` by a UTF-16 range, clamping it to the string first.
/// Some apps report a range past the end of `AXValue`; CoreFoundation would
/// abort on that. A range that splits a surrogate pair yields U+FFFD there.
public func sliceUTF16(_ text: String, _ range: UTF16Range) -> String {
    let utf16 = Array(text.utf16)
    let start = min(max(range.location, 0), utf16.count)
    let end = min(max(range.location + max(range.length, 0), start), utf16.count)
    return String(decoding: utf16[start..<end], as: UTF16.self)
}

/// `text` with `range` (UTF-16, clamped) replaced by `replacement`.
public func replacingUTF16(_ text: String, _ range: UTF16Range, with replacement: String) -> String {
    let utf16 = Array(text.utf16)
    let start = min(max(range.location, 0), utf16.count)
    let end = min(max(range.location + max(range.length, 0), start), utf16.count)
    let result = Array(utf16[..<start]) + Array(replacement.utf16) + Array(utf16[end...])
    return String(decoding: result, as: UTF16.self)
}

func isBlank(_ text: String) -> Bool {
    text.unicodeScalars.allSatisfy { CharacterSet.whitespacesAndNewlines.contains($0) }
}

/// Reads the selected text of a focused element, trying three attributes on the
/// element and then on up to `ancestorDepth` ancestors:
/// `AXSelectedText` → `AXSelectedTextMarkerRange` + `AXStringForTextMarkerRange`
/// (WebKit, Chromium) → `AXValue` sliced by `AXSelectedTextRange`.
public struct AXTextReader {
    let backend: AccessibilityBackend
    let ancestorDepth: Int

    public init(backend: AccessibilityBackend, ancestorDepth: Int) {
        self.backend = backend
        self.ancestorDepth = ancestorDepth
    }

    public func read(from focused: AXHandle) -> AXReadResult {
        var sawEmpty = false
        var element: AXHandle? = focused
        var depth = 0
        while let current = element, depth <= ancestorDepth {
            switch readElement(current, depth: depth) {
            case let .text(read): return .text(read)
            case .empty: sawEmpty = true
            case .unavailable: break
            }
            // An empty answer on the focused element is a real answer for a text
            // field ("nothing selected"), but Chromium reports cross-node
            // selections only on an ancestor, so keep walking either way.
            element = backend.parent(of: current)
            depth += 1
        }
        return sawEmpty ? .empty : .unavailable
    }

    /// One element only, no ancestors.
    func readElement(_ element: AXHandle, depth: Int) -> AXReadResult {
        var sawEmpty = false
        let range = backend.range(AXNames.selectedTextRange, of: element)
        func found(_ text: String) -> AXReadResult {
            .text(AXSelectionRead(text: text, element: element, depth: depth, range: range))
        }

        switch backend.attribute(AXNames.selectedText, of: element) {
        case let .success(.string(text)):
            if !isBlank(text) { return found(text) }
            sawEmpty = true
        case let .success(.number(number)):
            // Numeric inputs report a number instead of a string.
            return found(number.rounded() == number ? String(Int(number)) : String(number))
        default:
            break
        }

        if case let .success(markerRange) = backend.attribute(AXNames.selectedTextMarkerRange, of: element),
           case let .success(.string(text)) = backend.parameterizedAttribute(AXNames.stringForTextMarkerRange, parameter: markerRange, of: element) {
            if !isBlank(text) { return found(text) }
            sawEmpty = true
        }

        if let range, case let .success(.string(value)) = backend.attribute(AXNames.value, of: element) {
            let text = sliceUTF16(value, range)
            if !isBlank(text) { return found(text) }
            if range.length == 0 { sawEmpty = true }
        }
        return sawEmpty ? .empty : .unavailable
    }
}
