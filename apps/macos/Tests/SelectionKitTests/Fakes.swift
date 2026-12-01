import Foundation
@testable import SelectionKit

/// Virtual time. `sleep` advances the clock and runs scheduled events in order,
/// so "the app writes the clipboard 20 ms after ⌘C" is deterministic.
final class FakeClock: SelectionClock {
    private(set) var time: Double = 1000
    private var events: [(at: Double, seq: Int, action: () -> Void)] = []
    private var seq = 0

    func now() -> Double { time }

    func sleep(_ seconds: Double) {
        let end = time + max(seconds, 0)
        while let next = events.filter({ $0.at <= end }).min(by: { ($0.at, $0.seq) < ($1.at, $1.seq) }) {
            events.removeAll { $0.seq == next.seq }
            time = max(time, next.at)
            next.action()
        }
        time = end
    }

    func schedule(after seconds: Double, _ action: @escaping () -> Void) {
        seq += 1
        events.append((time + seconds, seq, action))
    }
}

/// In-memory clipboard. A nil data stands for a lazy provider that fails.
final class FakePasteboard: PasteboardAccess {
    private let lock = NSLock()
    var items: [[(type: String, data: Data?)]] = []
    private(set) var count = 0
    var replaceCalls = 0
    /// Called before each data read (to simulate a change during the snapshot).
    var onRead: (() -> Void)?
    /// Virtual seconds each data read costs.
    var readCost: Double = 0
    var clock: FakeClock?

    var changeCount: Int { lock.lock(); defer { lock.unlock() }; return count }

    func itemTypes() -> [[String]] {
        lock.lock(); defer { lock.unlock() }
        return items.map { $0.map(\.type) }
    }

    func data(item: Int, type: String) -> Data? {
        onRead?()
        if readCost > 0 { clock?.sleep(readCost) }
        lock.lock(); defer { lock.unlock() }
        guard item < items.count else { return nil }
        return items[item].first { $0.type == type }?.data ?? nil
    }

    func plainString() -> String? {
        lock.lock(); defer { lock.unlock() }
        for item in items {
            if let entry = item.first(where: { $0.type == PasteboardTypes.plainText }), let data = entry.data {
                return String(decoding: data, as: UTF8.self)
            }
        }
        return nil
    }

    @discardableResult
    func replaceContents(with snapshots: [PasteboardItemSnapshot]) -> Int {
        lock.lock(); defer { lock.unlock() }
        replaceCalls += 1
        count += 1
        items = snapshots.map { $0.entries.map { (type: $0.type, data: Optional($0.data)) } }
        return count
    }

    /// What an app does on Copy: clear and write text.
    func appCopy(_ text: String) {
        lock.lock(); defer { lock.unlock() }
        count += 1
        items = [[(PasteboardTypes.plainText, Data(text.utf8))]]
    }

    /// An app clearing the clipboard without writing yet.
    func appClear() {
        lock.lock(); defer { lock.unlock() }
        count += 1
        items = []
    }

    func set(_ newItems: [[(String, Data?)]]) {
        lock.lock(); defer { lock.unlock() }
        count += 1
        items = newItems.map { $0.map { (type: $0.0, data: $0.1) } }
    }
}

final class FakeKeys: KeySynthesizer {
    var allowed = true
    private(set) var posted: [(key: SyntheticKey, pid: pid_t?)] = []
    var onPost: ((SyntheticKey) -> Void)?

    func canPost() -> Bool { allowed }

    func post(_ key: SyntheticKey, pid: pid_t?) -> Bool {
        posted.append((key, pid))
        onPost?(key)
        return true
    }
}

final class FakeApps: AppDirectory {
    var ownPID: pid_t = 1
    var bundleIDs: [pid_t: String] = [:]
    var onActivate: ((pid_t) -> Void)?
    private(set) var activations: [pid_t] = []

    func info(pid: pid_t) -> SourceApp { SourceApp(pid: pid, bundleID: bundleIDs[pid], name: "App\(pid)") }

    func activate(pid: pid_t) {
        activations.append(pid)
        onActivate?(pid)
    }
}

/// A fake accessibility element with static attributes.
class FakeNode {
    var attrs: [String: AXAttrValue] = [:]
    var errors: [String: AXFailure] = [:]
    var settable: [String: Result<Bool, AXFailure>] = [:]
    var parameterized: [String: (AXAttrValue) -> AXResult] = [:]
    weak var parentNode: FakeNode?
    var childNodes: [FakeNode] = []
    var onPress: (() -> AXFailure?)?
    var readCounts: [String: Int] = [:]

    init(role: String? = nil) {
        if let role { attrs[AXNames.role] = .string(role) }
    }

    func add(_ child: FakeNode) {
        child.parentNode = self
        childNodes.append(child)
    }

    func get(_ name: String) -> AXResult {
        readCounts[name, default: 0] += 1
        if name == AXNames.parent { return parentNode.map { .success(.element(AXHandle($0))) } ?? .failure(.noValue) }
        if name == AXNames.children, attrs[name] == nil { return .success(.elements(childNodes.map { AXHandle($0) })) }
        if let error = errors[name] { return .failure(error) }
        if let value = attrs[name] { return .success(value) }
        return .failure(.attributeUnsupported)
    }

    func set(_ name: String, _ value: AXAttrValue) -> AXFailure? {
        attrs[name] = value
        return nil
    }
}

/// A text field: value + selection, with `AXSelectedText` derived from them.
final class FakeTextField: FakeNode {
    var value: String
    var selection: UTF16Range
    /// Simulates the "fake success": setting AXSelectedText returns success and does nothing.
    var ignoresAXWrites = false
    /// Makes setting AXSelectedText return this error.
    var axWriteError: AXFailure?
    var axWrites = 0

    init(value: String, selection: UTF16Range, role: String = "AXTextField") {
        self.value = value
        self.selection = selection
        super.init(role: role)
        settable[AXNames.selectedText] = .success(true)
        settable[AXNames.selectedTextRange] = .success(true)
    }

    override func get(_ name: String) -> AXResult {
        readCounts[name, default: 0] += 1
        if let error = errors[name] { return .failure(error) }
        switch name {
        case AXNames.value: return .success(.string(value))
        case AXNames.selectedTextRange: return .success(.range(selection))
        case AXNames.selectedText: return .success(.string(sliceUTF16(value, selection)))
        default: return super.get(name)
        }
    }

    override func set(_ name: String, _ value: AXAttrValue) -> AXFailure? {
        switch name {
        case AXNames.selectedText:
            axWrites += 1
            if let axWriteError { return axWriteError }
            if ignoresAXWrites { return nil }
            guard let text = value.string else { return .illegalArgument }
            insert(text)
            return nil
        case AXNames.selectedTextRange:
            guard let range = value.range else { return .illegalArgument }
            selection = range
            return nil
        default:
            return super.set(name, value)
        }
    }

    /// Replaces the selection, leaving the caret after the inserted text (what typing or pasting does).
    func insert(_ text: String) {
        value = replacingUTF16(value, selection, with: text)
        selection = UTF16Range(location: selection.location + text.utf16.count, length: 0)
    }
}

final class FakeAX: AccessibilityBackend {
    var trusted = true
    var focusedPID: pid_t?
    var apps: [pid_t: FakeNode] = [:]
    var secureInput = false
    private(set) var sets: [(name: String, node: FakeNode)] = []

    func isProcessTrusted() -> Bool { trusted }
    func requestTrust() {}
    func focusedApplicationPID() -> pid_t? { focusedPID }

    func applicationElement(pid: pid_t) -> AXHandle {
        if let app = apps[pid] { return AXHandle(app) }
        let app = FakeNode(role: "AXApplication")
        apps[pid] = app
        return AXHandle(app)
    }

    func node(_ handle: AXHandle) -> FakeNode { handle.raw as! FakeNode }

    func attribute(_ name: String, of element: AXHandle) -> AXResult { node(element).get(name) }

    func parameterizedAttribute(_ name: String, parameter: AXAttrValue, of element: AXHandle) -> AXResult {
        guard let handler = node(element).parameterized[name] else { return .failure(.parameterizedAttributeUnsupported) }
        return handler(parameter)
    }

    func isSettable(_ name: String, of element: AXHandle) -> Result<Bool, AXFailure> {
        node(element).settable[name] ?? .success(false)
    }

    func setAttribute(_ name: String, to value: AXAttrValue, of element: AXHandle) -> AXFailure? {
        sets.append((name, node(element)))
        return node(element).set(name, value)
    }

    func press(_ element: AXHandle) -> AXFailure? { node(element).onPress?() ?? nil }
    func isSameElement(_ a: AXHandle, _ b: AXHandle) -> Bool { a.raw === b.raw }
    func setMessagingTimeout(_ seconds: Double, for element: AXHandle) {}
    func isSecureEventInputEnabled() -> Bool { secureInput }
}

/// A complete fake world: one source app (pid 42) with a focused text field.
final class World {
    let clock = FakeClock()
    let pasteboard = FakePasteboard()
    let keys = FakeKeys()
    let apps = FakeApps()
    let ax = FakeAX()
    let env: SelectionEnvironment
    let appNode: FakeNode
    var field: FakeTextField
    var copyItem: FakeNode?
    let pid: pid_t = 42

    init(value: String = "hello brave world", selection: UTF16Range = UTF16Range(location: 6, length: 5),
         tuning: SelectionTuning = SelectionTuning()) {
        pasteboard.clock = clock
        env = SelectionEnvironment(accessibility: ax, pasteboard: pasteboard, keys: keys, clock: clock, apps: apps,
                                   tuning: tuning, mutex: PasteboardMutex(), ownBundleID: "dev.test.own")
        appNode = FakeNode(role: "AXApplication")
        ax.apps[pid] = appNode
        ax.focusedPID = pid
        field = FakeTextField(value: value, selection: selection)
        let window = FakeNode(role: "AXWindow")
        appNode.add(window)
        window.add(field)
        focus(field)
    }

    func focus(_ node: FakeNode) {
        appNode.attrs[AXNames.focusedUIElement] = .element(AXHandle(node))
    }

    /// Makes AX unable to read the field, as in apps without text attributes.
    func hideFieldFromAX() {
        field.errors[AXNames.selectedText] = .attributeUnsupported
        field.errors[AXNames.value] = .attributeUnsupported
    }

    /// Copy and paste follow the focused text field, like a real app.
    func copySelection() {
        let text = sliceUTF16(field.value, field.selection)
        if text.isEmpty { pasteboard.appClear() } else { pasteboard.appCopy(text) }
    }

    func pasteClipboard() {
        field.insert(pasteboard.plainString() ?? "")
    }

    /// Adds a menu bar: Apple, App, File, Edit(Copy).
    func installMenu(copyEnabled: Bool = true, copyIdentifier: String? = "copy:", copyTitle: String = "Copy") {
        let bar = FakeNode(role: "AXMenuBar")
        for title in ["Apple", "App", "File", "Edit"] {
            let top = FakeNode(role: "AXMenuBarItem")
            top.attrs[AXNames.title] = .string(title)
            let menu = FakeNode(role: "AXMenu")
            top.add(menu)
            bar.add(top)
            if title == "Edit" {
                let copy = FakeNode(role: "AXMenuItem")
                copy.attrs[AXNames.title] = .string(copyTitle)
                copy.attrs[AXNames.menuItemCmdChar] = .string("C")
                copy.attrs[AXNames.menuItemCmdModifiers] = .number(0)
                copy.attrs[AXNames.enabled] = .bool(copyEnabled)
                if let copyIdentifier { copy.attrs[AXNames.identifier] = .string(copyIdentifier) }
                copy.onPress = { [unowned self] in self.copySelection(); return nil }
                menu.add(copy)
                copyItem = copy
            }
        }
        appNode.attrs[AXNames.menuBar] = .element(AXHandle(bar))
    }

    /// Keys behave like the app: ⌘C copies, ⌘V pastes, → collapses the selection to its end.
    func wireKeys() {
        keys.onPost = { [unowned self] key in
            switch key {
            case .command("c"): self.copySelection()
            case .command("v"): self.pasteClipboard()
            case .rightArrow: self.field.selection = UTF16Range(location: self.field.selection.end, length: 0)
            default: break
            }
        }
    }

    /// The user's clipboard: two items, three types each, in a fixed order.
    func seedUserClipboard() {
        pasteboard.set([
            [(PasteboardTypes.plainText, Data("user text".utf8)), ("public.rtf", Data([1, 2, 3])), ("public.png", Data([9, 8, 7, 6]))],
            [(PasteboardTypes.plainText, Data("second".utf8)), ("public.html", Data("<b>x</b>".utf8)), ("com.example.custom", Data([0]))],
        ])
    }

    var userClipboardSnapshot: [[String]] {
        pasteboard.items.map { $0.map { "\($0.type)=\($0.data.map { [UInt8]($0) } ?? [])" } }
    }
}
