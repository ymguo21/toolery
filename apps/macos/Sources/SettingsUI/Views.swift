import AppContracts
import AppKit
import ApplicationServices
import CoreGraphics
import KeyboardShortcuts
import SwiftUI
import TooleryCore

// The main window: a native macOS unified toolbar with centered segmented page
// switching (Tools, AI Provider, Settings). Tools and AI Provider show a list
// on a sidebar material beside the selected item's grouped form, with colored
// SF Symbol badges.

enum MainPage: String, CaseIterable, Identifiable {
    case tools, ai, settings

    var id: String { rawValue }

    var symbol: String {
        switch self {
        case .tools: return "wrench.and.screwdriver"
        case .ai: return "sparkles"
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

/// A symbol and tint for a squircle badge.
private struct BadgeStyle {
    let symbol: String
    let color: Color

    static func forTool(_ tool: ToolSummary?) -> BadgeStyle {
        let badge = ToolBadge(icon: tool?.icon)
        return BadgeStyle(symbol: badge.symbol, color: badge.color)
    }

    static func forProvider(_ kind: ProviderKind?) -> BadgeStyle {
        switch kind {
        case .openAICompatible?: return BadgeStyle(symbol: "globe", color: .blue)
        case .anthropic?: return BadgeStyle(symbol: "sparkle", color: .orange)
        case .gemini?: return BadgeStyle(symbol: "sparkles", color: .purple)
        case nil: return BadgeStyle(symbol: "cpu", color: .secondary)
        }
    }
}

private struct SquircleBadge: View {
    let style: BadgeStyle
    var size: CGFloat = 26
    var iconSize: CGFloat = 12.5
    var radius: CGFloat = 8

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .fill(style.color.opacity(0.15))
            Image(systemName: style.symbol)
                .symbolRenderingMode(.hierarchical)
                .font(.system(size: iconSize, weight: .semibold))
                .foregroundStyle(style.color)
        }
        .frame(width: size, height: size)
    }
}

/// Native translucent sidebar material behind the master list column.
private struct SidebarMaterial: NSViewRepresentable {
    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        view.material = .sidebar
        view.blendingMode = .behindWindow
        view.state = .followsWindowActiveState
        return view
    }
    func updateNSView(_ nsView: NSVisualEffectView, context: Context) {}
}

private let listWidth: CGFloat = 236

struct MainView: View {
    @ObservedObject var model: SettingsModel
    @ObservedObject var state: MainWindowState

    var body: some View {
        VStack(spacing: 0) {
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
    }
}

/// The file problem and the last save error, above the page.
private struct Messages: View {
    @ObservedObject var model: SettingsModel

    var body: some View {
        let lines = [model.fileProblem.map { (model.strings.fileProblem + $0, Color.orange) }, model.saveError.map { ($0, Color.red) }].compactMap { $0 }
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(lines.indices, id: \.self) { index in
                    HStack(spacing: 6) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .foregroundStyle(lines[index].1)
                            .font(.callout)
                        Text(lines[index].0).foregroundStyle(lines[index].1).font(.callout).lineLimit(3)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(10)
            .background(Color.orange.opacity(0.08))
            Divider()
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
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                List(selection: Binding<String?>(get: { current?.id }, set: { selected = $0 })) {
                    ForEach(model.tools, id: \.toolId) { entry in
                        ToolRow(model: model, entry: entry)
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
                    Text(s.toolsHint)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    if model.hasRemovedBundledTools {
                        Button(s.restoreBundledTools, action: restoreBundled)
                            .controlSize(.small)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
            }
            .frame(width: listWidth)
            .background(SidebarMaterial())
            Divider()
            if let tool = current {
                ToolDetail(model: model, tool: tool, showAI: showAI, onRemove: { confirmingRemoval = true }).id(tool.id)
            } else {
                Text(model.tools.isEmpty ? s.noTools : s.chooseTool)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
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
            SquircleBadge(style: BadgeStyle.forTool(model.tool(entry.toolId)), size: 24, iconSize: 12, radius: 6)
                .opacity(entry.enabled ? 1 : 0.45)
            VStack(alignment: .leading, spacing: 1) {
                Text(name)
                    .font(.system(size: 13, weight: .medium))
                    .lineLimit(1)
                    .opacity(entry.enabled ? 1 : 0.5)
                if let providerName {
                    Text(providerName)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .opacity(entry.enabled ? 1 : 0.6)
                }
            }
            Spacer(minLength: 4)
            Toggle("", isOn: Binding(get: { entry.enabled }, set: { model.setEnabled(entry.toolId, $0) }))
                .labelsHidden()
                .toggleStyle(.switch)
                .controlSize(.mini)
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
        let caps = capabilities(s)
        Form {
            Section {
                HStack(alignment: .top, spacing: 13) {
                    SquircleBadge(style: BadgeStyle.forTool(tool), size: 40, iconSize: 19, radius: 10)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(model.toolName(tool)).font(.title3.weight(.semibold))
                        if !description.isEmpty {
                            Text(description)
                                .font(.callout)
                                .foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        if !caps.isEmpty {
                            HStack(spacing: 6) {
                                ForEach(caps, id: \.self) { cap in
                                    Text(cap)
                                        .font(.system(size: 10.5, weight: .medium))
                                        .foregroundStyle(.secondary)
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 2)
                                        .background(Capsule().fill(Color.primary.opacity(0.06)))
                                }
                            }
                            .padding(.top, 2)
                        }
                    }
                }
                .padding(.vertical, 4)
                Toggle(s.enabled, isOn: Binding(get: { enabled }, set: { model.setEnabled(tool.id, $0) }))
                LabeledContent(s.shortcut) {
                    KeyboardShortcuts.Recorder(for: KeyboardShortcuts.Name(HotkeyNames.tool(tool.id))) { _ in model.hotkeyChanged() }
                }
                if HotkeyNames.hasScreenshot(tool) {
                    LabeledContent {
                        KeyboardShortcuts.Recorder(for: KeyboardShortcuts.Name(HotkeyNames.screenshot(tool.id))) { _ in model.hotkeyChanged() }
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(s.screenshotShortcut)
                            Text(s.screenshotShortcutHint).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            Section(s.ai) {
                if model.providerIds.isEmpty {
                    HStack {
                        Text(s.noAIYet).foregroundStyle(.secondary)
                        Spacer()
                        Button(s.goToAI, action: showAI)
                    }
                } else {
                    Picker(s.model, selection: Binding(get: { model.toolProvider(tool.id) ?? "" }, set: { model.setToolProvider(tool.id, $0) })) {
                        ForEach(model.providerIds, id: \.self) { Text(model.providerName($0)).tag($0) }
                    }
                }
            }
            if !fields.isEmpty {
                Section(s.parameters) {
                    ForEach(fields, id: \.name) { field in
                        ParamControl(model: model, toolId: tool.id, field: field)
                    }
                }
            }
            Section {
                if model.isInstalled(tool), let folder = model.folder(of: tool) {
                    LabeledContent {
                        HStack(spacing: 8) {
                            Button(s.showInFinder) { NSWorkspace.shared.activateFileViewerSelecting([folder]) }
                            Button(s.remove, role: .destructive, action: onRemove)
                        }
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(s.installedTool)
                            Text(folder.path).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                        }
                    }
                } else {
                    LabeledContent {
                        Button(s.remove, role: .destructive, action: onRemove)
                    } label: {
                        Text(s.bundledTool).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .formStyle(.grouped)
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
            Picker(field.label, selection: Binding(get: { value.stringValue ?? "" }, set: { model.setParam(.string($0), of: field, tool: toolId) })) {
                ForEach(options, id: \.value) { Text($0.label).tag($0.value) }
            }
        case .toggle:
            Toggle(field.label, isOn: Binding(get: { value.boolValue ?? false }, set: { model.setParam(.bool($0), of: field, tool: toolId) }))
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
        Group {
            if multiline {
                TextField(label, text: $text, axis: .vertical).lineLimit(3...8)
            } else {
                TextField(label, text: $text)
            }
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
        HStack(spacing: 0) {
            List(selection: Binding(get: { current }, set: { next in
                selected = next
                if next != nil { creating = false }
            })) {
                ForEach(model.providerIds, id: \.self) { id in
                    ProviderRow(model: model, id: id)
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
            .frame(width: listWidth)
            .background(SidebarMaterial())
            Divider()
            if creating || current != nil {
                ProviderForm(model: model, id: current, onRemove: current == nil ? nil : { confirmingRemoval = true }) { id in
                    creating = false
                    selected = id
                }
                .id(current ?? "new")
            } else {
                VStack(spacing: 12) {
                    SquircleBadge(style: BadgeStyle(symbol: "sparkles", color: .accentColor), size: 48, iconSize: 22, radius: 14)
                    Text(s.noAIsTitle).font(.headline)
                    Text(s.noAIsSubtitle)
                        .font(.callout)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 300)
                    Button(s.addFirstAI) { creating = true }
                        .buttonStyle(.borderedProminent)
                        .padding(.top, 4)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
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
        let kind = model.provider(id)?.kind
        HStack(spacing: 9) {
            SquircleBadge(style: BadgeStyle.forProvider(kind), size: 24, iconSize: 12, radius: 6)
            VStack(alignment: .leading, spacing: 1) {
                Text(model.providerName(id))
                    .font(.system(size: 13, weight: .medium))
                    .lineLimit(1)
                Text(model.provider(id)?.model ?? "")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer()
            if let color = dotColor {
                Circle().fill(color).frame(width: 7.5, height: 7.5)
            }
        }
        .padding(.vertical, 3)
    }

    private var dotColor: Color? {
        switch model.checks[id] {
        case .running?: return .gray
        case .passed?: return .green
        case .failed?: return .red
        case nil: return nil
        }
    }
}

struct ProviderForm: View {
    @ObservedObject var model: SettingsModel
    /// Nil for a new provider.
    let id: String?
    /// Inside the setup guide: no divider of its own and a plain Save, so the
    /// guide's Continue stays the one prominent button.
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

    var body: some View {
        let s = model.strings
        let hasKey = id.map { model.keyStatus[$0] == true } ?? false
        VStack(spacing: 0) {
            Form {
                Section(id == nil ? s.newAI : model.providerName(id!)) {
                    TextField(s.name, text: $draft.name, prompt: Text(s.namePlaceholder))
                    Picker(s.kind, selection: Binding(get: { draft.kind }, set: { draft.switchKind(to: $0, followSuggestion: id == nil) })) {
                        ForEach(Self.kinds, id: \.self) { Text(s.kindName($0)).tag($0) }
                    }
                    TextField(s.baseUrl, text: $draft.baseUrl, prompt: Text(ProviderDraft.exampleBaseUrl(draft.kind)))
                    LabeledContent(s.apiKey) {
                        HStack(spacing: 6) {
                            Group {
                                if showKey {
                                    TextField("", text: $draft.key, prompt: Text(hasKey ? s.keyKeep : s.keyEnter))
                                } else {
                                    SecureField("", text: $draft.key, prompt: Text(hasKey ? s.keyKeep : s.keyEnter))
                                }
                            }
                            .labelsHidden()
                            Button {
                                showKey.toggle()
                            } label: {
                                Image(systemName: showKey ? "eye.slash" : "eye")
                                    .foregroundStyle(.secondary)
                            }
                            .buttonStyle(.plain)
                            .help(showKey ? s.hideKey : s.showKey)
                            .disabled(draft.key.isEmpty)
                        }
                    }
                    TextField(s.model, text: $draft.model, prompt: Text(ProviderDraft.exampleModel(draft.kind)))
                }
                if !problems.isEmpty {
                    Section {
                        ForEach(problems.indices, id: \.self) { index in
                            Text(s.problem(problems[index])).foregroundStyle(.red)
                        }
                    }
                }
            }
            .formStyle(.grouped)
            if !inGuide { Divider() }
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
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut(.defaultAction)
                        .disabled(!dirty)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, inGuide ? 8 : 12)
        }
    }

    @ViewBuilder
    private func status(_ s: Strings) -> some View {
        switch id.flatMap({ model.checks[$0] }) {
        case .running?:
            HStack(spacing: 6) {
                ProgressView().controlSize(.small)
                Text(s.checking).font(.callout).foregroundStyle(.secondary)
            }
        case .passed(let latency)?:
            Label(s.available(seconds: latency / 1000), systemImage: "checkmark.circle.fill")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(.green)
                .padding(.horizontal, 9)
                .padding(.vertical, 4)
                .background(Capsule().fill(Color.green.opacity(0.13)))
        case .failed(let error)?:
            Text("\(s.checkError(error.code)) \(error.message)")
                .foregroundStyle(.red).font(.callout).lineLimit(3).textSelection(.enabled)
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
        Form {
            Section(s.sectionGeneral) {
                Picker(s.interfaceLanguage, selection: Binding(get: { model.interfaceChoice }, set: { model.setInterfaceChoice($0) })) {
                    ForEach(CoreSettings.interfaceChoices, id: \.self) { Text(s.interfaceChoiceName($0)).tag($0) }
                }
                Toggle(s.launchAtLogin, isOn: Binding(get: { launchAtLogin }, set: { setLaunchAtLogin($0) }))
                if let launchError {
                    Text(s.launchAtLoginFailed + launchError).font(.caption).foregroundStyle(.red)
                }
                LabeledContent {
                    Button(s.showSetupGuide) { model.showSetupGuide() }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.setupGuide)
                        Text(s.setupGuideHint).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }

            Section {
                LabeledContent {
                    KeyboardShortcuts.Recorder(for: KeyboardShortcuts.Name(HotkeyNames.panel)) { _ in model.hotkeyChanged() }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.panelHotkey)
                        Text(s.panelHotkeyHint).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
                LabeledContent {
                    KeyboardShortcuts.Recorder(for: KeyboardShortcuts.Name(HotkeyNames.followUpUndo)) { _ in model.hotkeyChanged() }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.followUpUndoShortcut)
                        Text(s.followUpUndoShortcutHint).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
            } header: {
                Text(s.sectionShortcuts)
            } footer: {
                Text(s.shortcutsReference).font(.caption).foregroundStyle(.secondary)
            }

            Section(s.sectionDisplay) {
                Picker(s.textSize, selection: Binding(get: { model.display.textSize }, set: { model.setTextSize($0) })) {
                    ForEach(DisplaySettings.textSizes, id: \.self) { Text(s.textSizeName($0)).tag($0) }
                }
                .pickerStyle(.segmented)
                Toggle(isOn: Binding(get: { model.display.markRevisions }, set: { model.setMarkRevisions($0) })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.markRevisions)
                        Text(s.markRevisionsHint).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }

            Section(s.sectionPermissions) {
                // Asked for as in the setup guide: System Settings opens at the
                // permission, with Toolery's icon to drag into its list.
                permissionRow(
                    title: s.permAccessibility,
                    subtitle: s.permAccessibilityHint,
                    granted: accessibilityGranted,
                    s: s
                ) {
                    model.permissions.ask(.accessibility) {
                        refreshPermissions()
                        // Back to the window the user asked from.
                        NSApp.forceActivate()
                    }
                }
                permissionRow(
                    title: s.permScreen,
                    subtitle: s.permScreenHint,
                    granted: screenGranted,
                    s: s
                ) {
                    model.defaults.set(true, forKey: SetupGuideModel.screenRequestedKey)
                    screenRequested = true
                    model.permissions.ask(.screenRecording) { refreshPermissions() }
                }
                if screenRequested && !screenGranted {
                    LabeledContent {
                        Button(s.guideRelaunch) { AppLocation.relaunch() }
                    } label: {
                        Text(s.guideRelaunchHint).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
        .formStyle(.grouped)
        .frame(maxWidth: 640)
        .frame(maxWidth: .infinity)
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
        LabeledContent {
            if granted {
                Label(s.permGranted, systemImage: "checkmark.circle.fill")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(.green)
            } else {
                Button(s.grantAccess, action: grant)
            }
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(subtitle).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
