import AppKit
import Carbon
import CoreGraphics
import Foundation

/// A key press we synthesize.
public enum SyntheticKey: Equatable {
    /// ⌘ plus a letter ("c", "v"), looked up in the current keyboard layout.
    case command(Character)
    /// Collapses a selection to its end in most text controls.
    case rightArrow
}

public protocol KeySynthesizer: AnyObject {
    /// Whether this process may post events to other apps (Accessibility permission).
    func canPost() -> Bool
    /// `pid`: deliver to that process only. nil: through the HID event tap, like
    /// a real keyboard, to whatever app has keyboard focus. Returns whether it was sent.
    func post(_ key: SyntheticKey, pid: pid_t?) -> Bool
}

/// Marker in `eventSourceUserData` so an event tap can tell our events from the user's.
public let syntheticEventMarker: Int64 = 0x4149_5442 // "Toolery"

/// Key codes for ⌘-letters in the current keyboard layout.
///
/// Under Dvorak the ANSI key 8 types "j", so ⌘C must be found by layout, and
/// "Dvorak – QWERTY ⌘" maps letters differently when ⌘ is held, so the lookup
/// translates with the ⌘ modifier. TIS may only be called on the main thread;
/// `refresh()` runs there and everything else reads the cache.
public final class KeyboardLayoutCache {
    public static let shared = KeyboardLayoutCache()
    /// ANSI positions, used when the layout cannot be read.
    static let ansi: [Character: UInt16] = ["c": 8, "v": 9]

    private let lock = NSLock()
    private var codes: [Character: UInt16] = KeyboardLayoutCache.ansi

    /// Rebuilds the cache from the current layout. Main thread only.
    public func refresh() {
        precondition(Thread.isMainThread, "TIS must be called on the main thread")
        var source = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue()
        var layoutData = source.flatMap { TISGetInputSourceProperty($0, kTISPropertyUnicodeKeyLayoutData) }
        if layoutData == nil {
            // Input methods (Pinyin, Kotoeri) have no layout data of their own.
            source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue()
            layoutData = source.flatMap { TISGetInputSourceProperty($0, kTISPropertyUnicodeKeyLayoutData) }
        }
        var found: [Character: UInt16] = [:]
        if let layoutData {
            let data = Unmanaged<CFData>.fromOpaque(layoutData).takeUnretainedValue() as Data
            data.withUnsafeBytes { raw in
                guard let layout = raw.baseAddress?.assumingMemoryBound(to: UCKeyboardLayout.self) else { return }
                let commandState = UInt32((cmdKey >> 8) & 0xFF)
                for code in UInt16(0)..<UInt16(128) {
                    var deadKeys: UInt32 = 0
                    var length = 0
                    var chars = [UniChar](repeating: 0, count: 4)
                    let status = UCKeyTranslate(
                        layout, code, UInt16(kUCKeyActionDown), commandState, UInt32(LMGetKbdType()),
                        OptionBits(kUCKeyTranslateNoDeadKeysBit), &deadKeys, chars.count, &length, &chars
                    )
                    guard status == noErr, length == 1, let scalar = Unicode.Scalar(chars[0]) else { continue }
                    let char = Character(String(scalar).lowercased())
                    if Self.ansi[char] != nil, found[char] == nil { found[char] = code }
                }
            }
        }
        lock.lock()
        codes = Self.ansi.merging(found) { _, layout in layout }
        lock.unlock()
    }

    public func keyCode(for letter: Character) -> UInt16? {
        lock.lock(); defer { lock.unlock() }
        return codes[Character(String(letter).lowercased())]
    }
}

/// Posts key events with CoreGraphics.
public final class CGEventKeySynthesizer: KeySynthesizer {
    let tuning: SelectionTuning
    let clock: SelectionClock
    let layout: KeyboardLayoutCache

    public init(tuning: SelectionTuning, clock: SelectionClock, layout: KeyboardLayoutCache = .shared) {
        self.tuning = tuning
        self.clock = clock
        self.layout = layout
    }

    public func canPost() -> Bool { CGPreflightPostEventAccess() }

    static let modifierMask: UInt64 = CGEventFlags.maskCommand.rawValue | CGEventFlags.maskAlternate.rawValue
        | CGEventFlags.maskControl.rawValue | CGEventFlags.maskShift.rawValue

    public func post(_ key: SyntheticKey, pid: pid_t?) -> Bool {
        let keyCode: UInt16
        let flags: CGEventFlags
        switch key {
        case let .command(letter):
            guard let code = layout.keyCode(for: letter) else { return false }
            keyCode = code
            // 0x8 is the device-dependent bit of the left ⌘ key; some apps check it.
            flags = CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x8)
        case .rightArrow:
            keyCode = UInt16(kVK_RightArrow)
            // A hardware arrow key carries these two flags; mirror it.
            flags = [.maskNumericPad, .maskSecondaryFn]
        }

        // If the user still holds the hotkey's modifiers (⌥ of ⌥T), the target
        // may combine them with ours. Wait a little for them to be released.
        let waitStart = clock.now()
        while CGEventSource.flagsState(.hidSystemState).rawValue & Self.modifierMask != 0,
              clock.now() - waitStart < tuning.modifierReleaseTimeout {
            clock.sleep(0.01)
        }

        guard let source = CGEventSource(stateID: .combinedSessionState),
              let down = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: false)
        else { return false }
        for event in [down, up] {
            event.flags = flags
            event.setIntegerValueField(.eventSourceUserData, value: syntheticEventMarker)
        }
        func send(_ event: CGEvent) {
            if let pid { event.postToPid(pid) } else { event.post(tap: .cghidEventTap) }
        }
        send(down)
        clock.sleep(tuning.keyDownUpGap)
        send(up)
        return true
    }
}
