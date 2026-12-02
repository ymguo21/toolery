import Foundation
import ServiceManagement

/// "Open at login", through the system's login items (`SMAppService.mainApp`).
/// The switch shows what the system says, so a change the user made in
/// System Settings → General → Login Items shows here too.
enum LaunchAtLogin {
    static var isEnabled: Bool { SMAppService.mainApp.status == .enabled }

    static func set(_ on: Bool) throws {
        if on {
            if SMAppService.mainApp.status != .enabled { try SMAppService.mainApp.register() }
        } else if SMAppService.mainApp.status == .enabled {
            try SMAppService.mainApp.unregister()
        }
    }
}
