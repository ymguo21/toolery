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
            Divider().opacity(0.6)
            footer(s)
        }
        .frame(width: 600, height: 520)
    }

    // MARK: Steps

    private func guideCard<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        content()
            .padding(14)
            .background(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(Color.primary.opacity(0.04))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(Color.primary.opacity(0.09), lineWidth: 0.5)
            )
    }

    private func header(symbol: String?, title: String, text: String, topPadding: CGFloat = 34) -> some View {
        VStack(spacing: 11) {
            if let symbol {
                ZStack {
                    RoundedRectangle(cornerRadius: 17, style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [Color.accentColor.opacity(0.22), Color.purple.opacity(0.14)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                        .shadow(color: Color.accentColor.opacity(0.20), radius: 14, y: 6)
                        .overlay(
                            RoundedRectangle(cornerRadius: 17, style: .continuous)
                                .strokeBorder(Color.white.opacity(0.24), lineWidth: 0.5)
                        )
                    Image(systemName: symbol)
                        .symbolRenderingMode(.hierarchical)
                        .font(.system(size: 26, weight: .semibold))
                        .foregroundStyle(.tint)
                }
                .frame(width: 58, height: 58)
            } else {
                Image(nsImage: NSApp.applicationIconImage)
                    .resizable()
                    .frame(width: 72, height: 72)
                    .shadow(color: Color.black.opacity(0.16), radius: 12, y: 6)
            }
            Text(title).font(.title2.weight(.semibold))
            Text(text)
                .font(.callout)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: 440)
        }
        .padding(.top, topPadding)
        .padding(.horizontal, 32)
    }

    private func welcome(_ s: Strings) -> some View {
        VStack(spacing: 24) {
            header(symbol: nil, title: s.guideWelcomeTitle, text: s.guideWelcomeText)
            if AppLocation.isAppBundle {
                guideCard {
                    if AppLocation.isInApplications {
                        Label(s.guideInApplications, systemImage: "checkmark.circle.fill")
                            .foregroundStyle(.green)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    } else {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(alignment: .top, spacing: 10) {
                                Image(systemName: "folder").foregroundStyle(.tint)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(s.guideMoveTitle).font(.headline)
                                    Text(s.guideMoveText).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                                }
                                Spacer(minLength: 8)
                                Button(s.guideMoveButton) { model.move() }
                            }
                            if let error = model.moveError {
                                HStack {
                                    Text(s.guideMoveFailed + error).font(.caption).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                                    Spacer()
                                    Button(s.showInFinder) { AppLocation.revealInFinder() }.controlSize(.small)
                                }
                            }
                        }
                    }
                }
                .frame(maxWidth: 480)
            }
        }
    }

    private func permissions(_ s: Strings) -> some View {
        VStack(spacing: 22) {
            header(symbol: "lock.shield", title: s.guidePermissionsTitle, text: s.guidePermissionsText)
            guideCard {
                VStack(spacing: 0) {
                    permissionRow(s, title: s.permAccessibility, hint: s.permAccessibilityHint, badge: s.guideRequired,
                                  granted: model.accessibility) { model.grant(.accessibility) }
                    Divider().padding(.vertical, 10)
                    permissionRow(s, title: s.permScreen, hint: s.permScreenHint, badge: s.guideOptional,
                                  granted: model.screenRecording) { model.grant(.screenRecording) }
                    if model.screenRequested && !model.screenRecording {
                        HStack {
                            Text(s.guideRelaunchHint).font(.caption).foregroundStyle(.secondary)
                            Spacer()
                            Button(s.guideRelaunch) { AppLocation.relaunch() }.controlSize(.small)
                        }
                        .padding(.top, 8)
                    }
                }
            }
            .frame(maxWidth: 480)
        }
    }

    private func permissionRow(_ s: Strings, title: String, hint: String, badge: String, granted: Bool, grant: @escaping () -> Void) -> some View {
        HStack(alignment: .center, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(title).font(.headline)
                    Text(badge)
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1)
                        .background(Capsule().fill(Color.secondary.opacity(0.14)))
                }
                Text(hint).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            if granted {
                Label(s.permGranted, systemImage: "checkmark.circle.fill")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(.green)
            } else {
                Button(s.grantAccess, action: grant)
            }
        }
    }

    private func provider(_ s: Strings) -> some View {
        VStack(spacing: 4) {
            header(symbol: "sparkles", title: s.guideProviderTitle, text: s.guideProviderText, topPadding: 20)
            // The same form as on the AI Provider page; the first provider when there is one.
            // Without its own divider and prominent Save: Continue is the window's one main button.
            ProviderForm(model: settings, id: settings.providerIds.first, inGuide: true, created: { _ in })
                .id(settings.providerIds.first ?? "new")
                .frame(maxWidth: 520)
        }
    }

    private func shortcut(_ s: Strings) -> some View {
        VStack(spacing: 24) {
            header(symbol: "keyboard", title: s.guideShortcutTitle, text: s.guideShortcutText)
            guideCard {
                VStack(alignment: .leading, spacing: 12) {
                    LabeledContent(s.panelHotkey) {
                        KeyboardShortcuts.Recorder(for: KeyboardShortcuts.Name(HotkeyNames.panel)) { _ in settings.hotkeyChanged() }
                    }
                    Divider()
                    Text(s.guideKeysTitle).font(.caption.weight(.medium)).foregroundStyle(.secondary)
                    ForEach(s.guideKeys.indices, id: \.self) { index in
                        HStack {
                            Text(s.guideKeys[index].0)
                                .font(.system(size: 12, weight: .medium, design: .rounded))
                                .frame(minWidth: 38)
                                .padding(.vertical, 2)
                                .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Color.secondary.opacity(0.12)))
                            Text(s.guideKeys[index].1).font(.callout)
                        }
                    }
                }
            }
            .frame(maxWidth: 420)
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
            HStack(spacing: 5) {
                ForEach(SetupGuideModel.Step.allCases, id: \.rawValue) { step in
                    Capsule()
                        .fill(step == model.step ? Color.accentColor : Color.secondary.opacity(0.3))
                        .frame(width: step == model.step ? 18 : 6, height: 6)
                        .animation(.easeInOut(duration: 0.18), value: model.step)
                }
            }
            if let note = blockedNote(s) {
                Text(note).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer()
            if model.step != .welcome && model.step != .done {
                Button(s.guideBack) { model.back() }
            }
            Button(model.step == .done ? s.guideDone : s.guideContinue) { model.next() }
                .buttonStyle(.borderedProminent)
                .keyboardShortcut(model.step == .provider ? nil : .defaultAction)
                .disabled(!model.canContinue)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 14)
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
