import AppContracts
import AppKit
import Combine
import SwiftUI
import TooleryCore

/// The tool list settings, the global hotkeys and the main window, as
/// `ToolSettings` and `HotkeyCenter` for the shell. Create one on the main
/// thread and use it from the main thread only.
///
/// - Settings (AI providers, each tool's provider and parameters) are saved
///   through `store`; keys go to `keys.json` next to it (`FileCredentialStore`).
/// - The tool list (order, enabled) is kept in `defaults` under "tools".
/// - Shortcuts are kept by KeyboardShortcuts in `UserDefaults.standard`
///   (`KeyboardShortcuts_panel`, `KeyboardShortcuts_tool-<tool id>`,
///   `KeyboardShortcuts_shot-<tool id>`, `KeyboardShortcuts_followUpUndo`).
/// - Display settings (`DisplaySettings`) are kept in `defaults`.
/// - Installing and removing tools goes through `library`.
public final class SettingsController: ToolSettings, HotkeyCenter {
    public var onChange: (() -> Void)?
    public var onPanel: (() -> Void)?
    public var onTool: ((String) -> Void)?
    public var onToolScreenshot: ((String) -> Void)?
    public var providerChecker: ProviderChecker? {
        get { model.checker }
        set { model.checker = newValue }
    }
    public var library: ToolLibrary? {
        get { model.library }
        set { model.library = newValue }
    }

    let model: SettingsModel
    private let hotkeys: HotkeyBackend
    private let toolStore: ToolListStore
    /// Tool ids whose hotkey handler is installed.
    private(set) var listenedTools = Set<String>()
    private(set) var window: NSWindow?
    private var windowToolbar: MainWindowToolbar?
    private let windowState = MainWindowState()
    private var closeObserver: NSObjectProtocol?
    private let defaults: UserDefaults
    private var guideWindow: NSWindow?
    private var guide: SetupGuideModel?
    private var guideCloseObserver: NSObjectProtocol?

    public convenience init(store: SettingsStore, defaults: UserDefaults = .standard) {
        self.init(store: store, keys: FileCredentialStore(settings: store.url), defaults: defaults, hotkeys: KeyboardShortcutsBackend())
    }

    init(store: SettingsStore, keys: ProviderKeyStore, defaults: UserDefaults, hotkeys: HotkeyBackend) {
        self.hotkeys = hotkeys
        self.defaults = defaults
        toolStore = ToolListStore(defaults: defaults)
        model = SettingsModel(store: store, keys: keys, toolStore: toolStore, defaults: defaults)
        model.changed = { [weak self] in self?.onChange?() }
        hotkeys.listen(HotkeyNames.panel) { [weak self] in self?.onPanel?() }
        hotkeys.installFollowUpUndoDefault(defaults: defaults)
        model.showSetupGuide = { [weak self] in self?.showSetupGuide() }
    }

    // MARK: ToolSettings

    public func tools(for tools: [ToolSummary]) -> [ToolEntry] {
        ToolOrder.merge(saved: toolStore.saved(), toolIds: tools.map(\.id))
    }

    public func showMainWindow() {
        model.reload()
        let window = self.window ?? makeWindow()
        // While the window is open the app is a regular one, in the Dock and
        // in ⌘Tab like any app with a window; it goes back to the menu bar
        // when the window closes. Activating is needed too: a menu bar app is
        // not active when its menu item is chosen, and the window would open
        // behind the app the user was in.
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }

    public func showSetupGuideIfNeeded() -> Bool {
        guard !defaults.bool(forKey: SetupGuideModel.completedKey) else { return false }
        // Someone who set Toolery up before the guide existed is not sent through it
        // (it stays in Settings → General → Setup guide).
        if !model.store.current().ai.providers.isEmpty && Permission.accessibility.isGranted {
            defaults.set(true, forKey: SetupGuideModel.completedKey)
            return false
        }
        showSetupGuide()
        return true
    }

    /// Opens the setup guide where the user left it. Like the main window, it
    /// makes the app a regular one while it is open.
    func showSetupGuide() {
        model.reload()
        let window = guideWindow ?? makeGuideWindow()
        guide?.startWatching()
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }

    private func makeGuideWindow() -> NSWindow {
        let guide = SetupGuideModel(settings: model, defaults: defaults)
        let host = NSHostingController(rootView: SetupGuideView(model: guide))
        let window = MainWindow(contentViewController: host)
        window.styleMask = [.titled, .closable, .fullSizeContentView]
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.title = model.strings.guideTitle
        window.isReleasedWhenClosed = false
        window.center()
        guide.finish = { [weak window] in window?.close() }
        guideCloseObserver = NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: window, queue: .main) { [weak self] _ in
            self?.guide?.stopWatching()
            // Back to the menu bar unless the main window is still open.
            if self?.window?.isVisible != true { NSApp.setActivationPolicy(.accessory) }
            // The main window shows what the guide set up (a provider, the hotkey).
            self?.model.reload()
            self?.onChange?()
        }
        self.guide = guide
        guideWindow = window
        return window
    }

    // MARK: HotkeyCenter

    public func setTools(_ toolIds: [String]) {
        let wanted = Set(toolIds)
        for id in listenedTools.subtracting(wanted) {
            hotkeys.stopListening(HotkeyNames.tool(id))
            hotkeys.stopListening(HotkeyNames.screenshot(id))
        }
        // The screenshot hotkey is listened to for every tool: one the main
        // window offers no recorder for has none, and nothing registers then.
        for id in toolIds where !listenedTools.contains(id) {
            hotkeys.listen(HotkeyNames.tool(id)) { [weak self] in self?.onTool?(id) }
            hotkeys.listen(HotkeyNames.screenshot(id)) { [weak self] in self?.onToolScreenshot?(id) }
        }
        listenedTools = wanted
    }

    public func label(forTool toolId: String) -> String? {
        hotkeys.label(HotkeyNames.tool(toolId))
    }

    public var panelLabel: String? { hotkeys.label(HotkeyNames.panel) }

    public var followUpUndo: KeyCombo? { hotkeys.combo(HotkeyNames.followUpUndo) }

    // MARK: Window

    /// A native macOS window with a unified Liquid Glass toolbar (centered
    /// page segmented switcher + contextual "+" action) around the SwiftUI view.
    func makeWindow() -> NSWindow {
        let host = NSHostingController(rootView: MainView(model: model, state: windowState))
        // Only the minimum size comes from SwiftUI, so the user can resize freely.
        host.sizingOptions = [.minSize]
        let window = MainWindow(contentViewController: host)
        window.styleMask = [.titled, .closable, .miniaturizable, .resizable]
        window.title = model.strings.windowTitle
        window.titleVisibility = .hidden
        window.toolbarStyle = .unified
        let toolbar = MainWindowToolbar(model: model, state: windowState)
        window.toolbar = toolbar.toolbar
        windowToolbar = toolbar
        window.isReleasedWhenClosed = false
        window.setContentSize(NSSize(width: 780, height: 560))
        window.center()
        window.setFrameAutosaveName("MainWindow")
        closeObserver = NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: window, queue: .main) { [weak self] _ in
            if self?.guideWindow?.isVisible != true { NSApp.setActivationPolicy(.accessory) }
        }
        self.window = window
        return window
    }
}

/// Shared navigation and toolbar action state between `MainWindowToolbar` and `MainView`.
final class MainWindowState: ObservableObject {
    private static let pageKey = "mainWindowPage"

    @Published var page: MainPage {
        didSet { UserDefaults.standard.set(page.rawValue, forKey: Self.pageKey) }
    }
    /// Triggered by the toolbar's "+" button on the Tools or AI Provider page.
    var onAdd: (() -> Void)?

    init() {
        let saved = UserDefaults.standard.string(forKey: Self.pageKey).flatMap(MainPage.init(rawValue:))
        page = saved ?? .tools
    }
}

/// Native AppKit `NSToolbar` for the main window: centered Liquid Glass
/// segmented control (Tools / AI Provider / Settings) and right-aligned "+"
/// button, kept live-synced with the interface language and current page.
private final class MainWindowToolbar: NSObject, NSToolbarDelegate {
    private static let switcherId = NSToolbarItem.Identifier("pageSwitcher")
    private static let addId = NSToolbarItem.Identifier("addAction")

    let toolbar = NSToolbar(identifier: "TooleryMainToolbar")
    private let model: SettingsModel
    private let state: MainWindowState
    private let segmented: NSSegmentedControl
    private var addItem: NSToolbarItem?
    private var cancellables: Set<AnyCancellable> = []

    private static let iconConfig = NSImage.SymbolConfiguration(pointSize: 12, weight: .medium)

    init(model: SettingsModel, state: MainWindowState) {
        self.model = model
        self.state = state
        let labels = MainPage.allCases.map { $0.title(model.strings) }
        segmented = NSSegmentedControl(labels: labels, trackingMode: .selectOne, target: nil, action: nil)
        segmented.segmentStyle = .automatic
        segmented.controlSize = .regular
        segmented.selectedSegment = MainPage.allCases.firstIndex(of: state.page) ?? 0
        for (index, item) in MainPage.allCases.enumerated() {
            let image = NSImage(systemSymbolName: item.symbol, accessibilityDescription: item.title(model.strings))?.withSymbolConfiguration(Self.iconConfig)
            segmented.setImage(image, forSegment: index)
            segmented.setImageScaling(.scaleProportionallyDown, forSegment: index)
        }
        super.init()

        segmented.target = self
        segmented.action = #selector(segmentChanged)

        toolbar.delegate = self
        toolbar.displayMode = .iconOnly
        toolbar.centeredItemIdentifiers = [Self.switcherId]

        state.$page.receive(on: DispatchQueue.main).sink { [weak self] page in
            self?.syncSelection(page)
        }.store(in: &cancellables)
        model.objectWillChange.receive(on: DispatchQueue.main).sink { [weak self] _ in
            DispatchQueue.main.async { self?.syncLocalization() }
        }.store(in: &cancellables)

        syncSelection(state.page)
        syncLocalization()
    }

    private func syncSelection(_ page: MainPage) {
        let index = MainPage.allCases.firstIndex(of: page) ?? 0
        if segmented.selectedSegment != index { segmented.selectedSegment = index }
        let showAdd = page != .settings
        addItem?.isEnabled = showAdd
        if #available(macOS 15.0, *) {
            addItem?.isHidden = !showAdd
        }
        syncAddTooltip()
    }

    private func syncLocalization() {
        let s = model.strings
        for (index, item) in MainPage.allCases.enumerated() {
            segmented.setLabel(item.title(s), forSegment: index)
        }
        segmented.sizeToFit()
        syncAddTooltip()
    }

    private func syncAddTooltip() {
        let s = model.strings
        let tip = state.page == .tools ? s.installTool : s.add
        addItem?.toolTip = tip
        addItem?.label = tip
    }

    @objc private func segmentChanged() {
        let index = segmented.selectedSegment
        guard MainPage.allCases.indices.contains(index) else { return }
        state.page = MainPage.allCases[index]
    }

    @objc private func addClicked() {
        state.onAdd?()
    }

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [.flexibleSpace, Self.switcherId, .flexibleSpace, Self.addId]
    }

    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [.flexibleSpace, Self.switcherId, Self.addId]
    }

    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier itemIdentifier: NSToolbarItem.Identifier, willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        switch itemIdentifier {
        case Self.switcherId:
            let item = NSToolbarItem(itemIdentifier: itemIdentifier)
            item.view = segmented
            return item
        case Self.addId:
            let item = NSToolbarItem(itemIdentifier: itemIdentifier)
            item.isBordered = true
            item.image = NSImage(systemSymbolName: "plus", accessibilityDescription: model.strings.add)
            item.target = self
            item.action = #selector(addClicked)
            addItem = item
            syncSelection(state.page)
            return item
        default:
            return nil
        }
    }
}

/// Closes on ⌘W: the app's menu has no File or Window menu to carry it.
private final class MainWindow: NSWindow {
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command, event.charactersIgnoringModifiers == "w" {
            performClose(nil)
            return true
        }
        return super.performKeyEquivalent(with: event)
    }
}
