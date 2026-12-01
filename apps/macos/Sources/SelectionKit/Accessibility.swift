import AppKit
import ApplicationServices
import Carbon
import Foundation

/// An accessibility element. The real backend wraps an `AXUIElement`; tests wrap a fake node.
/// Compare with `AccessibilityBackend.isSameElement`, never by identity.
public struct AXHandle {
    public let raw: AnyObject
    public init(_ raw: AnyObject) { self.raw = raw }
}

/// A range in UTF-16 code units, which is what `AXSelectedTextRange` (CFRange) uses.
public struct UTF16Range: Equatable, Hashable {
    public var location: Int
    public var length: Int
    public init(location: Int, length: Int) {
        self.location = location
        self.length = length
    }
    public var end: Int { location + length }
}

/// An attribute value, reduced to the kinds capture and write-back care about.
public enum AXAttrValue {
    case string(String)
    case number(Double)
    case bool(Bool)
    case range(UTF16Range)
    case element(AXHandle)
    case elements([AXHandle])
    /// Anything else, e.g. an `AXTextMarkerRange`, passed back unchanged as a parameter.
    case opaque(AnyObject)

    public var string: String? { if case let .string(value) = self { return value } else { return nil } }
    public var range: UTF16Range? { if case let .range(value) = self { return value } else { return nil } }
    public var bool: Bool? { if case let .bool(value) = self { return value } else { return nil } }
    public var element: AXHandle? { if case let .element(value) = self { return value } else { return nil } }
    public var elements: [AXHandle]? { if case let .elements(value) = self { return value } else { return nil } }
}

/// An `AXError` code.
public struct AXFailure: Error, Equatable {
    public let code: Int32
    public init(_ code: Int32) { self.code = code }

    public static let illegalArgument = AXFailure(-25201)
    public static let cannotComplete = AXFailure(-25204)
    public static let attributeUnsupported = AXFailure(-25205)
    public static let noValue = AXFailure(-25212)
    public static let parameterizedAttributeUnsupported = AXFailure(-25213)
}

public typealias AXResult = Result<AXAttrValue, AXFailure>

/// Attribute names, as strings rather than SDK constants so that newer
/// WebKit attributes work with any SDK.
public enum AXNames {
    public static let focusedApplication = "AXFocusedApplication"
    public static let focusedUIElement = "AXFocusedUIElement"
    public static let focusedWindow = "AXFocusedWindow"
    public static let role = "AXRole"
    public static let subrole = "AXSubrole"
    public static let parent = "AXParent"
    public static let children = "AXChildren"
    public static let value = "AXValue"
    public static let selectedText = "AXSelectedText"
    public static let selectedTextRange = "AXSelectedTextRange"
    public static let selectedTextMarkerRange = "AXSelectedTextMarkerRange"
    public static let stringForTextMarkerRange = "AXStringForTextMarkerRange"
    public static let menuBar = "AXMenuBar"
    public static let enabled = "AXEnabled"
    public static let title = "AXTitle"
    public static let identifier = "AXIdentifier"
    public static let menuItemCmdChar = "AXMenuItemCmdChar"
    public static let menuItemCmdModifiers = "AXMenuItemCmdModifiers"
    public static let enhancedUserInterface = "AXEnhancedUserInterface"
    public static let manualAccessibility = "AXManualAccessibility"
    public static let secureTextField = "AXSecureTextField"
}

/// Everything capture and write-back need from the Accessibility API.
/// Kept small so a fake tree can stand in for it in tests.
public protocol AccessibilityBackend: AnyObject {
    /// `AXIsProcessTrusted()`, checked silently.
    func isProcessTrusted() -> Bool
    /// Shows the system prompt that sends the user to the Accessibility settings.
    func requestTrust()
    /// The app that owns keyboard focus, asked live from the system-wide element
    /// (never from a cached activation notification, which arrives late).
    func focusedApplicationPID() -> pid_t?
    func applicationElement(pid: pid_t) -> AXHandle
    func attribute(_ name: String, of element: AXHandle) -> AXResult
    func parameterizedAttribute(_ name: String, parameter: AXAttrValue, of element: AXHandle) -> AXResult
    /// `.failure` means the app could not answer, which is not the same as "not settable".
    func isSettable(_ name: String, of element: AXHandle) -> Result<Bool, AXFailure>
    /// nil on success.
    func setAttribute(_ name: String, to value: AXAttrValue, of element: AXHandle) -> AXFailure?
    func press(_ element: AXHandle) -> AXFailure?
    /// `CFEqual` on the underlying elements.
    func isSameElement(_ a: AXHandle, _ b: AXHandle) -> Bool
    func setMessagingTimeout(_ seconds: Double, for element: AXHandle)
    /// `IsSecureEventInputEnabled()`: some app has a password field focused or
    /// "Secure Keyboard Entry" on; synthesized keys and reads must stop.
    func isSecureEventInputEnabled() -> Bool
}

extension AccessibilityBackend {
    func string(_ name: String, of element: AXHandle) -> String? {
        if case let .success(value) = attribute(name, of: element) { return value.string }
        return nil
    }

    func parent(of element: AXHandle) -> AXHandle? {
        if case let .success(value) = attribute(AXNames.parent, of: element) { return value.element }
        return nil
    }

    func children(of element: AXHandle) -> [AXHandle] {
        if case let .success(value) = attribute(AXNames.children, of: element) { return value.elements ?? [] }
        return []
    }

    func range(_ name: String, of element: AXHandle) -> UTF16Range? {
        if case let .success(value) = attribute(name, of: element) { return value.range }
        return nil
    }

    /// Password fields by role or subrole. Browsers expose them as AXSecureTextField too.
    func isSecureField(_ element: AXHandle) -> Bool {
        string(AXNames.role, of: element) == AXNames.secureTextField
            || string(AXNames.subrole, of: element) == AXNames.secureTextField
    }

    /// The focused element of an app. Apps sometimes answer "none" for a moment
    /// right after a focus change, so ask twice; then settle for the focused window.
    func focusedElement(of app: AXHandle, tuning: SelectionTuning, clock: SelectionClock) -> AXHandle? {
        for attempt in 0..<2 {
            if attempt > 0 { clock.sleep(tuning.focusedElementRetryDelay) }
            if case let .success(value) = attribute(AXNames.focusedUIElement, of: app), let element = value.element {
                return element
            }
        }
        if case let .success(value) = attribute(AXNames.focusedWindow, of: app) { return value.element }
        return nil
    }
}

/// The real Accessibility API.
public final class SystemAccessibility: AccessibilityBackend {
    public init() {}

    private func ax(_ handle: AXHandle) -> AXUIElement {
        // AXHandle.raw is always an AXUIElement when it comes from this backend.
        unsafeBitCast(handle.raw, to: AXUIElement.self)
    }

    public func isProcessTrusted() -> Bool { AXIsProcessTrusted() }

    public func requestTrust() {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        _ = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
    }

    /// The frontmost app, from the workspace (thread-safe). The system-wide
    /// `AXFocusedApplication` is not used: some Electron apps (Orca) leave it
    /// unanswered, and the selection was then never read.
    public func focusedApplicationPID() -> pid_t? {
        NSWorkspace.shared.frontmostApplication?.processIdentifier
    }

    public func applicationElement(pid: pid_t) -> AXHandle { AXHandle(AXUIElementCreateApplication(pid)) }

    public func attribute(_ name: String, of element: AXHandle) -> AXResult {
        var value: CFTypeRef?
        let error = AXUIElementCopyAttributeValue(ax(element), name as CFString, &value)
        guard error == .success else { return .failure(AXFailure(error.rawValue)) }
        guard let value else { return .failure(.noValue) }
        return .success(Self.convert(value))
    }

    public func parameterizedAttribute(_ name: String, parameter: AXAttrValue, of element: AXHandle) -> AXResult {
        var value: CFTypeRef?
        let error = AXUIElementCopyParameterizedAttributeValue(ax(element), name as CFString, Self.cfValue(parameter), &value)
        guard error == .success else { return .failure(AXFailure(error.rawValue)) }
        guard let value else { return .failure(.noValue) }
        return .success(Self.convert(value))
    }

    public func isSettable(_ name: String, of element: AXHandle) -> Result<Bool, AXFailure> {
        var settable: DarwinBoolean = false
        let error = AXUIElementIsAttributeSettable(ax(element), name as CFString, &settable)
        guard error == .success else { return .failure(AXFailure(error.rawValue)) }
        return .success(settable.boolValue)
    }

    public func setAttribute(_ name: String, to value: AXAttrValue, of element: AXHandle) -> AXFailure? {
        let error = AXUIElementSetAttributeValue(ax(element), name as CFString, Self.cfValue(value))
        return error == .success ? nil : AXFailure(error.rawValue)
    }

    public func press(_ element: AXHandle) -> AXFailure? {
        let error = AXUIElementPerformAction(ax(element), kAXPressAction as CFString)
        return error == .success ? nil : AXFailure(error.rawValue)
    }

    public func isSameElement(_ a: AXHandle, _ b: AXHandle) -> Bool { CFEqual(ax(a), ax(b)) }

    public func setMessagingTimeout(_ seconds: Double, for element: AXHandle) {
        AXUIElementSetMessagingTimeout(ax(element), Float(seconds))
    }

    public func isSecureEventInputEnabled() -> Bool { IsSecureEventInputEnabled() }

    static func convert(_ value: CFTypeRef) -> AXAttrValue {
        let type = CFGetTypeID(value)
        if type == CFStringGetTypeID() { return .string(value as! String) }
        if type == CFBooleanGetTypeID() { return .bool(CFBooleanGetValue((value as! CFBoolean))) }
        if type == CFNumberGetTypeID() { return .number((value as! NSNumber).doubleValue) }
        if type == AXUIElementGetTypeID() { return .element(AXHandle(value)) }
        if type == AXValueGetTypeID() {
            let axValue = unsafeBitCast(value, to: AXValue.self)
            if AXValueGetType(axValue) == .cfRange {
                var range = CFRange()
                if AXValueGetValue(axValue, .cfRange, &range) {
                    return .range(UTF16Range(location: range.location, length: range.length))
                }
            }
            return .opaque(value)
        }
        if type == CFArrayGetTypeID() {
            let array = value as! [AnyObject]
            if array.allSatisfy({ CFGetTypeID($0) == AXUIElementGetTypeID() }) {
                return .elements(array.map { AXHandle($0) })
            }
        }
        return .opaque(value)
    }

    static func cfValue(_ value: AXAttrValue) -> CFTypeRef {
        switch value {
        case let .string(string): return string as CFString
        case let .number(number): return NSNumber(value: number)
        case let .bool(bool): return (bool ? kCFBooleanTrue : kCFBooleanFalse) as CFBoolean
        case let .range(range):
            var cfRange = CFRange(location: range.location, length: range.length)
            return AXValueCreate(.cfRange, &cfRange)!
        case let .element(handle): return handle.raw
        case let .elements(handles): return handles.map(\.raw) as CFArray
        case let .opaque(object): return object
        }
    }
}
