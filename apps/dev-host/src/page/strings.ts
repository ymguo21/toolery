/** Page strings by language. The page follows the interface language in settings. */

const en = {
  title: "toolery development host",
  fakeToggle: "Fake AI",
  theme: "Theme",
  light: "Light",
  dark: "Dark",
  locale: "Language",
  reload: "Reload tools",
  settings: "Settings",
  appTitle: "Simulated app",
  appHint: "Select some text, then press a tool button — as you would select text and press the hot key in a real app. Results written back replace the selection here.",
  resetDoc: "Restore sample text",
  imageTitle: "Screenshot",
  dropHint: "Drop, paste (Ctrl/⌘+V) or choose an image to use as a screenshot.",
  clear: "Remove",
  ocrTitle: "Simulated OCR (OcrResult JSON)",
  ocrHint: "The development host has no OCR. For text-only tools with a screenshot, paste an OcrResult here; it becomes the text input with its line geometry, to debug paragraph merging.",
  ocrSample: "Insert an example",
  clipboard: "Clipboard (simulated)",
  panelTitle: "Panel",
  closePanel: "Close",
  noPanel: "No panel is open. Run a tool.",
  tabPipeline: "Pipeline",
  tabAi: "AI requests",
  tabLogs: "Log",
  primary: "First language",
  secondary: "Second language",
  providers: "AI providers (JSON array: { id, name?, kind, baseUrl, model, headers?, temperature?, maxTokens? })",
  toolProviders: "Provider per tool (JSON object: tool id → provider id; a tool not listed uses the first provider)",
  insertExample: "Insert an example configuration",
  toolParams: "Tool parameters (JSON object: tool id → { name: value })",
  credentials: "Credentials",
  credentialsHint: "Keys are sent to the Node process only and stored in the data directory (credentials.json). They are never sent back to this page.",
  cancel: "Cancel",
  save: "Save",
  open: "Open",
  openUrlQuestion: "The tool wants to open this address:",
  saveKey: "Save key",
  removeKey: "Remove",
  keyFromEnv: "set by environment variable",
  keyFromFile: "stored",
  keyMissing: "no key",
  aiFake: "Fake AI",
  aiFakeNoKeys: "Fake AI (no credentials)",
  aiReal: "Real AI via the gateway",
  needSelection: "Select some text in the simulated app first.",
  needImage: "This tool takes an image. Add a screenshot first.",
  needOcr: "This tool takes text only and the development host has no OCR. Select text, or paste an OcrResult JSON under “Simulated OCR”.",
  badOcr: "The OCR JSON is not valid: ",
  noRun: "No run yet.",
  input: "Input",
  props: "View props",
  followUp: "Follow-up",
  followUpSend: "Send",
  followUpStop: "Stop",
  followUpUndo: "Undo",
  followUpUndoable: "undoable:",
  followUpPlaceholder: "Ask, or describe a change…",
  followUpUnavailable: "not available yet",
  followUpAvailable: "available",
  followUpTurns: "turns",
  followUpPending: "pending",
  followUpFailed: "failed",
  followUpStopped: "stopped",
  output: "Output",
  step: "Step",
  status: "Status",
  noRequests: "No AI request yet.",
  system: "System",
  messages: "Messages",
  result: "Result",
  http: "HTTP request (no credentials)",
  problems: "Problems loading tools:",
  selectionChanged: "The selected text changed since the run started; nothing was replaced.",
  noSelection: "The run was not started from a selection.",
  urlNotAllowed: "Only http, https and mailto addresses can be opened.",
  input_text: "text",
  input_image: "image",
  nativeToolbarToggle: "Simulate native toolbar",
  nativeToolbarHint: "Act as a host with a native toolbar: the view is told nativeToolbar is true and its commands and parameter controls are drawn here, outside the view.",
  toolbarNone: "The view has not declared any commands.",
  toolbarEmpty: "The view declared no commands and no parameter controls.",
  toolbarDisabled: "disabled",
  toolbarUnknownIcon: "unknown to this host, label only",
} as const;

export type StringKey = keyof typeof en;

const zh: { [key in StringKey]: string } = {
  title: "toolery 开发宿主",
  fakeToggle: "假的 AI",
  theme: "主题",
  light: "浅色",
  dark: "深色",
  locale: "界面语言",
  reload: "重新加载工具",
  settings: "设置",
  appTitle: "模拟的原应用",
  appHint: "选中一段文字，再点工具按钮，相当于在真实系统里选中文字后按热键。写回的结果会替换这里原来选中的文字。",
  resetDoc: "恢复示例文字",
  imageTitle: "截图",
  dropHint: "拖入、粘贴（Ctrl/⌘+V）或选择一张图片，作为截图输入。",
  clear: "移除",
  ocrTitle: "模拟 OCR（OcrResult JSON）",
  ocrHint: "开发宿主没有 OCR。只接受文字的工具遇到截图时，在这里粘贴一份 OcrResult，它会连同行的位置一起作为文字输入，用来调试段落合并。",
  ocrSample: "插入示例",
  clipboard: "剪贴板（模拟）",
  panelTitle: "面板",
  closePanel: "关闭",
  noPanel: "还没有打开面板。运行一个工具试试。",
  tabPipeline: "管线状态",
  tabAi: "AI 请求",
  tabLogs: "日志",
  primary: "第一语言",
  secondary: "第二语言",
  providers: "AI Provider（JSON 数组：{ id, name?, kind, baseUrl, model, headers?, temperature?, maxTokens? }）",
  toolProviders: "每个工具用的 Provider（JSON 对象：工具 id → provider id；没列出的工具用第一个）",
  insertExample: "插入示例配置",
  toolParams: "工具参数（JSON 对象：工具 id → { 参数名: 值 }）",
  credentials: "凭证",
  credentialsHint: "凭证只提交给 Node 一侧，保存在本地数据目录的 credentials.json 里，不会再发回这个页面。",
  cancel: "取消",
  save: "保存",
  open: "打开",
  openUrlQuestion: "工具请求打开这个地址：",
  saveKey: "保存凭证",
  removeKey: "删除",
  keyFromEnv: "来自环境变量",
  keyFromFile: "已保存",
  keyMissing: "未配置",
  aiFake: "假的 AI",
  aiFakeNoKeys: "假的 AI（未配置凭证）",
  aiReal: "真实 AI（经过网关）",
  needSelection: "请先在模拟的原应用里选中一段文字。",
  needImage: "这个工具接受图片，请先添加一张截图。",
  needOcr: "这个工具只接受文字，开发宿主没有 OCR。请选中文字，或在“模拟 OCR”里粘贴一份 OcrResult JSON。",
  badOcr: "OCR JSON 无效：",
  noRun: "还没有运行。",
  input: "输入",
  props: "视图属性",
  followUp: "后续追问",
  followUpSend: "发送",
  followUpStop: "停止",
  followUpUndo: "撤销",
  followUpUndoable: "可撤销：",
  followUpPlaceholder: "提问，或说明要怎么改…",
  followUpUnavailable: "暂不可用",
  followUpAvailable: "可用",
  followUpTurns: "轮",
  followUpPending: "进行中",
  followUpFailed: "失败",
  followUpStopped: "已停止",
  output: "输出",
  step: "步骤",
  status: "状态",
  noRequests: "还没有 AI 请求。",
  system: "系统提示",
  messages: "消息",
  result: "结果",
  http: "HTTP 请求（不含凭证）",
  problems: "加载工具时出现问题：",
  selectionChanged: "运行开始后选中的文字已被改动，没有替换。",
  noSelection: "这次运行不是从选中的文字开始的。",
  urlNotAllowed: "只能打开 http、https 和 mailto 地址。",
  input_text: "文字",
  input_image: "图片",
  nativeToolbarToggle: "模拟原生工具栏",
  nativeToolbarHint: "扮演一个有原生工具栏的宿主：告诉视图 nativeToolbar 为真，并在视图外面画出它声明的命令和参数控件。",
  toolbarNone: "视图还没有声明命令。",
  toolbarEmpty: "视图声明了空的命令列表，也没有参数控件。",
  toolbarDisabled: "不可用",
  toolbarUnknownIcon: "本宿主不认识这个图标，只显示文字",
};

let current: { [key in StringKey]: string } = en;

export function setLocale(locale: string): void {
  current = locale.toLowerCase().startsWith("zh") ? zh : en;
  document.documentElement.lang = locale;
}

export function tr(key: StringKey): string {
  return current[key];
}

/** Fills every element with a data-t attribute, and the tooltip of every element with a data-t-title attribute. */
export function translatePage(root: ParentNode = document): void {
  for (const element of root.querySelectorAll<HTMLElement>("[data-t]")) {
    const key = element.dataset.t as StringKey;
    if (key in en) element.textContent = tr(key);
  }
  for (const element of root.querySelectorAll<HTMLElement>("[data-t-title]")) {
    const key = element.dataset.tTitle as StringKey;
    if (key in en) element.title = tr(key);
  }
}

/** Localized text: a string, or a map from language tag to string with "en" as fallback. */
export function localized(value: unknown, locale: string): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const map = value as { [tag: string]: string };
    const primary = locale.split("-")[0]!;
    const key = Object.keys(map).find((k) => k === locale) ?? Object.keys(map).find((k) => k.split("-")[0] === primary);
    return map[key ?? "en"] ?? Object.values(map)[0] ?? "";
  }
  return "";
}
