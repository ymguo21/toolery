import Foundation

/// Titles of the Copy menu item in the languages macOS ships, lowercased.
/// Our own list.
let copyTitles: Set<String> = [
    "copy", "拷贝", "复制", "拷貝", "複製", "コピー", "복사", "kopieren", "copier", "copiar",
    "copia", "kopiëren", "kopieer", "скопировать", "копировать", "kopiera", "kopiér", "kopier",
    "kopioi", "kopiuj", "kopyala", "kopírovat", "kopírovať", "копіювати", "نسخ", "העתק",
    "คัดลอก", "sao chép", "salin", "másolás", "αντιγραφή", "copiază", "kopiraj", "salinan",
]

func normalizeTitle(_ title: String) -> String {
    var text = title.trimmingCharacters(in: .whitespacesAndNewlines)
    while text.hasSuffix("…") || text.hasSuffix("...") || text.hasSuffix(".") {
        text = String(text.dropLast(text.hasSuffix("...") ? 3 : 1))
    }
    return text.lowercased()
}

public enum MenuLookup {
    case enabled(AXHandle)
    /// The item exists but is greyed out, which means "no selection":
    /// return without touching the clipboard and without an alert sound.
    case disabled
    case notFound
}

/// Finds the Copy item in an app's menu bar.
///
/// Search starts at the fourth menu (usually Edit: Apple, App, File, Edit) and
/// alternates outwards, so the common case reads one menu. A match is the AppKit
/// identifier `copy:`, or ⌘C with no other modifier together with a known title;
/// the shortcut alone is not trusted, because apps rebind ⌘C to other things.
public struct MenuFinder {
    let backend: AccessibilityBackend

    public init(backend: AccessibilityBackend) { self.backend = backend }

    public func findCopy(inApp app: AXHandle) -> MenuLookup {
        guard case let .success(barValue) = backend.attribute(AXNames.menuBar, of: app), let bar = barValue.element else {
            return .notFound
        }
        let topItems = backend.children(of: bar)
        for index in Self.searchOrder(count: topItems.count, start: 3) {
            for menu in backend.children(of: topItems[index]) {
                for item in backend.children(of: menu) where isCopy(item) {
                    if case let .success(value) = backend.attribute(AXNames.enabled, of: item), value.bool == false {
                        return .disabled
                    }
                    return .enabled(item)
                }
            }
        }
        return .notFound
    }

    private func isCopy(_ item: AXHandle) -> Bool {
        if backend.string(AXNames.identifier, of: item) == "copy:" { return true }
        guard backend.string(AXNames.menuItemCmdChar, of: item)?.uppercased() == "C" else { return false }
        // kAXMenuItemModifierNone (0) means ⌘ alone.
        if case let .success(.number(modifiers)) = backend.attribute(AXNames.menuItemCmdModifiers, of: item), modifiers != 0 {
            return false
        }
        return copyTitles.contains(normalizeTitle(backend.string(AXNames.title, of: item) ?? ""))
    }

    /// Indices starting at `start`, then start-1, start+1, start-2, … covering all of 0..<count.
    static func searchOrder(count: Int, start: Int) -> [Int] {
        guard count > 0 else { return [] }
        let first = min(max(start, 0), count - 1)
        var order = [first]
        var step = 1
        while order.count < count {
            if first - step >= 0 { order.append(first - step) }
            if first + step < count { order.append(first + step) }
            step += 1
        }
        return order
    }
}
