import type { ErrorCode, LocalizedString } from "@toolery/protocol";

const en = {
  running: "Working…",
  thinking: "Thinking…",
  reasoning: "Reasoning",
  copy: "Copy",
  copied: "Copied",
  copyCode: "Copy",
  copyFailed: "Could not copy",
  copyAs: "Copy as",
  speak: "Read aloud",
  stopSpeaking: "Stop reading",
  stopSpeakingShort: "Stop",
  retry: "Retry",
  regenerate: "Regenerate",
  replace: "Replace",
  cancel: "Cancel",
  cancelled: "Stopped.",
  close: "Close",
  toolbar: "Commands",
  followUps: "Follow-up conversation",
  answering: "Answering…",
  revising: "Revising…",
  resultUpdated: "Result updated",
  undone: "Undone",
  removedPrefix: "Removed: ",
  "error.auth": "The API key was rejected. Check it in Settings.",
  "error.quota": "The account has run out of quota or credit.",
  "error.rate_limit": "Too many requests. Wait a moment and try again.",
  "error.model_not_found": "The configured model does not exist. Check the model name in Settings.",
  "error.bad_request": "The AI service did not accept the request.",
  "error.content_filter": "The AI service refused to answer this content.",
  "error.server": "The AI service had an internal error. Try again later.",
  "error.network": "Could not reach the AI service. Check the network connection.",
  "error.timeout": "The AI service took too long to answer.",
  "error.cancelled": "Stopped.",
  "error.not_configured": "No AI provider is set up yet. Open Settings to add one.",
  "error.permission_denied": "This action is not allowed for this tool.",
  "error.invalid_manifest": "The tool is broken: its manifest is invalid.",
  "error.step_not_found": "The tool refers to a step that does not exist.",
  "error.step_failed": "A step of the tool failed.",
  "error.unresolved_reference": "The tool refers to a value that is not available.",
  "error.unsupported_input": "This tool cannot handle this kind of input.",
  "error.unknown": "Something went wrong.",
};

export type MessageKey = keyof typeof en;

const zh: { [key in MessageKey]: string } = {
  running: "处理中…",
  thinking: "思考中…",
  reasoning: "推理过程",
  copy: "复制",
  copied: "已复制",
  copyCode: "复制",
  copyFailed: "复制失败",
  copyAs: "复制为",
  speak: "朗读",
  stopSpeaking: "停止朗读",
  stopSpeakingShort: "停止",
  retry: "重试",
  regenerate: "重新生成",
  replace: "替换",
  cancel: "取消",
  cancelled: "已停止。",
  close: "关闭",
  toolbar: "命令",
  followUps: "追问",
  answering: "正在回答…",
  revising: "正在修改…",
  resultUpdated: "结果已更新",
  undone: "已撤销",
  removedPrefix: "删除了：",
  "error.auth": "API 密钥被拒绝，请在设置里检查。",
  "error.quota": "账户的额度或余额已用完。",
  "error.rate_limit": "请求太频繁，请稍后再试。",
  "error.model_not_found": "设置的模型不存在，请在设置里检查模型名称。",
  "error.bad_request": "AI 服务没有接受这个请求。",
  "error.content_filter": "AI 服务拒绝回答这段内容。",
  "error.server": "AI 服务内部出错，请稍后再试。",
  "error.network": "连不上 AI 服务，请检查网络。",
  "error.timeout": "AI 服务响应超时。",
  "error.cancelled": "已停止。",
  "error.not_configured": "还没有设置 AI Provider，请到设置里添加。",
  "error.permission_denied": "这个工具不允许执行该操作。",
  "error.invalid_manifest": "工具已损坏：清单无效。",
  "error.step_not_found": "工具引用了不存在的步骤。",
  "error.step_failed": "工具中的某个步骤失败了。",
  "error.unresolved_reference": "工具引用了一个拿不到的值。",
  "error.unsupported_input": "这个工具处理不了这种输入。",
  "error.unknown": "出了点问题。",
};

/**
 * The string table for a BCP 47 tag: `zh` for any `zh*` tag, `en` for
 * everything else. The rule of `t`, for a view that keeps a table of its own
 * strings: `pickStrings(snapshot.locale, { en, zh }).swap`.
 */
export function pickStrings<T>(locale: string, tables: { en: T; zh: T }): T {
  return locale.toLowerCase().split(/[-_]/)[0] === "zh" ? tables.zh : tables.en;
}

/**
 * Interface text for `key` in `locale`. `{name}` placeholders are replaced
 * from `vars`. Unknown locales fall back to English.
 */
export function t(locale: string, key: MessageKey, vars: { [name: string]: string } = {}): string {
  const text = pickStrings(locale, { en, zh })[key] ?? en[key];
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => vars[name] ?? whole);
}

/** User-facing explanation of an error code. */
export function errorText(locale: string, code: ErrorCode | string): string {
  const key = `error.${code}` as MessageKey;
  return key in en ? t(locale, key) : t(locale, "error.unknown");
}

/**
 * Picks a string from a LocalizedString: exact tag, then language, then `en`,
 * then the first entry.
 */
export function localize(value: LocalizedString | undefined, locale: string): string {
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  const lower = locale.toLowerCase();
  const language = lower.split(/[-_]/)[0] ?? "";
  for (const [tag, text] of Object.entries(value)) if (tag.toLowerCase() === lower) return text;
  for (const [tag, text] of Object.entries(value)) if (tag.toLowerCase().split(/[-_]/)[0] === language) return text;
  return value.en ?? Object.values(value)[0] ?? "";
}

/** Display name of a language tag in `locale`, falling back to the tag itself. */
export function languageName(tag: string, locale: string): string {
  try {
    const names = typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames([locale], { type: "language" }) : null;
    return names?.of(tag) ?? tag;
  } catch {
    return tag;
  }
}
