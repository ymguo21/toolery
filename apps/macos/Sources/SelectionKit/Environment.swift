import AppKit
import Foundation

/// The app selected text came from.
public struct SourceApp: Equatable {
    public var pid: pid_t
    public var bundleID: String?
    public var name: String?
    public init(pid: pid_t, bundleID: String?, name: String?) {
        self.pid = pid
        self.bundleID = bundleID
        self.name = name
    }
}

/// Process-level questions about running apps.
public protocol AppDirectory: AnyObject {
    var ownPID: pid_t { get }
    func info(pid: pid_t) -> SourceApp
    /// Asks the app to come to the front. Callers poll the focused app to see
    /// whether it happened.
    func activate(pid: pid_t)
}

public final class WorkspaceApps: AppDirectory {
    public init() {}
    public var ownPID: pid_t { ProcessInfo.processInfo.processIdentifier }

    public func info(pid: pid_t) -> SourceApp {
        let app = NSRunningApplication(processIdentifier: pid)
        return SourceApp(pid: pid, bundleID: app?.bundleIdentifier, name: app?.localizedName)
    }

    public func activate(pid: pid_t) {
        guard let app = NSRunningApplication(processIdentifier: pid) else { return }
        if #available(macOS 14.0, *) {
            // Cooperative activation: hand our activation over first, or the
            // system may ignore the request.
            if Thread.isMainThread {
                NSApp?.yieldActivation(to: app)
            } else {
                DispatchQueue.main.sync { NSApp?.yieldActivation(to: app) }
            }
            app.activate(from: .current, options: [])
        } else {
            app.activate(options: [])
        }
    }
}

/// Time source for every delay and timeout, so tests can run the polling loops
/// on a virtual clock.
public protocol SelectionClock: AnyObject {
    /// Seconds on a monotonic clock.
    func now() -> Double
    /// Blocks the calling thread (always a background queue).
    func sleep(_ seconds: Double)
}

public final class SystemClock: SelectionClock {
    public init() {}
    public func now() -> Double { ProcessInfo.processInfo.systemUptime }
    public func sleep(_ seconds: Double) {
        if seconds > 0 { Thread.sleep(forTimeInterval: seconds) }
    }
}

/// Every delay, timeout and limit of reading and writing back the
/// selection, in one place.
public struct SelectionTuning {
    /// Accessibility messaging timeout set on the source application element.
    public var axMessagingTimeout: Double = 0.25
    /// Wait before asking again when the app reports no focused element.
    public var focusedElementRetryDelay: Double = 0.060
    /// How many ancestors to try when the focused element itself has no selection
    /// (Chromium reports multi-node selections only on the AXWebArea).
    public var ancestorDepth: Int = 10

    /// Wait between the copy action and the first clipboard read.
    public var postActionInitialWait: Double = 0.030
    public var pollInterval: Double = 0.010
    /// How long a copy may take to show up on the clipboard.
    public var captureTimeout: Double = 0.5
    /// Same, for apps known to be slow (Safari, remote desktops, virtual machines).
    public var slowCaptureTimeout: Double = 1.0
    public var slowAppBundleIDs: Set<String> = [
        "com.apple.Safari", "com.apple.ScreenSharing", "com.microsoft.rdc.macos",
        "com.parallels.desktop.console", "com.vmware.fusion", "com.utmapp.UTM",
    ]

    /// A clipboard snapshot larger or slower than this is abandoned and the
    /// clipboard is left alone (reading lazily provided types can take seconds).
    public var snapshotByteBudget: Int = 256 * 1024 * 1024
    public var snapshotTimeBudget: Double = 2.0

    /// Waiting for the source app to come back to the front before writing.
    public var activationPollInterval: Double = 0.025
    public var activationTimeout: Double = 0.6
    public var settleAfterActivation: Double = 0.050

    /// Delay between ⌘V and restoring the clipboard. Too short and slow apps
    /// (Electron, remote desktops) paste the user's old clipboard instead.
    public var pasteRestoreDelay: Double = 1.0
    /// Gap between key down and key up of a synthesized shortcut.
    public var keyDownUpGap: Double = 0.005
    /// Before synthesizing a key, wait at most this long for the user to release
    /// the modifiers of the hotkey that triggered us, so ⌥ does not turn ⌘C into ⌥⌘C.
    public var modifierReleaseTimeout: Double = 0.5

    /// After an AX write reports success, how long to wait for the value to change
    /// before calling it a fake success.
    public var axWriteVerifyTimeout: Double = 0.2

    /// Apps that build their accessibility tree only on request. After an AX read
    /// fails in one of them, `AXEnhancedUserInterface` and `AXManualAccessibility`
    /// are set so that the next capture can use AX.
    public var axTreeBundleIDs: Set<String> = [
        "com.google.Chrome", "com.google.Chrome.beta", "com.google.Chrome.canary",
        "com.microsoft.edgemac", "com.brave.Browser", "company.thebrowser.Browser",
        "com.vivaldi.Vivaldi", "com.operasoftware.Opera", "org.chromium.Chromium",
        "com.microsoft.VSCode", "com.tinyspeck.slackmacgap", "md.obsidian",
        "com.hnc.Discord", "notion.id", "com.openai.chat",
    ]

    public init() {}

    /// The copy timeout for an app.
    public func captureTimeout(forBundleID bundleID: String?) -> Double {
        guard let bundleID, slowAppBundleIDs.contains(bundleID) else { return captureTimeout }
        return max(captureTimeout, slowCaptureTimeout)
    }
}

/// Everything capture and write-back touch, injectable for tests.
public final class SelectionEnvironment {
    public let accessibility: AccessibilityBackend
    public let pasteboard: PasteboardAccess
    public let keys: KeySynthesizer
    public let clock: SelectionClock
    public let apps: AppDirectory
    public let mutex: PasteboardMutex
    public var tuning: SelectionTuning
    /// Our bundle id, written as `org.nspasteboard.source` on our clipboard writes.
    public var ownBundleID: String?

    public init(
        accessibility: AccessibilityBackend,
        pasteboard: PasteboardAccess,
        keys: KeySynthesizer,
        clock: SelectionClock,
        apps: AppDirectory,
        tuning: SelectionTuning = SelectionTuning(),
        mutex: PasteboardMutex = .shared,
        ownBundleID: String? = Bundle.main.bundleIdentifier
    ) {
        self.accessibility = accessibility
        self.pasteboard = pasteboard
        self.keys = keys
        self.clock = clock
        self.apps = apps
        self.tuning = tuning
        self.mutex = mutex
        self.ownBundleID = ownBundleID
    }

    /// The real system: general clipboard, real AX, CoreGraphics events.
    /// Call `KeyboardLayoutCache.shared.refresh()` on the main thread before each use.
    public static func live() -> SelectionEnvironment {
        let clock = SystemClock()
        let tuning = SelectionTuning()
        return SelectionEnvironment(
            accessibility: SystemAccessibility(),
            pasteboard: SystemPasteboard.general,
            keys: CGEventKeySynthesizer(tuning: tuning, clock: clock),
            clock: clock,
            apps: WorkspaceApps(),
            tuning: tuning
        )
    }
}
