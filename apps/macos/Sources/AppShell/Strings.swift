import Foundation
import TooleryCore

/// The shell's own interface text, in Simplified Chinese or English, chosen
/// by the interface language of the settings (`HostSettings.locale`) so the
/// shell and the views always speak the same language.
struct Strings {
    let chinese: Bool

    init(locale: String) {
        chinese = locale.lowercased().hasPrefix("zh")
    }

    private func t(_ zh: String, _ en: String) -> String { chinese ? zh : en }

    var openPanel: String { t("打开面板", "Open Panel") }
    var settings: String { t("设置…", "Settings…") }
    var quit: String { t("退出 Toolery", "Quit Toolery") }
    var edit: String { t("编辑", "Edit") }
    var undo: String { t("撤销", "Undo") }
    var redo: String { t("重做", "Redo") }
    var cut: String { t("剪切", "Cut") }
    var copy: String { t("拷贝", "Copy") }
    var paste: String { t("粘贴", "Paste") }
    var selectAll: String { t("全选", "Select All") }
    var window: String { t("窗口", "Window") }
    var minimize: String { t("最小化", "Minimize") }
    var zoom: String { t("缩放", "Zoom") }
    var fullScreen: String { t("进入全屏幕", "Enter Full Screen") }

    var noSelection: String { t("没有选中文字", "No text is selected") }
    var typePlaceholder: String { t("输入文字，或直接选工具截图…", "Type text, or pick a tool to take a screenshot…") }
    var openLinkTitle: String { t("打开这个链接？", "Open this link?") }
    var open: String { t("打开", "Open") }
    var cancel: String { t("取消", "Cancel") }
    func screenshotInput(width: Int, height: Int) -> String { t("截图 \(width)×\(height)", "Screenshot \(width)×\(height)") }
    var screenshot: String { t("截图", "Screenshot") }
    var noTools: String { t("没有启用的工具", "No tools are enabled") }
    var grant: String { t("去授权", "Grant Access") }
    var accessibilityHint: String { t("没有辅助功能权限，读不到选中的文字", "Without Accessibility access the selected text cannot be read") }
    var screenRecordingHint: String { t("没有屏幕录制权限，不能截图", "Without Screen Recording access no screenshot can be taken") }
    var pin: String { t("置顶保留：点别处时不关闭", "Keep on top: stays open when you click elsewhere") }
    var unpin: String { t("取消置顶", "Stop keeping on top") }
    var more: String { t("更多", "More") }
    var followUpPlaceholder: String { t("提问，或说明要怎么改…", "Ask, or describe a change…") }
    var followUpSend: String { t("发送", "Send") }
    var followUpStop: String { t("停止", "Stop") }
    var followUpUndo: String { t("撤销上一次修改", "Undo the last change") }
    var footerRun: String { t("运行", "Run") }
    var footerQuick: String { t("直达", "Quick pick") }
    var footerClose: String { t("关闭", "Close") }
}

/// Picks the text of a `LocalizedString` (a plain string, or an object keyed
/// by BCP 47 tag) for `locale`: the exact tag, then the same language
/// ("zh-Hans" for "zh-Hans-CN", "zh" for "zh-Hans"), then English, then the
/// first tag in alphabetical order. Nil when there is no text at all.
func localizedText(_ value: JSONValue?, locale: String) -> String? {
    switch value {
    case .string(let text):
        return text
    case .object(let table):
        let byTag = Dictionary(table.compactMap { key, value in value.stringValue.map { (key.lowercased(), $0) } }, uniquingKeysWith: { first, _ in first })
        var tag = locale.lowercased()
        while true {
            if let text = byTag[tag] { return text }
            guard let dash = tag.lastIndex(of: "-") else { break }
            tag = String(tag[..<dash])
        }
        let language = locale.lowercased().split(separator: "-").first.map(String.init) ?? ""
        if let match = byTag.keys.sorted().first(where: { $0.split(separator: "-").first.map(String.init) == language }) { return byTag[match] }
        if let english = byTag["en"] { return english }
        return byTag.keys.sorted().first.flatMap { byTag[$0] }
    default:
        return nil
    }
}
