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
            case "speak": return t("朗读文字", "read text aloud")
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
    var showKey: String { t("显示 API Key", "Show API key") }
    var hideKey: String { t("隐藏 API Key", "Hide API key") }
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
    var grantAccess: String { t("授权…", "Grant…") }
    var launchAtLogin: String { t("登录时打开", "Open at login") }
    var launchAtLoginFailed: String { t("无法更改登录时打开：", "Could not change Open at login: ") }
    var setupGuide: String { t("设置向导", "Setup guide") }
    var setupGuideHint: String { t("重新走一遍安装、授权和 AI Provider 的设置步骤。", "Go through installing, permissions and the AI provider again.") }
    var showSetupGuide: String { t("打开向导…", "Open Guide…") }

    var sectionShortcuts: String { t("快捷键", "Shortcuts") }
    var followUpUndoShortcut: String { t("撤销追问修改", "Undo follow-up change") }
    var followUpUndoShortcutHint: String { t("撤回上一次追问对结果的修改；⌘Z 只撤销打字。", "Takes back the last change a follow-up made. ⌘Z only undoes typing.") }
    var shortcutsReference: String { t("其他快捷键在所有工具里都一样：⌘C 复制结果，⌘↩ 替换原文，⌘R 重新生成，Esc 关闭。", "The other keys are the same in every tool: ⌘C copies the result, ⌘↩ replaces the original, ⌘R makes it again, Esc closes.") }

    var sectionDisplay: String { t("显示", "Display") }
    var palette: String { t("配色", "Palette") }
    func paletteName(_ palette: String) -> String {
        switch palette {
        case "paper": return t("暖纸", "Paper")
        case "slate": return t("石板", "Slate")
        default: return t("原生中性", "Native")
        }
    }
    var textSize: String { t("结果文字大小", "Result text size") }
    func textSizeName(_ size: String) -> String {
        switch size {
        case "small": return t("小", "Small")
        case "large": return t("大", "Large")
        case "larger": return t("特大", "Extra large")
        default: return t("默认", "Default")
        }
    }
    var markRevisions: String { t("标出追问带来的修改", "Mark what a follow-up changed") }
    var markRevisionsHint: String { t("追问修改结果后，用颜色标出这次改动的地方。", "After a follow-up changes the result, the changed words are highlighted.") }
    /// A choice of `CoreSettings.interfaceChoices`; the languages are named in themselves.
    func interfaceChoiceName(_ choice: String) -> String {
        switch choice {
        case "zh-Hans": return "简体中文"
        case "en": return "English"
        default: return t("跟随系统", "Follow System")
        }
    }

    // Setup guide
    func guideStep(_ step: Int, of count: Int) -> String { t("第 \(step) 步，共 \(count) 步", "Step \(step) of \(count)") }
    var guideTitle: String { t("Toolery 设置向导", "Toolery Setup") }
    var guideContinue: String { t("继续", "Continue") }
    var guideBack: String { t("返回", "Back") }
    var guideDone: String { t("开始使用", "Start Using Toolery") }
    var guideSkip: String { t("跳过", "Skip") }
    var guideWelcomeTitle: String { t("欢迎使用 Toolery", "Welcome to Toolery") }
    var guideWelcomeText: String { t("选中文字或截一块屏幕，按一个快捷键，AI 工具就在指针旁边给出结果。接下来几步把它设置好。", "Select text or a part of the screen, press a shortcut, and an AI tool answers right next to the pointer. A few steps set it up.") }
    var guideMoveTitle: String { t("移到“应用程序”文件夹", "Move to Applications") }
    var guideMoveText: String { t("Toolery 现在不在“应用程序”文件夹里。移过去之后，授权和登录时打开才能一直有效。", "Toolery is not in the Applications folder. Move it there so permissions and Open at login keep working.") }
    var guideMoveButton: String { t("移动并重新打开", "Move and Reopen") }
    var guideMoveFailed: String { t("无法自动移动，请把 Toolery 拖进“应用程序”文件夹后重新打开：", "Toolery could not be moved. Drag it into the Applications folder and open it from there: ") }
    var guideInApplications: String { t("已在“应用程序”文件夹中", "In the Applications folder") }
    var guidePermissionsTitle: String { t("授予权限", "Grant Permissions") }
    var guidePermissionsText: String { t("点“授权”会打开系统设置，并弹出一个 Toolery 图标：把它拖进列表，或者打开列表里 Toolery 的开关。", "“Grant” opens System Settings with a Toolery icon next to it: drag the icon into the list, or turn on Toolery in the list.") }
    var guideRequired: String { t("必需", "Required") }
    var guideOptional: String { t("可选", "Optional") }
    var guideRelaunch: String { t("重新打开 Toolery", "Reopen Toolery") }
    var guideRelaunchHint: String { t("授权屏幕录制后，需要重新打开 Toolery 才能生效。", "Screen Recording takes effect after Toolery is reopened.") }
    var guideAccessibilityNeeded: String { t("需要先授权辅助功能才能继续。", "Accessibility is needed to continue.") }
    var guideDragHint: String { t("把 Toolery 拖到上面的列表里", "Drag Toolery into the list above") }
    var guideProviderTitle: String { t("连接一个 AI Provider", "Connect an AI Provider") }
    var guideProviderText: String { t("填好后点“检测”，确认能连上。之后也可以在设置里给每个工具选不同的 Provider。", "Fill it in and press Check to make sure it answers. Later you can pick a different provider for each tool in Settings.") }
    var guideProviderNeeded: String { t("保存一个 Provider 后才能继续。", "Save a provider to continue.") }
    var guideShortcutTitle: String { t("设一个快捷键", "Pick a Shortcut") }
    var guideShortcutText: String { t("这个快捷键打开列出所有工具的面板。每个工具也可以有自己的快捷键，在“工具”页里设置。", "This shortcut opens the panel with all your tools. Each tool can also get its own shortcut on the Tools page.") }
    var guideKeysTitle: String { t("在结果面板里", "In the result panel") }
    var guideKeys: [(String, String)] {
        [("⌘C", t("复制结果", "Copy the result")), ("⌘↩", t("替换原文", "Replace the original")),
         ("⌘R", t("重新生成", "Make it again")), ("Esc", t("关闭", "Close"))]
    }
    var guideDoneTitle: String { t("准备好了", "You’re All Set") }
    func guideDoneText(_ hotkey: String?) -> String {
        if let hotkey { return t("在任何应用里选中文字，按 \(hotkey) 试试。", "Select some text in any app and press \(hotkey).") }
        return t("在任何应用里选中文字，从菜单栏的 Toolery 图标打开面板试试。", "Select some text in any app and open the panel from Toolery’s menu bar icon.")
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
