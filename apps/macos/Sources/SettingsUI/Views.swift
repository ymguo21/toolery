import AppContracts
import AppKit
import ApplicationServices
import CoreGraphics
import SwiftUI
import TooleryCore

// The main window: a unified toolbar with the page switcher (Tools, AI
// Provider, Settings). The title bar and, on Tools and AI Provider, the list
// at the left are the window's frame; the selected item's form lies on the
// canvas in wells.

enum MainPage: String, CaseIterable, Identifiable {
    case tools, ai, settings

    var id: String { rawValue }

    var symbol: String {
        switch self {
        case .tools: return "wrench.and.screwdriver"
        case .ai: return "cpu"
        case .settings: return "gearshape"
        }
    }

    func title(_ s: Strings) -> String {
        switch self {
        case .tools: return s.pageTools
        case .ai: return s.pageAI
        case .settings: return s.pageSettings
        }
    }
}

private let listWidth: CGFloat = 232

struct MainView: View {
    @ObservedObject var model: SettingsModel
    @ObservedObject var state: MainWindowState

    var body: some View {
        VStack(spacing: 0) {
            Hairline(strong: true)
            Messages(model: model)
            switch state.page {
            case .tools: ToolsPage(model: model, state: state, showAI: { state.page = .ai })
            case .ai: ProviderPage(model: model, state: state)
            case .settings:
                SettingsPage(model: model)
                    .onAppear { state.onAdd = nil }
            }
        }
        .frame(minWidth: 700, minHeight: 480)
        .background { FrameBackdrop(model.zones).ignoresSafeArea() }
        .painted(model.zones)
    }
}

/// A list at the left, part of the window's frame, beside a page on the canvas.
private struct SplitPage<Sidebar: View, Detail: View>: View {
    @Environment(\.zones) private var zones
    @ViewBuilder let sidebar: Sidebar
    @ViewBuilder let detail: Detail

    var body: some View {
        HStack(spacing: 0) {
            sidebar.frame(width: listWidth)
            Hairline(strong: true, vertical: true)
            detail
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color(nsColor: zones.canvas))
                .clipped()
        }
    }
}

/// The file problem and the last save error, above the page.
private struct Messages: View {
    @ObservedObject var model: SettingsModel

    var body: some View {
        let zones = model.zones
        let lines = [model.fileProblem.map { (model.strings.fileProblem + $0, zones.amber) }, model.saveError.map { ($0, zones.red) }].compactMap { $0 }
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(lines.indices, id: \.self) { index in
                    HStack(spacing: 6) {
                        Image(systemName: "exclamationmark.triangle").font(.callout)
                        Text(lines[index].0).font(.callout).lineLimit(3)
                    }
                    .foregroundStyle(Color(nsColor: lines[index].1))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .background(Color(nsColor: zones.amberSoft))
            .background(Color(nsColor: zones.canvas))
            Hairline(strong: true)
        }
    }
}

// MARK: - Tools

private struct ToolsPage: View {
    @ObservedObject var model: SettingsModel
    @ObservedObject var state: MainWindowState
    let showAI: () -> Void
    @State private var selected: String?
    /// A folder chosen to install and the tool the core read from it, while the user confirms.
    @State private var pending: (folder: URL, tool: ToolSummary)?
    @State private var confirmingInstall = false
    @State private var confirmingRemoval = false
    /// The title and text of a failed install or removal.
    @State private var failure: (title: String, message: String)?
    @State private var showingFailure = false

    private var current: ToolSummary? {
        (selected ?? model.tools.first?.toolId).flatMap(model.tool)
    }

    var body: some View {
        let s = model.strings
        SplitPage {
            VStack(alignment: .leading, spacing: 0) {
                List(selection: Binding<String?>(get: { current?.id }, set: { selected = $0 })) {
                    ForEach(model.tools, id: \.toolId) { entry in
                        ToolRow(model: model, entry: entry)
                            .sidebarRow(selected: entry.toolId == current?.id, model.zones)
                            .tag(entry.toolId)
                            .contextMenu {
                                Button(s.remove, role: .destructive) {
                                    selected = entry.toolId
                                    confirmingRemoval = true
                                }
                            }
                    }
                    .onMove { model.moveTools(from: $0, to: $1) }
                }
                .listStyle(.sidebar)
                .scrollContentBackground(.hidden)
                VStack(alignment: .leading, spacing: 6) {
                    Text(s.toolsHint).secondary(model.zones, size: 11.5)
                    if model.hasRemovedBundledTools {
                        Button(s.restoreBundledTools, action: restoreBundled)
                            .controlSize(.small)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
            }
        } detail: {
            if let tool = current {
                ToolDetail(model: model, tool: tool, showAI: showAI, onRemove: { confirmingRemoval = true }).id(tool.id)
            } else {
                Text(model.tools.isEmpty ? s.noTools : s.chooseTool)
                    .foregroundStyle(Color(nsColor: model.zones.secondaryText))
            }
        }
        .onAppear { state.onAdd = chooseFolder }
        .alert(pending.map { s.installTitle(model.toolName($0.tool)) } ?? "", isPresented: $confirmingInstall) {
            Button(s.install, action: install)
            Button(s.cancel, role: .cancel) { pending = nil }
        } message: {
            if let tool = pending?.tool {
                Text(s.installDetails(
                    version: tool.version, description: localizedText(tool.description, locale: s.language),
                    inputs: tool.input, actions: tool.actions))
            }
        }
        .alert(current.map { s.removeTitle(model.toolName($0)) } ?? "", isPresented: $confirmingRemoval) {
            Button(s.remove, role: .destructive, action: remove)
            Button(s.cancel, role: .cancel) {}
        } message: {
            if let tool = current {
                Text(model.isInstalled(tool) ? s.removeToolMessage : s.removeBundledToolMessage)
            }
        }
        .alert(failure?.title ?? "", isPresented: $showingFailure) {
            Button(s.ok) {}
        } message: {
            Text(failure?.message ?? "")
        }
    }

    /// Lets the user pick a tool folder, then asks the core what it is.
    private func chooseFolder() {
        let s = model.strings
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = s.install
        panel.message = s.installToolPrompt
        guard panel.runModal() == .OK, let folder = panel.url else { return }
        switch model.inspectTool(folder) {
        case .success(let tool):
            pending = (folder, tool)
            confirmingInstall = true
        case .failure(let error):
            fail(s.installFailed, error)
        }
    }

    private func install() {
        guard let folder = pending?.folder else { return }
        pending = nil
        switch model.installTool(folder) {
        case .success(let tool): selected = tool.id
        case .failure(let error): fail(model.strings.installFailed, error)
        }
    }

    private func remove() {
        guard let tool = current else { return }
        switch model.removeTool(tool) {
        case .success: selected = model.tools.first?.toolId
        case .failure(let error): fail(model.strings.removeFailed, error)
        }
    }

    private func restoreBundled() {
        switch model.restoreBundledTools() {
        case .success:
            if selected == nil { selected = model.tools.first?.toolId }
        case .failure(let error):
            fail(model.strings.restoreFailed, error)
        }
    }

    private func fail(_ title: String, _ error: ErrorInfo) {
        failure = (title, error.message)
        showingFailure = true
    }
}

private struct ToolRow: View {
    @ObservedObject var model: SettingsModel
    let entry: ToolEntry

    var body: some View {
        let name = model.tool(entry.toolId).map(model.toolName) ?? entry.toolId
        let providerName = model.toolProvider(entry.toolId).map(model.providerName)
        HStack(spacing: 9) {
            Image(systemName: ToolBadge(icon: model.tool(entry.toolId)?.icon).symbol)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Color(nsColor: model.zones.secondaryText))
                .frame(width: 20)
                .opacity(entry.enabled ? 1 : 0.55)
            VStack(alignment: .leading, spacing: 1) {
                Text(name)
                    .font(.system(size: 13, weight: .medium))
                    .lineLimit(1)
                    .opacity(entry.enabled ? 1 : 0.55)
                if let providerName {
                    Text(providerName)
                        .secondary(model.zones, size: 11.5)
                        .lineLimit(1)
                        .opacity(entry.enabled ? 1 : 0.55)
                }
            }
            Spacer(minLength: 4)
            // A column of switches in the accent colour would outrank the page beside it.
            Toggle(name, isOn: Binding(get: { entry.enabled }, set: { model.setEnabled(entry.toolId, $0) }))
                .labelsHidden()
                .toggleStyle(.switch)
                .controlSize(.mini)
                .tint(Color(nsColor: model.zones.quietSwitch))
        }
        .padding(.vertical, 3)
    }
}

private struct ToolDetail: View {
    @ObservedObject var model: SettingsModel
    let tool: ToolSummary
    let showAI: () -> Void
    let onRemove: () -> Void

    var body: some View {
        let s = model.strings
        let enabled = model.tools.first { $0.toolId == tool.id }?.enabled ?? true
        let description = localizedText(tool.description, locale: s.language)
        let fields = ParamField.fields(of: tool, language: s.language)
        let zones = model.zones
        WellForm {
            HStack(alignment: .top, spacing: 14) {
                Image(systemName: ToolBadge(tool).symbol)
                    .font(.system(size: 22, weight: .medium))
                    .foregroundStyle(Color(nsColor: zones.secondaryText))
                    .frame(width: 30, height: 24)
                VStack(alignment: .leading, spacing: 4) {
                    Text(model.toolName(tool)).font(.system(size: 19, weight: .semibold))
                    if !description.isEmpty {
                        Text(description).secondary(zones, size: 13).fixedSize(horizontal: false, vertical: true)
                    }
                    Text(capabilities(s).joined(separator: " · ")).secondary(zones)
                }
            }
            .padding(.horizontal, 2)
            WellSection {
                WellToggle(s.enabled, isOn: Binding(get: { enabled }, set: { model.setEnabled(tool.id, $0) }))
                WellRecorder(s.shortcut, hotkey: HotkeyNames.tool(tool.id), model: model)
                if HotkeyNames.hasScreenshot(tool) {
                    WellRecorder(s.screenshotShortcut, hint: s.screenshotShortcutHint, hotkey: HotkeyNames.screenshot(tool.id), model: model)
                }
            }
            WellSection(s.ai) {
                if model.providerIds.isEmpty {
                    WellRow(s.noAIYet) { Button(s.goToAI, action: showAI) }
                } else {
                    WellPicker(
                        s.model, selection: Binding(get: { model.toolProvider(tool.id) ?? "" }, set: { model.setToolProvider(tool.id, $0) }),
                        options: model.providerIds.map { ($0, model.providerName($0)) })
                }
            }
            if !fields.isEmpty {
                WellSection(s.parameters) {
                    ForEach(fields, id: \.name) { field in
                        ParamControl(model: model, toolId: tool.id, field: field)
                    }
                }
            }
            WellSection {
                if model.isInstalled(tool), let folder = model.folder(of: tool) {
                    WellRow(s.installedTool, hint: folder.path) {
                        HStack(spacing: 8) {
                            Button(s.showInFinder) { NSWorkspace.shared.activateFileViewerSelecting([folder]) }
                            Button(s.remove, role: .destructive, action: onRemove)
                        }
                    }
                } else {
                    WellRow(s.bundledTool) { Button(s.remove, role: .destructive, action: onRemove) }
                }
            }
        }
    }

    private func capabilities(_ s: Strings) -> [String] {
        var result: [String] = []
        if tool.input.contains("text") { result.append(s.capText) }
        if tool.input.contains("image") { result.append(s.capImage) }
        if HotkeyNames.hasScreenshot(tool) { result.append(s.capOCR) }
        if tool.actions.contains("replace-selection") { result.append(s.capReplace) }
        return result
    }
}

/// One parameter, drawn by its type. Text and numbers are saved when the
/// user presses Return or leaves the page, not on every keystroke.
private struct ParamControl: View {
    @ObservedObject var model: SettingsModel
    let toolId: String
    let field: ParamField

    var body: some View {
        let value = model.paramValue(field, tool: toolId)
        switch field.kind {
        case .choice(let options):
            WellPicker(
                field.label, selection: Binding(get: { value.stringValue ?? "" }, set: { model.setParam(.string($0), of: field, tool: toolId) }),
                options: options.map { ($0.value, $0.label) })
        case .toggle:
            WellToggle(field.label, isOn: Binding(get: { value.boolValue ?? false }, set: { model.setParam(.bool($0), of: field, tool: toolId) }))
        case .number:
            CommittedField(label: field.label, multiline: false, initial: value.numberValue.map(displayNumber) ?? "") { text in
                if let number = Double(text.trimmingCharacters(in: .whitespaces)) { model.setParam(.number(number), of: field, tool: toolId) }
            }
        case .text(let multiline):
            CommittedField(label: field.label, multiline: multiline, initial: value.stringValue ?? "") { text in
                model.setParam(.string(text), of: field, tool: toolId)
            }
        }
    }
}

private struct CommittedField: View {
    let label: String
    let multiline: Bool
    let commit: (String) -> Void
    @State private var text: String

    init(label: String, multiline: Bool, initial: String, commit: @escaping (String) -> Void) {
        self.label = label
        self.multiline = multiline
        self.commit = commit
        _text = State(initialValue: initial)
    }

    var body: some View {
        WellRow(label) {
            Group {
                if multiline {
                    TextField(label, text: $text, axis: .vertical).lineLimit(3...8)
                } else {
                    TextField(label, text: $text)
                }
            }
            .modifier(WellFieldStyle())
        }
        .onSubmit { commit(text) }
        .onDisappear { commit(text) }
    }
}

/// A number without ".0" when it is whole.
private func displayNumber(_ value: Double) -> String {
    value.rounded() == value && abs(value) < 1e15 ? String(Int64(value)) : String(value)
}

// MARK: - AI providers

private struct ProviderPage: View {
    @ObservedObject var model: SettingsModel
    @ObservedObject var state: MainWindowState
    @State private var selected: String?
    /// The form is for a new provider, not yet in the list.
    @State private var creating = false
    @State private var confirmingRemoval = false

    /// The provider the form shows: the selection while it exists, else the first.
    private var current: String? {
        if creating { return nil }
        if let selected, model.providerIds.contains(selected) { return selected }
        return model.providerIds.first
    }

    var body: some View {
        let s = model.strings
        SplitPage {
            List(selection: Binding(get: { current }, set: { next in
                selected = next
                if next != nil { creating = false }
            })) {
                ForEach(model.providerIds, id: \.self) { id in
                    ProviderRow(model: model, id: id)
                        .sidebarRow(selected: id == current, model.zones)
                        .tag(id)
                        .contextMenu {
                            Button(s.remove, role: .destructive) {
                                selected = id
                                creating = false
                                confirmingRemoval = true
                            }
                        }
                }
            }
            .listStyle(.sidebar)
            .scrollContentBackground(.hidden)
        } detail: {
            if creating || current != nil {
                ProviderForm(model: model, id: current, onRemove: current == nil ? nil : { confirmingRemoval = true }) { id in
                    creating = false
                    selected = id
                }
                .id(current ?? "new")
            } else {
                VStack(spacing: 10) {
                    Image(systemName: "cpu")
                        .font(.system(size: 34, weight: .regular))
                        .foregroundStyle(Color(nsColor: model.zones.secondaryText))
                    Text(s.noAIsTitle).font(.system(size: 15, weight: .semibold))
                    Text(s.noAIsSubtitle)
                        .secondary(model.zones, size: 13)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 300)
                    Button(s.addFirstAI) { creating = true }
                        .primaryButton(model.zones)
                        .padding(.top, 4)
                }
            }
        }
        .onAppear { state.onAdd = { creating = true } }
        .alert(current.map { s.removeTitle(model.providerName($0)) } ?? "", isPresented: $confirmingRemoval) {
            Button(s.remove, role: .destructive) {
                if let id = current {
                    model.removeProvider(id)
                    selected = model.providerIds.first
                }
            }
            Button(s.cancel, role: .cancel) {}
        } message: {
            Text(s.removeMessage)
        }
    }
}

private struct ProviderRow: View {
    @ObservedObject var model: SettingsModel
    let id: String

    var body: some View {
        HStack(spacing: 9) {
            VStack(alignment: .leading, spacing: 1) {
                Text(model.providerName(id))
                    .font(.system(size: 13, weight: .medium))
                    .lineLimit(1)
                Text(model.provider(id)?.model ?? "")
                    .secondary(model.zones, size: 11.5)
                    .lineLimit(1)
            }
            Spacer()
            if let color = dotColor {
                Circle().fill(Color(nsColor: color)).frame(width: 7, height: 7)
            }
        }
        .padding(.vertical, 3)
    }

    private var dotColor: NSColor? {
        switch model.checks[id] {
        case .running?: return model.zones.faintText
        case .passed?: return model.zones.green
        case .failed?: return model.zones.red
        case nil: return nil
        }
    }
}

struct ProviderForm: View {
    @ObservedObject var model: SettingsModel
    /// Nil for a new provider.
    let id: String?
    /// Inside the setup guide: the well and its buttons alone, with a plain
    /// Save, so the guide's Continue stays the one prominent button.
    let inGuide: Bool
    let onRemove: (() -> Void)?
    let created: (String) -> Void
    @State private var draft: ProviderDraft
    @State private var original: ProviderDraft
    @State private var problems: [FormProblem] = []
    @State private var showKey = false

    private static let kinds: [ProviderKind] = [.openAICompatible, .anthropic, .gemini]

    init(model: SettingsModel, id: String?, inGuide: Bool = false, onRemove: (() -> Void)? = nil, created: @escaping (String) -> Void) {
        self.model = model
        self.id = id
        self.inGuide = inGuide
        self.onRemove = onRemove
        self.created = created
        let draft = id.flatMap { ProviderList.fields($0, in: model.settings.ai) }.map(ProviderDraft.init) ?? ProviderDraft.suggested(.openAICompatible)
        _draft = State(initialValue: draft)
        _original = State(initialValue: draft)
    }

    private var dirty: Bool { id == nil || draft != original }

    private var zones: Zones { model.zones }

    var body: some View {
        let s = model.strings
        if inGuide {
            VStack(spacing: 10) {
                rows(s)
                actions(s)
            }
        } else {
            VStack(spacing: 0) {
                WellForm { rows(s) }
                Hairline(strong: true)
                actions(s)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(Color(nsColor: zones.log))
            }
        }
    }

    private func rows(_ s: Strings) -> some View {
        let hasKey = id.map { model.keyStatus[$0] == true } ?? false
        return WellSection(inGuide ? nil : (id == nil ? s.newAI : model.providerName(id!))) {
            WellRow(s.name) { TextField(s.name, text: $draft.name, prompt: Text(s.namePlaceholder)).modifier(WellFieldStyle()) }
            WellPicker(
                s.kind, selection: Binding(get: { draft.kind }, set: { draft.switchKind(to: $0, followSuggestion: id == nil) }),
                options: Self.kinds.map { ($0, s.kindName($0)) })
            WellRow(s.baseUrl) {
                TextField(s.baseUrl, text: $draft.baseUrl, prompt: Text(ProviderDraft.exampleBaseUrl(draft.kind))).modifier(WellFieldStyle())
            }
            WellRow(s.apiKey) {
                HStack(spacing: 6) {
                    Group {
                        if showKey {
                            TextField(s.apiKey, text: $draft.key, prompt: Text(hasKey ? s.keyKeep : s.keyEnter))
                        } else {
                            SecureField(s.apiKey, text: $draft.key, prompt: Text(hasKey ? s.keyKeep : s.keyEnter))
                        }
                    }
                    .modifier(WellFieldStyle(width: 220))
                    Button {
                        showKey.toggle()
                    } label: {
                        Image(systemName: showKey ? "eye.slash" : "eye")
                            .foregroundStyle(Color(nsColor: zones.secondaryText))
                            .frame(width: 22)
                    }
                    .buttonStyle(.plain)
                    .help(showKey ? s.hideKey : s.showKey)
                    .accessibilityLabel(showKey ? s.hideKey : s.showKey)
                    .disabled(draft.key.isEmpty)
                }
            }
            WellRow(s.model) {
                TextField(s.model, text: $draft.model, prompt: Text(ProviderDraft.exampleModel(draft.kind))).modifier(WellFieldStyle())
            }
            ForEach(problems.indices, id: \.self) { index in
                Text(s.problem(problems[index])).foregroundStyle(Color(nsColor: zones.red))
            }
        }
    }

    private func actions(_ s: Strings) -> some View {
        HStack(alignment: .center, spacing: 8) {
            if let onRemove, !inGuide {
                Button(s.remove, role: .destructive, action: onRemove)
            }
            status(s)
            Spacer(minLength: 12)
            Button(s.check) { check() }
                .disabled(model.checks[id ?? ""] == .running)
            if inGuide {
                Button(s.save) { save() }
                    .disabled(!dirty)
            } else {
                Button(s.save) { save() }
                    .primaryButton(zones)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!dirty)
            }
        }
    }

    @ViewBuilder
    private func status(_ s: Strings) -> some View {
        switch id.flatMap({ model.checks[$0] }) {
        case .running?:
            HStack(spacing: 6) {
                ProgressView().controlSize(.small)
                Text(s.checking).secondary(zones, size: 12.5)
            }
        case .passed(let latency)?:
            GoodStatus(text: s.available(seconds: latency / 1000))
        case .failed(let error)?:
            Text("\(s.checkError(error.code)) \(error.message)")
                .foregroundStyle(Color(nsColor: zones.red)).font(.callout).lineLimit(3).textSelection(.enabled)
        case nil:
            EmptyView()
        }
    }

    /// Saves and returns the provider's id; nil when nothing was saved.
    @discardableResult
    private func save() -> String? {
        switch model.saveProvider(draft, id: id) {
        case .saved(let saved):
            problems = []
            draft = ProviderList.fields(saved, in: model.settings.ai).map(ProviderDraft.init) ?? ProviderDraft()
            original = draft
            if id == nil { created(saved) }
            return saved
        case .invalid(let found):
            problems = found
            return nil
        case .failed:
            return nil
        }
    }

    /// Checks the provider as saved; unsaved changes are saved first.
    private func check() {
        guard let target = dirty ? save() : id else { return }
        model.check(target)
    }
}

// MARK: - Settings

private struct SettingsPage: View {
    @ObservedObject var model: SettingsModel
    @State private var accessibilityGranted = AXIsProcessTrusted()
    @State private var screenGranted = CGPreflightScreenCaptureAccess()
    /// Screen Recording was asked for: it takes effect when Toolery is opened again, so offer that.
    @State private var screenRequested = false
    @State private var launchAtLogin = LaunchAtLogin.isEnabled
    @State private var launchError: String?

    var body: some View {
        let s = model.strings
        WellForm {
            WellSection(s.sectionGeneral) {
                WellPicker(
                    s.interfaceLanguage, selection: Binding(get: { model.interfaceChoice }, set: { model.setInterfaceChoice($0) }),
                    options: CoreSettings.interfaceChoices.map { ($0, s.interfaceChoiceName($0)) })
                WellToggle(s.launchAtLogin, isOn: Binding(get: { launchAtLogin }, set: { setLaunchAtLogin($0) }))
                if let launchError {
                    Text(s.launchAtLoginFailed + launchError).font(.system(size: 12)).foregroundStyle(Color(nsColor: model.zones.red))
                }
                WellRow(s.setupGuide, hint: s.setupGuideHint) { Button(s.showSetupGuide) { model.showSetupGuide() } }
            }

            WellSection(s.sectionShortcuts, footer: s.shortcutsReference) {
                WellRecorder(s.panelHotkey, hint: s.panelHotkeyHint, hotkey: HotkeyNames.panel, model: model)
                WellRecorder(s.followUpUndoShortcut, hint: s.followUpUndoShortcutHint, hotkey: HotkeyNames.followUpUndo, model: model)
            }

            WellSection(s.sectionDisplay) {
                PalettePicker(strings: s, selection: model.display.palette) { model.setPalette($0) }
                WellRow(s.textSize) {
                    SegmentPicker(
                        s.textSize, selection: Binding(get: { model.display.textSize }, set: { model.setTextSize($0) }),
                        options: DisplaySettings.textSizes.map { ($0, s.textSizeName($0)) }, zones: model.zones)
                }
                WellToggle(
                    s.markRevisions, hint: s.markRevisionsHint,
                    isOn: Binding(get: { model.display.markRevisions }, set: { model.setMarkRevisions($0) }))
            }

            WellSection(s.sectionPermissions) {
                // Asked for as in the setup guide: System Settings opens at the
                // permission, with Toolery's icon to drag into its list.
                permissionRow(title: s.permAccessibility, subtitle: s.permAccessibilityHint, granted: accessibilityGranted, s: s) {
                    model.permissions.ask(.accessibility) {
                        refreshPermissions()
                        // Back to the window the user asked from.
                        NSApp.forceActivate()
                    }
                }
                permissionRow(title: s.permScreen, subtitle: s.permScreenHint, granted: screenGranted, s: s) {
                    model.defaults.set(true, forKey: SetupGuideModel.screenRequestedKey)
                    screenRequested = true
                    model.permissions.ask(.screenRecording) { refreshPermissions() }
                }
                if screenRequested && !screenGranted {
                    WellRow(s.guideRelaunchHint) { Button(s.guideRelaunch) { AppLocation.relaunch() } }
                }
            }
        }
        .background(Color(nsColor: model.zones.canvas))
        .clipped()
        .onAppear(perform: refreshPermissions)
        .onDisappear { model.permissions.stop() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            refreshPermissions()
        }
    }

    private func refreshPermissions() {
        accessibilityGranted = AXIsProcessTrusted()
        screenGranted = CGPreflightScreenCaptureAccess()
        screenRequested = model.defaults.bool(forKey: SetupGuideModel.screenRequestedKey)
        launchAtLogin = LaunchAtLogin.isEnabled
    }

    private func setLaunchAtLogin(_ on: Bool) {
        do {
            try LaunchAtLogin.set(on)
            launchError = nil
        } catch {
            launchError = error.localizedDescription
        }
        launchAtLogin = LaunchAtLogin.isEnabled
    }

    private func permissionRow(title: String, subtitle: String, granted: Bool, s: Strings, grant: @escaping () -> Void) -> some View {
        WellRow(title, hint: subtitle) {
            if granted {
                GoodStatus(text: s.permGranted)
            } else {
                Button(s.grantAccess, action: grant)
            }
        }
    }
}
