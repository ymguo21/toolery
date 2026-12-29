import AppShell
import Foundation
import HostServices
import SettingsUI
import TooleryCore

// The app: the shell with the real services plugged in.
//
// TOOLERY_FAKE=1 runs the shell with its fake services instead (a fixed
// selection, a generated test image, hotkeys from a debug menu, provider
// checks that always pass), which needs no permission and is the way to work
// on the interface. The main window is the real one, on `$TOOLERY_SETTINGS`
// when set (installed tools then live in "Tools" next to that file).

if ProcessInfo.processInfo.environment["TOOLERY_FAKE"] == "1" {
    TooleryShell.runWithFakeServices { SettingsController(store: $0) }
}

let store = SettingsStore()

TooleryShell.runApp(settings: store) {
    // Created here, on the main thread, once the application object exists.
    let settings = SettingsController(store: store)
    return ShellServices(
        selection: SystemSelectionService(),
        capture: SystemCaptureService(),
        tools: settings,
        hotkeys: settings,
        speech: SystemSpeechService()
    )
}
