import AppContracts
import Foundation
import TooleryCore

/// The last check of one provider. Kept in memory only.
enum CheckState: Equatable {
    case running
    case passed(latencyMs: Double)
    case failed(ErrorInfo)
}

/// What the main window shows and edits. Used on the main thread only.
///
/// Every change is written at once: settings through `SettingsStore` (the
/// core re-reads the file on its next run, so it needs no notice), keys to
/// the key store, the tool list to `UserDefaults`, installed tools through
/// the `ToolLibrary`. `changed` is called after each one so the shell can refresh.
final class SettingsModel: ObservableObject {
    @Published private(set) var settings: AppSettings
    @Published private(set) var toolSummaries: [ToolSummary] = []
    @Published private(set) var tools: [ToolEntry] = []
    /// Whether a key is stored, per provider id.
    @Published private(set) var keyStatus: [String: Bool] = [:]
    @Published private(set) var checks: [String: CheckState] = [:]
    /// Why the last save failed, shown until the next successful one.
    @Published var saveError: String?
    /// Why the settings file could not be used (`SettingsStore.problem`).
    @Published private(set) var fileProblem: String?
    /// Text size and revision marks, kept in `defaults`.
    @Published private(set) var display: DisplaySettings

    let store: SettingsStore
    let keys: ProviderKeyStore
    let toolStore: ToolListStore
    let defaults: UserDefaults
    /// The text in the interface language of the settings, so a new choice shows at once.
    var strings: Strings { Strings(language: CoreSettings.interfaceLanguage(settings)) }
    var checker: ProviderChecker?
    var library: ToolLibrary?
    var changed: () -> Void = {}
    /// Opens the setup guide (the controller sets it).
    var showSetupGuide: () -> Void = {}
    /// Asks for permissions, for the setup guide and the Settings page alike.
    lazy var permissions = PermissionRequests(hint: { [unowned self] in self.strings.guideDragHint })

    init(store: SettingsStore, keys: ProviderKeyStore, toolStore: ToolListStore, defaults: UserDefaults = .standard) {
        self.store = store
        self.keys = keys
        self.toolStore = toolStore
        self.defaults = defaults
        settings = store.current()
        display = DisplaySettings.load(defaults)
    }

    /// Reads everything again; called each time the window opens.
    func reload() {
        settings = store.current()
        display = DisplaySettings.load(defaults)
        fileProblem = store.problem
        saveError = nil
        refreshKeys()
        refreshTools()
    }

    func tool(_ id: String) -> ToolSummary? { toolSummaries.first { $0.id == id } }

    // MARK: Tools

    func setEnabled(_ toolId: String, _ enabled: Bool) {
        guard let index = tools.firstIndex(where: { $0.toolId == toolId }) else { return }
        tools[index].enabled = enabled
        saveTools()
    }

    func moveTools(from source: IndexSet, to destination: Int) {
        tools.move(fromOffsets: source, toOffset: destination)
        saveTools()
    }

    func hotkeyChanged() { changed() }

    /// A tool's name in the interface language.
    func toolName(_ tool: ToolSummary) -> String {
        let name = localizedText(tool.name, locale: strings.language)
        return name.isEmpty ? tool.displayName : name
    }

    private func saveTools() {
        toolStore.save(tools)
        changed()
    }

    private func refreshTools() {
        toolSummaries = library?.tools ?? []
        tools = ToolOrder.merge(saved: toolStore.saved(), toolIds: toolSummaries.map(\.id))
    }

    /// The provider the tool uses (its choice, or the first provider).
    func toolProvider(_ toolId: String) -> String? { ProviderList.effective(for: toolId, in: settings) }

    func setToolProvider(_ toolId: String, _ providerId: String) {
        update { $0.toolProviders[toolId] = providerId }
    }

    func paramValue(_ field: ParamField, tool toolId: String) -> JSONValue {
        ToolParams.value(of: field, tool: toolId, in: settings)
    }

    func setParam(_ value: JSONValue, of field: ParamField, tool toolId: String) {
        update { ToolParams.set(value, of: field, tool: toolId, in: &$0) }
    }

    // MARK: Installed tools

    /// Whether the tool was installed by the user (as opposed to bundled).
    func isInstalled(_ tool: ToolSummary) -> Bool { library?.isInstalled(tool) ?? false }

    /// Whether any removed bundled tool can be restored.
    var hasRemovedBundledTools: Bool { library?.hasRemovedBundledTools ?? false }

    func folder(of tool: ToolSummary) -> URL? { library?.directory(of: tool) }

    /// The tool in `folder` as the core reads it, to confirm before installing,
    /// or the core's problem with it.
    func inspectTool(_ folder: URL) -> Result<ToolSummary, ErrorInfo> {
        guard let library else { return .failure(ErrorInfo(code: "not_configured", message: "The tools are not loaded")) }
        return Result { try library.inspect(folder) }.mapError(Self.errorInfo)
    }

    /// Copies the tool into the user's tools folder; the library reloads, the shell hears of it.
    func installTool(_ folder: URL) -> Result<ToolSummary, ErrorInfo> {
        guard let library else { return .failure(ErrorInfo(code: "not_configured", message: "The tools are not loaded")) }
        let result = Result { try library.install(folder) }.mapError(Self.errorInfo)
        refreshTools()
        return result
    }

    /// Removes an installed or bundled tool.
    func removeTool(_ tool: ToolSummary) -> Result<Void, ErrorInfo> {
        guard let library else { return .failure(ErrorInfo(code: "not_configured", message: "The tools are not loaded")) }
        let result = Result { try library.remove(tool) }.mapError(Self.errorInfo)
        refreshTools()
        return result
    }

    /// Restores bundled tools that were previously removed.
    func restoreBundledTools() -> Result<Void, ErrorInfo> {
        guard let library else { return .failure(ErrorInfo(code: "not_configured", message: "The tools are not loaded")) }
        let result = Result { try library.restoreBundled() }.mapError(Self.errorInfo)
        refreshTools()
        return result
    }

    private static func errorInfo(_ error: Error) -> ErrorInfo {
        (error as? ErrorInfo) ?? ErrorInfo(code: "unknown", message: "\(error)")
    }

    // MARK: Interface language

    /// One of `CoreSettings.interfaceChoices`.
    var interfaceChoice: String { CoreSettings.interfaceChoice(settings) }

    func setInterfaceChoice(_ choice: String) {
        update { $0.locale = choice }
    }

    // MARK: Display

    /// One of `DisplaySettings.textSizes`. Open panels follow at once.
    func setTextSize(_ size: String) {
        guard DisplaySettings.textSizes.contains(size), size != display.textSize else { return }
        display.textSize = size
        display.save(defaults)
        changed()
    }

    func setMarkRevisions(_ on: Bool) {
        guard on != display.markRevisions else { return }
        display.markRevisions = on
        display.save(defaults)
        changed()
    }

    /// One of `DisplaySettings.palettes`. The app and open panels follow at once.
    func setPalette(_ palette: String) {
        guard DisplaySettings.palettes.contains(palette), palette != display.palette else { return }
        display.palette = palette
        display.save(defaults)
        changed()
    }

    /// The colours of the windows.
    var zones: Zones { Zones(display.palette) }

    // MARK: Providers

    var providerIds: [String] { settings.ai.providers.map(\.id) }

    func provider(_ id: String) -> ProviderConfig? { settings.ai.providers.first { $0.id == id } }

    func providerName(_ id: String) -> String { provider(id).map(ProviderList.displayName) ?? id }

    enum SaveOutcome: Equatable {
        /// The provider's id.
        case saved(String)
        /// The form's problems; nothing was saved.
        case invalid([FormProblem])
        /// The file could not be written; `saveError` says why.
        case failed
    }

    /// Saves the provider `id`, or a new one when `id` is nil, and the key when one was typed.
    func saveProvider(_ draft: ProviderDraft, id: String?) -> SaveOutcome {
        let problems = draft.problems()
        guard problems.isEmpty else { return .invalid(problems) }
        let id = id ?? ProviderList.newId(for: settings.ai)
        guard update({ ProviderList.save(draft.fields, id: id, in: &$0.ai) }) else { return .failed }
        if !draft.trimmedKey.isEmpty { setKey(draft.trimmedKey, for: id) }
        checks[id] = nil
        return .saved(id)
    }

    /// Removes the provider and its key; tools that used it use the first provider.
    func removeProvider(_ id: String) {
        guard update({ ProviderList.remove(id, from: &$0) }) else { return }
        setKey(nil, for: id)
        checks[id] = nil
    }

    /// Asks the checker whether the provider answers, with the settings as saved.
    func check(_ id: String) {
        guard let checker else {
            checks[id] = .failed(ErrorInfo(code: "not_configured", message: "No provider checker"))
            return
        }
        checks[id] = .running
        checker.check(id) { [weak self] result in
            switch result {
            case .success(let answer): self?.checks[id] = .passed(latencyMs: answer.latencyMs)
            case .failure(let error): self?.checks[id] = .failed(error)
            }
        }
    }

    private func setKey(_ key: String?, for id: String) {
        do {
            try keys.setKey(key, for: id)
        } catch {
            saveError = strings.saveFailed + String(describing: error)
        }
        refreshKeys()
        changed()
    }

    private func refreshKeys() {
        keyStatus = Dictionary(providerIds.map { ($0, keys.hasKey(for: $0)) }, uniquingKeysWith: { first, _ in first })
    }

    /// Applies the change to the current settings and saves the file.
    @discardableResult
    private func update(_ change: (inout AppSettings) -> Void) -> Bool {
        var next = settings
        change(&next)
        do {
            try store.save(next)
        } catch {
            saveError = strings.saveFailed + String(describing: error)
            return false
        }
        settings = next
        saveError = nil
        fileProblem = nil
        refreshKeys()
        changed()
        return true
    }
}
