import AppKit

extension NSApplication {
    /// Makes Toolery the active app while another app is in front: when the
    /// user starts typing in the panel, opens the main window or the setup
    /// guide from the menu bar, or comes back from granting a permission.
    ///
    /// The cooperative `activate()` of macOS 14 and later is not enough. The
    /// system refuses it for an app whose window is a non-activating panel,
    /// and an input method then shows no candidate window, so the panel's
    /// field keeps the pinyin as typed; a window opened from the menu bar
    /// stays behind the app in front. The deprecated
    /// `activate(ignoringOtherApps:)` still takes the front, so it is called
    /// here, and only here.
    public func forceActivate() {
        activate(ignoringOtherApps: true)
    }
}
