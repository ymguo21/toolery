import Foundation
import TooleryCore

/// The main window's text in the interface language
/// (`CoreSettings.interfaceLanguage`): Simplified Chinese or English.
struct Strings {
    let chinese: Bool

    init(language: String) {
        chinese = language.lowercased().hasPrefix("zh")
    }

    /// The tag for localized manifest text.
    var language: String { chinese ? "zh-Hans" : "en" }

    private func t(_ zh: String, _ en: String) -> String { chinese ? zh : en }

    // Window and sidebar
    var windowTitle: String { "Toolery" }
    var pageTools: String { t("工具", "Tools") }
    var pageAI: String { "AI Provider" }
    var pageSettings: String { t("设置", "Settings") }

    // Tools page
    var noTools: String { t("没有安装任何工具。", "No tools are installed.") }
    var chooseTool: String { t("选择一个工具", "Choose a tool") }
    var toolsHint: String { t("拖动可以排序，面板里按这个顺序列出。", "Drag to reorder; the panel lists tools in this order.") }
    var enabled: String { t("启用", "Enabled") }
    var shortcut: String { t("快捷键", "Shortcut") }
    var screenshotShortcut: String { t("截图快捷键", "Screenshot shortcut") }
    var screenshotShortcutHint: String { t("先框选屏幕区域，识别文字后交给这个工具。", "Select an area of the screen first; its recognized text goes to this tool.") }
    var ai: String { "AI Provider" }
    var model: String { t("模型", "Model") }
    var noAIYet: String { t("还没有设置 AI Provider，工具需要一个才能使用。", "No AI provider is set up yet; tools need one to work.") }
    var goToAI: String { t("设置 AI Provider…", "Set Up an AI Provider…") }
    var parameters: String { t("参数", "Options") }
    var capText: String { t("文本", "Text") }
    var capImage: String { t("图片", "Image") }
    var capReplace: String { t("回写原文", "Replace text") }
    var capOCR: String { t("截图 OCR", "Screenshot OCR") }

    // Installing and removing tools
    var installTool: String { t("安装工具…", "Install Tool…") }
    var installToolPrompt: String { t("选择一个含有 tool.json 的文件夹", "Choose a folder that contains tool.json") }
    var install: String { t("安装", "Install") }
    func installTitle(_ name: String) -> String { t("安装“\(name)”？", "Install “\(name)”?") }
    var installFailed: String { t("无法安装这个工具", "The tool cannot be installed") }
    var removeToolMessage: String { t("它的文件夹会被删除。", "Its folder is deleted.") }
    var removeBundledToolMessage: String { t("它会从工具列表中移除，之后可以随时恢复。", "It is removed from the tool list. You can restore bundled tools at any time.") }
    var removeFailed: String { t("无法删除这个工具", "The tool cannot be removed") }
    var restoreBundledTools: String { t("恢复内置工具", "Restore Bundled") }
    var restoreFailed: String { t("无法恢复内置工具", "Bundled tools cannot be restored") }
    var showInFinder: String { t("在访达中显示", "Show in Finder") }
    var installedTool: String { t("你安装的工具", "Installed by you") }
    var bundledTool: String { t("随 Toolery 提供", "Comes with Toolery") }

    /// What the confirmation before installing says about a tool: version,
    /// description, what it works on and what it may do, in plain words.
    func installDetails(version: String, description: String, inputs: [String], actions: [String]) -> String {
        var lines = [t("版本 \(version)", "Version \(version)")]
        if !description.isEmpty { lines.append(description) }
        let kinds = inputs.map { kind -> String in
            switch kind {
            case "text": return t("选中或输入的文字", "selected or typed text")
            case "image": return t("截图", "screenshots")
            default: return kind
            }
        }
        lines.append(t("处理：", "Works on: ") + kinds.joined(separator: t("、", ", ")))
        let phrases = actions.map { action -> String in
            switch action {
            case "copy": return t("复制结果", "copy the result")
            case "replace-selection": return t("替换选中的文字", "replace the selected text")
            case "insert-after-selection": return t("在选中的文字后面插入", "insert text after the selection")
            case "open-url": return t("打开网页链接（先问你）", "open web links (asking you first)")
            case "close": return t("关闭面板", "close the panel")
            default: return action
            }
        }
        lines.append(t("可以：", "May: ") + (phrases.isEmpty ? t("只显示结果", "only show its result") : phrases.joined(separator: t("、", ", "))))
        lines.append(t("它会把输入发给你为它选的 AI Provider。", "It sends its input to the AI provider you choose for it."))
        return lines.joined(separator: "\n")
    }

    // AI page
    var noAIs: String { t("还没有 AI Provider。点 + 添加一个。", "No AI provider yet. Click + to add one.") }
    var noAIsTitle: String { t("还没有 AI Provider", "No AI Providers Yet") }
    var noAIsSubtitle: String { t("添加一个 OpenAI、Anthropic 或 Gemini 接口，工具就能立即工作。", "Add an OpenAI, Anthropic, or Gemini endpoint to power your tools.") }
    var addFirstAI: String { t("添加 AI Provider", "Add AI Provider") }
    var newAI: String { t("新的 AI Provider", "New AI Provider") }
    var add: String { t("添加", "Add") }
    var remove: String { t("删除", "Remove") }
    func removeTitle(_ name: String) -> String { t("删除“\(name)”？", "Remove “\(name)”?") }
    var removeMessage: String { t("它的 API Key 也会一起删掉。用它的工具会改用列表里的第一个。", "Its API key is removed too. Tools that use it switch to the first one in the list.") }
    var cancel: String { t("取消", "Cancel") }
    var ok: String { t("好", "OK") }
    var name: String { t("名称", "Name") }
    var namePlaceholder: String { t("例如：OpenAI", "e.g. OpenAI") }
    var kind: String { t("类型", "Type") }
    var baseUrl: String { t("接口地址", "Base URL") }
    var apiKey: String { t("API Key", "API key") }
    var keyKeep: String { t("已保存，留空则不变", "Saved; leave empty to keep it") }
    var keyEnter: String { t("粘贴 key", "Paste the key") }
    var save: String { t("保存", "Save") }
    var check: String { t("检测", "Check") }
    var checking: String { t("检测中…", "Checking…") }
    func available(seconds: Double) -> String {
        let time = String(format: "%.1f", seconds)
        return t("可用 · \(time) 秒", "Available · \(time) s")
    }

    func kindName(_ kind: ProviderKind) -> String {
        switch kind {
        case .openAICompatible: return "OpenAI"
        case .anthropic: return "Anthropic"
        case .gemini: return "Gemini"
        }
    }

    /// One sentence for an error code of a failed check; the raw message follows it.
    func checkError(_ code: String) -> String {
        switch code {
        case "auth": return t("API Key 无效或没有权限。", "The API key is invalid or not allowed.")
        case "quota": return t("账户额度用完了。", "The account is out of quota.")
        case "rate_limit": return t("请求太频繁，稍后再试。", "Too many requests; try again later.")
        case "model_not_found": return t("找不到这个模型。", "The model was not found.")
        case "bad_request": return t("接口不接受这个请求，检查类型和模型名。", "The service refused the request; check the type and the model name.")
        case "server": return t("服务端出错了。", "The service had an error.")
        case "network": return t("连不上接口地址。", "Could not reach the base URL.")
        case "timeout": return t("请求超时。", "The request timed out.")
        case "not_configured": return t("配置不完整，比如还没有 API Key。", "The setup is incomplete, e.g. no API key.")
        case "permission_denied": return t("接口地址不能用。", "The base URL cannot be used.")
        case "cancelled": return t("检测被取消了。", "The check was cancelled.")
        default: return t("检测失败。", "The check failed.")
        }
    }

    // Settings page
    var sectionGeneral: String { t("通用", "General") }
    var sectionPermissions: String { t("系统权限", "Permissions") }
    var panelHotkey: String { t("快捷面板", "Quick panel") }
    var panelHotkeyHint: String { t("打开列出所有已启用工具的快捷面板。", "Opens the quick panel with all enabled tools.") }
    var interfaceLanguage: String { t("界面语言", "Language") }
    var permAccessibility: String { t("辅助功能", "Accessibility") }
    var permAccessibilityHint: String { t("用于读取其他应用中的选中文字与回写原文。", "Needed to read selected text from other apps and write replacements back.") }
    var permScreen: String { t("屏幕录制", "Screen Recording") }
    var permScreenHint: String { t("用于区域截图识别公式或文字 OCR。", "Needed for region screenshots of formulas and OCR.") }
    var permGranted: String { t("已授权", "Granted") }
    var openSystemSettings: String { t("打开设置…", "Open Settings…") }
    /// A choice of `CoreSettings.interfaceChoices`; the languages are named in themselves.
    func interfaceChoiceName(_ choice: String) -> String {
        switch choice {
        case "zh-Hans": return "简体中文"
        case "en": return "English"
        default: return t("跟随系统", "Follow System")
        }
    }

    // Saving
    var saveFailed: String { t("保存失败：", "Could not save: ") }
    var fileProblem: String { t("设置文件无法读取，保存会覆盖它。", "The settings file could not be read; saving replaces it. ") }

    func problem(_ problem: FormProblem) -> String {
        switch problem {
        case .nameEmpty: return t("请填写名称。", "Enter a name.")
        case .baseUrlEmpty: return t("请填写接口地址。", "Enter the base URL.")
        case .modelEmpty: return t("请填写模型。", "Enter the model.")
        }
    }
}
