import AppContracts
import AppKit
import Foundation
import os
import SelectionKit
import TooleryCore

/// `SelectionService` on top of SelectionKit, against the real system.
///
/// Capture and write-back block (polling the clipboard, waiting for an app to
/// come to the front), so they run one at a time on a private serial queue;
/// every completion is called once, on the main thread.
public final class SystemSelectionService: SelectionService {
    let env: SelectionEnvironment
    private let queue = DispatchQueue(label: "dev.toolery.selection")

    public convenience init() { self.init(env: .live()) }

    init(env: SelectionEnvironment) { self.env = env }

    /// `log stream --predicate 'subsystem == "dev.toolery.app"'` shows it.
    static let log = Logger(subsystem: "dev.toolery.app", category: "selection")

    public var isTrusted: Bool { env.accessibility.isProcessTrusted() }

    public func requestTrust() { env.accessibility.requestTrust() }

    public func capture(completion: @escaping (Result<SelectionSnapshot?, ErrorInfo>) -> Void) {
        // The key codes of ⌘C/⌘V depend on the keyboard layout, read on the main thread.
        onMain { KeyboardLayoutCache.shared.refresh() }
        queue.async { [env] in
            let outcome = SelectionCapturer(env: env).capture()
            // Why nothing was read ("noSelection", "failed(ownApp)", …); never the text itself.
            if case .captured = outcome {} else { Self.log.notice("no selection read: \(String(describing: outcome), privacy: .public)") }
            let result = Self.snapshot(from: outcome)
            DispatchQueue.main.async { completion(result) }
        }
    }

    public func replace(_ selection: SelectionSnapshot, with text: String, completion: @escaping (Result<Void, ErrorInfo>) -> Void) {
        write(.replaceSelection, text, selection, completion)
    }

    public func insert(_ text: String, after selection: SelectionSnapshot, completion: @escaping (Result<Void, ErrorInfo>) -> Void) {
        write(.insertAfterSelection, text, selection, completion)
    }

    public func copy(_ text: String) {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
    }

    private func write(_ action: WriteAction, _ text: String, _ selection: SelectionSnapshot,
                       _ completion: @escaping (Result<Void, ErrorInfo>) -> Void) {
        guard let captured = selection.token as? CapturedSelection else {
            let missing = userError("unknown", "There is no selection to write back to.", "没有可以写回的选区。")
            DispatchQueue.main.async { completion(.failure(missing)) }
            return
        }
        onMain { KeyboardLayoutCache.shared.refresh() }
        queue.async { [env] in
            let result = Self.result(of: SelectionWriter(env: env).write(action, text: text, capture: captured), app: captured.app.name)
            DispatchQueue.main.async { completion(result) }
        }
    }

    /// No app, our own app, a password field or nothing selected all mean "no
    /// selection" to the shell; only a missing permission or a failed copy is an error.
    static func snapshot(from outcome: CaptureOutcome) -> Result<SelectionSnapshot?, ErrorInfo> {
        switch outcome {
        case let .captured(selection):
            let app = AppInfo(bundleId: selection.app.bundleID, name: selection.app.name)
            return .success(SelectionSnapshot(text: selection.text, app: app, token: selection))
        case .noSelection, .failed(.noFocusedApp), .failed(.ownApp), .failed(.secureField), .failed(.secureInputEnabled):
            return .success(nil)
        case .failed(.noPermission), .failed(.keystrokeUnavailable):
            return .failure(userError("permission_denied",
                                  "Toolery needs Accessibility access to read the selected text.",
                                  "Toolery 需要辅助功能权限才能读取选中的文字。"))
        case .failed(.clipboardBusy):
            return .failure(userError("unknown", "The clipboard was in use. Try again.", "剪贴板正被占用，请再试一次。"))
        case .failed(.clipboardTooLarge):
            return .failure(userError("unknown",
                                  "The clipboard holds too much data to borrow it for reading the selection.",
                                  "剪贴板里的内容太大，无法借用它来读取选中的文字。"))
        case .failed(.copyFailed):
            return .failure(userError("unknown", "Could not copy the selected text from the app.", "无法从这个应用复制选中的文字。"))
        }
    }

    static func result(of outcome: WriteOutcome, app: String?) -> Result<Void, ErrorInfo> {
        switch outcome {
        case .done:
            return .success(())
        case .failed(.noPermission), .failed(.keystrokeUnavailable):
            return .failure(userError("permission_denied",
                                  "Toolery needs Accessibility access to write into other apps.",
                                  "Toolery 需要辅助功能权限才能写回其他应用。"))
        case .failed(.appNotFrontmost):
            let name = app ?? localized("the app", "原应用")
            return .failure(userError("unknown", "Could not bring \(name) back to the front.", "无法把\(name)切回到最前面。"))
        case .failed(.secureField), .failed(.secureInputEnabled):
            return .failure(userError("unknown", "Text is not written into password fields.", "不会向密码输入框写入文字。"))
        case .failed(.clipboardBusy):
            return .failure(userError("unknown", "The clipboard was in use. Try again.", "剪贴板正被占用，请再试一次。"))
        case .failed(.clipboardTooLarge):
            return .failure(userError("unknown",
                                  "The clipboard holds too much data to borrow it for pasting.",
                                  "剪贴板里的内容太大，无法借用它来粘贴。"))
        case .failed(.keystrokeFailed):
            return .failure(userError("unknown", "Could not send the paste keystroke.", "无法发送粘贴按键。"))
        }
    }
}
