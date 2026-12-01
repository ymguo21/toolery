import AppContracts
import Foundation

/// How the saved tool list and the tools that exist now become the list the
/// shell shows. Kept apart from storage so the rule can be tested on its own.
enum ToolOrder {
    /// Saved entries first, in their saved order, for tools that still
    /// exist; then every tool the user has never arranged, enabled, in the
    /// order given. Saved entries of tools that are gone are ignored.
    static func merge(saved: [ToolEntry], toolIds: [String]) -> [ToolEntry] {
        let present = Set(toolIds)
        var seen = Set<String>()
        var result: [ToolEntry] = []
        for entry in saved where present.contains(entry.toolId) && seen.insert(entry.toolId).inserted {
            result.append(entry)
        }
        for id in toolIds where seen.insert(id).inserted {
            result.append(ToolEntry(toolId: id))
        }
        return result
    }
}

/// The user's tool list in `UserDefaults`, as an array of
/// `{ "id": String, "enabled": Bool }` under one key, so it stays readable
/// with `defaults read`.
final class ToolListStore {
    static let key = "tools"

    let defaults: UserDefaults

    init(defaults: UserDefaults) { self.defaults = defaults }

    func saved() -> [ToolEntry] {
        guard let items = defaults.array(forKey: Self.key) as? [[String: Any]] else { return [] }
        return items.compactMap { item in
            guard let id = item["id"] as? String else { return nil }
            return ToolEntry(toolId: id, enabled: item["enabled"] as? Bool ?? true)
        }
    }

    func save(_ entries: [ToolEntry]) {
        defaults.set(entries.map { ["id": $0.toolId, "enabled": $0.enabled] as [String: Any] }, forKey: Self.key)
    }
}
