import type { ErrorCode } from "@toolery/protocol";
import type { ChangeKind, Decision } from "@toolery/steps-diff";

export interface Strings {
  progress: string; // {total} {done}
  pendingHint: string;
  freshChange: string;
  working: string;
  noChanges: string;
  cancelled: string;
  changeOf: string; // {n} {total}
  accept: string;
  reject: string;
  explain: string;
  acceptAll: string;
  explainAll: string;
  rejectAll: string;
  undo: string;
  previous: string;
  next: string;
  replace: string;
  copy: string;
  copiedShort: string;
  edit: string;
  recheck: string;
  editHint: string;
  acceptedCount: string; // {n}
  rejectedCount: string; // {n}
  pendingCount: string; // {n}
  close: string;
  retry: string;
  cancel: string;
  deleted: string;
  inserted: string;
  nothing: string;
  space: string;
  spaces: string; // {n}
  tab: string;
  lineBreak: string;
  explaining: string;
  explainFailed: string;
  largeChange: string; // {pct}
  coarse: string;
  replaced: string;
  copied: string;
  actionFailed: string; // {reason}
  truncated: string;
  details: string;
  autoRejected: string;
  decision: Record<Decision, string>;
  kind: Record<ChangeKind, string>;
  necessity: Record<"required" | "recommended" | "optional", string>;
  errors: Record<ErrorCode, string>;
}

const en: Strings = {
  progress: "{total} changes · {done} decided",
  pendingHint: "Undecided changes are accepted when you replace or copy.",
  freshChange: "New with the last follow-up",
  working: "Checking the text…",
  noChanges: "No changes needed. Nothing to correct was found.",
  cancelled: "Stopped.",
  changeOf: "Change {n} of {total}",
  accept: "Accept",
  reject: "Reject",
  explain: "Explain",
  acceptAll: "Accept all",
  explainAll: "Explain all",
  rejectAll: "Reject all",
  undo: "Undo",
  previous: "Previous",
  next: "Next",
  replace: "Replace original",
  copy: "Copy",
  copiedShort: "Copied",
  edit: "Edit",
  recheck: "Recheck ↩",
  editHint: "Press Enter to recheck · ⇧↩ new line · Esc cancel",
  acceptedCount: "{n} accepted",
  rejectedCount: "{n} rejected",
  pendingCount: "{n} pending",
  close: "Close",
  retry: "Try again",
  cancel: "Cancel",
  deleted: "deleted",
  inserted: "inserted",
  nothing: "(nothing)",
  space: "(space)",
  spaces: "({n} spaces)",
  tab: "(tab)",
  lineBreak: "(line break)",
  explaining: "Explaining…",
  explainFailed: "Could not get an explanation.",
  largeChange:
    "About {pct}% of the text changed. The model may have answered or rewritten the text instead of correcting it.",
  coarse: "The texts differ too much for a word-by-word comparison, so they are shown as one change.",
  replaced: "Replaced.",
  copied: "Copied.",
  actionFailed: "Could not complete: {reason}",
  truncated: "The model's answer was cut off before it finished, so it cannot be reviewed. Try again or select less text.",
  details: "Details",
  autoRejected: "Rejected automatically because this change removes a line break. You can still accept it.",
  decision: { pending: "Undecided", accepted: "Accepted", rejected: "Rejected" },
  kind: { text: "Wording", punctuation: "Punctuation", case: "Capitalization", whitespace: "Spacing" },
  necessity: { required: "Needed", recommended: "Recommended", optional: "Optional" },
  errors: {
    auth: "The API key was rejected. Check it in Settings.",
    quota: "The account has run out of quota or credit.",
    rate_limit: "Too many requests right now. Wait a moment and try again.",
    model_not_found: "The configured model was not found. Check the model name in Settings.",
    bad_request: "The AI service did not accept the request.",
    content_filter: "The AI service's content filter blocked the answer.",
    server: "The AI service had an error. Try again later.",
    network: "Could not reach the AI service. Check the connection.",
    timeout: "The AI service took too long to answer.",
    cancelled: "Stopped.",
    not_configured: "No AI provider is set up. Add one in Settings.",
    permission_denied: "This action is not allowed.",
    invalid_manifest: "The tool definition is invalid.",
    step_not_found: "A step of this tool is missing.",
    step_failed: "A step of this tool failed.",
    unresolved_reference: "The tool refers to a value that does not exist.",
    unsupported_input: "This input cannot be used here.",
    unknown: "Something went wrong.",
  },
};

const zh: Strings = {
  progress: "共 {total} 处修改 · 已处理 {done} 处",
  pendingHint: "未决定的修改在替换或复制时按接受处理",
  freshChange: "上一次追问带来的新修改",
  working: "正在校对…",
  noChanges: "没有发现需要修改的地方。",
  cancelled: "已停止。",
  changeOf: "第 {n} 处，共 {total} 处",
  accept: "接受",
  reject: "拒绝",
  explain: "解释",
  acceptAll: "接受全部",
  explainAll: "解释全部",
  rejectAll: "全部拒绝",
  undo: "撤销",
  previous: "上一处",
  next: "下一处",
  replace: "替换原文",
  copy: "复制",
  copiedShort: "已复制",
  edit: "编辑",
  recheck: "重新纠正 ↩",
  editHint: "回车重新纠正 · ⇧↩ 换行 · Esc 取消",
  acceptedCount: "{n} 接受",
  rejectedCount: "{n} 拒绝",
  pendingCount: "{n} 待定",
  close: "关闭",
  retry: "重试",
  cancel: "取消",
  deleted: "删除",
  inserted: "插入",
  nothing: "（无）",
  space: "（空格）",
  spaces: "（{n} 个空格）",
  tab: "（制表符）",
  lineBreak: "（换行）",
  explaining: "正在解释…",
  explainFailed: "未能获取解释。",
  largeChange: "约 {pct}% 的内容被改动，模型可能在回答或改写原文，而不只是纠错。",
  coarse: "两段文字差别太大，无法逐词对比，只能作为一处整体修改显示。",
  replaced: "已替换。",
  copied: "已复制。",
  actionFailed: "未能完成：{reason}",
  truncated: "模型的输出在完成前被截断，无法审阅。请重试，或少选一些文字。",
  details: "详情",
  autoRejected: "这处修改删除了换行，已自动拒绝；仍可改为接受。",
  decision: { pending: "未决定", accepted: "已接受", rejected: "已拒绝" },
  kind: { text: "文字", punctuation: "标点", case: "大小写", whitespace: "空白" },
  necessity: { required: "必要", recommended: "建议", optional: "可选" },
  errors: {
    auth: "API key 无效，请在设置中检查。",
    quota: "账户额度或余额已用完。",
    rate_limit: "请求过于频繁，请稍后重试。",
    model_not_found: "找不到所配置的模型，请在设置中检查模型名称。",
    bad_request: "AI 服务没有接受这次请求。",
    content_filter: "AI 服务的内容过滤拦截了回答。",
    server: "AI 服务出错，请稍后重试。",
    network: "无法连接 AI 服务，请检查网络。",
    timeout: "AI 服务响应超时。",
    cancelled: "已停止。",
    not_configured: "还没有设置 AI Provider，请在设置中添加。",
    permission_denied: "不允许执行这个操作。",
    invalid_manifest: "工具定义有误。",
    step_not_found: "工具缺少某个步骤。",
    step_failed: "工具的某个步骤失败了。",
    unresolved_reference: "工具引用了不存在的值。",
    unsupported_input: "这里不能使用这种输入。",
    unknown: "出了点问题。",
  },
};

const TABLE: Record<string, Strings> = { en, "zh-Hans": zh };

/** Interface strings for a BCP 47 tag: any Chinese tag gets Simplified Chinese, everything else English. */
export function stringsFor(locale: string | undefined): Strings {
  const tag = (locale ?? "en").toLowerCase();
  return tag.startsWith("zh") ? (TABLE["zh-Hans"] as Strings) : (TABLE.en as Strings);
}

/** Replaces `{name}` placeholders. */
export function format(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}
