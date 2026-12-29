import AppContracts
import AppKit
import ApplicationServices
import CoreGraphics
import KeyboardShortcuts
import SwiftUI
import TooleryCore

// The setup guide: shown at the first launch (and from Settings), it moves
// the app to Applications, gets the permissions (Accessibility required,
// Screen Recording optional), connects an AI provider and records the
// panel's hotkey. The step reached is kept in `UserDefaults`, so the guide
// goes on where it was after the app is reopened (after moving it, or after
// Screen Recording, which takes effect on the next launch).

// MARK: - Where the app runs from

enum AppLocation {
    static var bundleURL: URL { Bundle.main.bundleURL }

    /// False when running from a build folder without an app bundle (`swift run`): there is nothing to move then.
    static var isAppBundle: Bool { bundleURL.pathExtension == "app" }

    /// In /Applications or ~/Applications.
    static var isInApplications: Bool {
        let path = bundleURL.resolvingSymlinksInPath().path
        let folders = ["/Applications/", NSHomeDirectory() + "/Applications/"]
        return folders.contains { path.hasPrefix($0) }
    }

    /// Copies the app to /Applications (an older copy there goes to the
    /// Trash) and opens the copy; this process then quits. The copy the user
    /// opened (in Downloads, or on the disk image) stays where it was.
    static func moveToApplications() throws {
        let destination = URL(fileURLWithPath: "/Applications", isDirectory: true).appendingPathComponent(bundleURL.lastPathComponent)
        let files = FileManager.default
        if files.fileExists(atPath: destination.path) {
            try files.trashItem(at: destination, resultingItemURL: nil)
        }
        try files.copyItem(at: bundleURL, to: destination)
        relaunch(destination)
    }

    /// Opens the app at `url` (this one by default) as a new process and quits this one.
    static func relaunch(_ url: URL = bundleURL) {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.createsNewApplicationInstance = true
        NSWorkspace.shared.openApplication(at: url, configuration: configuration) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    static func revealInFinder() {
        NSWorkspace.shared.activateFileViewerSelecting([bundleURL])
    }
}

// MARK: - The guide's state

final class SetupGuideModel: ObservableObject {
    enum Step: Int, CaseIterable {
        case welcome, permissions, provider, shortcut, done
    }

    static let stepKey = "setupGuide.step"
    static let completedKey = "setupGuide.completed"
    static let screenRequestedKey = "setupGuide.screenRequested"

    @Published var step: Step {
        didSet { defaults.set(step.rawValue, forKey: Self.stepKey) }
    }
    @Published private(set) var accessibility = Permission.accessibility.isGranted
    @Published private(set) var screenRecording = Permission.screenRecording.isGranted
    /// Screen Recording was asked for: it takes effect only after a relaunch, so offer one.
    @Published private(set) var screenRequested: Bool
    @Published var moveError: String?

    let settings: SettingsModel
    let defaults: UserDefaults
    var finish: () -> Void = {}
    private var timer: Timer?
    private var permissions: PermissionRequests { settings.permissions }

    init(settings: SettingsModel, defaults: UserDefaults) {
        self.settings = settings
        self.defaults = defaults
        step = Step(rawValue: defaults.integer(forKey: Self.stepKey)) ?? .welcome
        screenRequested = defaults.bool(forKey: Self.screenRequestedKey)
    }

    var strings: Strings { settings.strings }
    var hasProvider: Bool { !settings.providerIds.isEmpty }
    var panelHotkey: String? {
        MainActor.assumeIsolated { KeyboardShortcuts.getShortcut(for: KeyboardShortcuts.Name(HotkeyNames.panel))?.description }
    }

    /// Whether Continue may be pressed on this step.
    var canContinue: Bool {
        switch step {
        case .permissions: return accessibility
        case .provider: return hasProvider
        default: return true
        }
    }

    func next() {
        guard canContinue, let following = Step(rawValue: step.rawValue + 1) else { return complete() }
        permissions.stop()
        step = following
    }

    func back() {
        guard let previous = Step(rawValue: step.rawValue - 1) else { return }
        permissions.stop()
        step = previous
    }

    func complete() {
        stopWatching()
        defaults.set(true, forKey: Self.completedKey)
        defaults.set(Step.welcome.rawValue, forKey: Self.stepKey)
        finish()
    }

    func move() {
        do {
            try AppLocation.moveToApplications()
        } catch {
            moveError = error.localizedDescription
        }
    }

    /// Asks for the permission (see `PermissionRequests`). Screen Recording
    /// takes effect when Toolery is opened again, so the guide then offers that.
    func grant(_ permission: Permission) {
        if permission == .screenRecording {
            screenRequested = true
            defaults.set(true, forKey: Self.screenRequestedKey)
        }
        permissions.ask(permission)
    }

    /// Checks the permissions every second while the guide is open.
    func startWatching() {
        refresh()
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.refresh() }
    }

    func stopWatching() {
        timer?.invalidate()
        timer = nil
        permissions.stop()
    }

    private func refresh() {
        let nowAccessibility = Permission.accessibility.isGranted
        let nowScreen = Permission.screenRecording.isGranted
        if nowAccessibility && !accessibility {
            // Granted in System Settings: put the guide back in front.
            permissions.stop()
            NSApp.forceActivate()
        }
        if nowScreen && !screenRecording { permissions.stop() }
        if nowAccessibility != accessibility { accessibility = nowAccessibility }
        if nowScreen != screenRecording { screenRecording = nowScreen }
    }
}

// MARK: - The guide's view

struct SetupGuideView: View {
    @ObservedObject var model: SetupGuideModel
    @ObservedObject var settings: SettingsModel

    init(model: SetupGuideModel) {
        self.model = model
        settings = model.settings
    }

    private var zones: Zones { settings.zones }
    private static let titleBarHeight: CGFloat = 32

    var body: some View {
        let s = model.strings
        VStack(spacing: 0) {
            Group {
                switch model.step {
                case .welcome: welcome(s)
                case .permissions: permissions(s)
                case .provider: provider(s)
                case .shortcut: shortcut(s)
                case .done: done(s)
                }
            }
            .id(model.step)
            .transition(.opacity)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .animation(.easeInOut(duration: 0.18), value: model.step)
            .background(Color(nsColor: zones.canvas))
            .clipped()
            Hairline(strong: true)
            footer(s)
        }
        .padding(.top, Self.titleBarHeight)
        .frame(width: 600, height: 520)
        .overlay(alignment: .top) {
            VStack(spacing: 0) {
                Text(s.guideTitle)
                    .font(.system(size: 13, weight: .semibold))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                Hairline(strong: true)
            }
            .frame(height: Self.titleBarHeight)
            // The window's title bar is over it and has the same title for VoiceOver.
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
        .background(FrameBackdrop(zones))
        .painted(zones)
    }

    // MARK: Steps

    private func header(symbol: String?, title: String, text: String, symbolSize: CGFloat = 44, topPadding: CGFloat = 34) -> some View {
        VStack(spacing: 7) {
            if let symbol {
                Image(systemName: symbol)
                    .font(.system(size: symbolSize * 0.8, weight: .regular))
                    .foregroundStyle(Color(nsColor: zones.secondaryText))
                    .frame(height: symbolSize)
            } else {
                Image(nsImage: NSApp.applicationIconImage)
                    .resizable()
                    .frame(width: 72, height: 72)
            }
            Text(title)
                .font(.system(size: 21, weight: .semibold))
                .padding(.top, 4)
            Text(text)
                .secondary(zones, size: 13)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: 420)
        }
        .padding(.top, topPadding)
        .padding(.horizontal, 32)
    }

    private func welcome(_ s: Strings) -> some View {
        VStack(spacing: 24) {
            header(symbol: nil, title: s.guideWelcomeTitle, text: s.guideWelcomeText)
            if AppLocation.isAppBundle {
                WellSection {
                    if AppLocation.isInApplications {
                        GoodStatus(text: s.guideInApplications)
                    } else {
                        WellRow(s.guideMoveTitle, hint: s.guideMoveText) { Button(s.guideMoveButton) { model.move() } }
                        if let error = model.moveError {
                            HStack {
                                Text(s.guideMoveFailed + error)
                                    .font(.system(size: 12))
                                    .foregroundStyle(Color(nsColor: zones.red))
                                    .fixedSize(horizontal: false, vertical: true)
                                Spacer()
                                Button(s.showInFinder) { AppLocation.revealInFinder() }.controlSize(.small)
                            }
                        }
                    }
                }
                .frame(maxWidth: 480)
            }
        }
    }

    private func permissions(_ s: Strings) -> some View {
        VStack(spacing: 24) {
            header(symbol: "lock.shield", title: s.guidePermissionsTitle, text: s.guidePermissionsText)
            WellSection {
                permissionRow(s, title: s.permAccessibility, hint: s.permAccessibilityHint, tag: s.guideRequired,
                              granted: model.accessibility) { model.grant(.accessibility) }
                permissionRow(s, title: s.permScreen, hint: s.permScreenHint, tag: s.guideOptional,
                              granted: model.screenRecording) { model.grant(.screenRecording) }
                if model.screenRequested && !model.screenRecording {
                    WellRow(s.guideRelaunchHint) { Button(s.guideRelaunch) { AppLocation.relaunch() } }
                }
            }
            .frame(maxWidth: 480)
        }
    }

    private func permissionRow(_ s: Strings, title: String, hint: String, tag: String, granted: Bool, grant: @escaping () -> Void) -> some View {
        WellRow(title, hint: hint, tag: tag) {
            if granted {
                GoodStatus(text: s.permGranted)
            } else {
                Button(s.grantAccess, action: grant)
            }
        }
    }

    private func provider(_ s: Strings) -> some View {
        VStack(spacing: 14) {
            header(symbol: "cpu", title: s.guideProviderTitle, text: s.guideProviderText, symbolSize: 34, topPadding: 20)
            // The same form as on the AI Provider page; the first provider when there is one.
            ScrollView {
                ProviderForm(model: settings, id: settings.providerIds.first, inGuide: true, created: { _ in })
                    .id(settings.providerIds.first ?? "new")
                    .frame(maxWidth: 480)
                    // Room for the focus ring of a field at the edge.
                    .padding(4)
                    .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
    }

    private func shortcut(_ s: Strings) -> some View {
        VStack(spacing: 24) {
            header(symbol: "keyboard", title: s.guideShortcutTitle, text: s.guideShortcutText)
            WellSection {
                WellRecorder(s.panelHotkey, hotkey: HotkeyNames.panel, model: settings)
                VStack(alignment: .leading, spacing: 8) {
                    Text(s.guideKeysTitle).secondary(zones)
                    ForEach(s.guideKeys.indices, id: \.self) { index in
                        HStack(spacing: 9) {
                            Text(s.guideKeys[index].0)
                                .secondary(zones, size: 11)
                                .frame(minWidth: 34, minHeight: 17)
                                .overlay(
                                    RoundedRectangle(cornerRadius: Zones.keyRadius, style: .continuous)
                                        .strokeBorder(Color(nsColor: zones.line), lineWidth: 0.5))
                            Text(s.guideKeys[index].1)
                        }
                    }
                }
                .padding(.vertical, 4)
            }
            .frame(maxWidth: 480)
        }
    }

    private func done(_ s: Strings) -> some View {
        VStack {
            Spacer()
            header(symbol: "checkmark.seal", title: s.guideDoneTitle, text: s.guideDoneText(model.panelHotkey), topPadding: 0)
            Spacer()
        }
    }

    // MARK: Footer

    private func footer(_ s: Strings) -> some View {
        HStack(spacing: 10) {
            HStack(spacing: 7) {
                ForEach(SetupGuideModel.Step.allCases, id: \.rawValue) { step in
                    Circle()
                        .fill(Color(nsColor: step == model.step ? zones.text : (step.rawValue < model.step.rawValue ? zones.faintText : zones.pressed)))
                        .frame(width: 6, height: 6)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(s.guideStep(model.step.rawValue + 1, of: SetupGuideModel.Step.allCases.count))
            if let note = blockedNote(s) {
                Text(note).secondary(zones).lineLimit(1)
            }
            Spacer()
            if model.step != .welcome && model.step != .done {
                Button(s.guideBack) { model.back() }
            }
            Button(model.step == .done ? s.guideDone : s.guideContinue) { model.next() }
                .primaryButton(zones)
                .keyboardShortcut(model.step == .provider ? nil : .defaultAction)
                .disabled(!model.canContinue)
        }
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .frame(height: 52)
    }

    private func blockedNote(_ s: Strings) -> String? {
        guard !model.canContinue else { return nil }
        switch model.step {
        case .permissions: return s.guideAccessibilityNeeded
        case .provider: return s.guideProviderNeeded
        default: return nil
        }
    }
}
