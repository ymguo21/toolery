/**
 * The development host page: a simulated app (text and screenshot), the
 * panel that shows a tool's view, settings, and the debug panel.
 *
 * Messages: view ⇄ page by postMessage in the view-bridge format; page →
 * Node by POST; Node → page by server-sent events.
 */

import type { FollowUpState, ParamSpec, ViewToolbar } from "@toolery/protocol";
import { FRAME_CHANNEL } from "@toolery/view-bridge";
import { followUpBar } from "./follow-up-model.ts";
import { speakForPanel, stopSpeaking } from "./speech.ts";
import { localized, setLocale, tr, translatePage } from "./strings.ts";
import { renderNativeToolbar, toolbarShortcut } from "./toolbar.ts";

// ───────────── types (JSON from the server) ─────────────

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

interface ErrorInfo {
  code: string;
  message: string;
  step?: string;
}

interface ToolInfo {
  id: string;
  name: Json;
  description: Json;
  source: "bundled" | "user";
  input: ("text" | "image")[];
  params: { [name: string]: ParamSpec };
  view: string;
  /** The manifest's `followUp`, placeholder not yet localized. */
  followUp: { step: string; mode: string; placeholder?: Json } | null;
  viewUrl: string | null;
  viewProblem: string | null;
}

interface Problem {
  file: string;
  message: string;
}

interface Settings {
  ai: { providers: { id: string; name?: string; kind: string; baseUrl: string; model: string }[] };
  languages: { primary: string; secondary: string };
  locale: string;
  theme: "light" | "dark";
  toolParams: JsonObject;
  toolProviders: { [toolId: string]: string };
  fakeAi: boolean;
  nativeToolbar: boolean;
}

interface HostState {
  settings: Settings;
  credentials: { [id: string]: "env" | "file" | null };
  fakeReason: "switch" | "no-credentials" | null;
  logs: LogEntry[];
  ai: AiRecord[];
}

interface LogEntry {
  seq: number;
  time: number;
  level: "debug" | "info" | "warn" | "error";
  message: string;
  data?: Json;
}

interface AiRecord {
  id: number;
  toolId: string;
  time: number;
  fake: boolean;
  status: string;
  request: { system?: string; messages: { role: string; content: Json }[]; temperature?: number; maxTokens?: number; responseFormat?: string };
  text?: string;
  reasoning?: string;
  finishReason?: string;
  usage?: Json;
  provider?: string;
  model?: string;
  error?: ErrorInfo;
  http?: { url: string; method: string; headers: JsonObject; body?: string };
}

interface PipelineState {
  runId: string;
  toolId: string;
  status: string;
  input: Json;
  params: Json;
  steps: { [id: string]: { status: string; output?: Json; error?: ErrorInfo } };
  error?: ErrorInfo;
}

interface Selection {
  start: number;
  end: number;
  text: string;
}

interface OpenPanel {
  id: string;
  toolId: string;
  selection: Selection | null;
  /** Messages to Node are sent one after the other, in order. */
  queue: Promise<unknown>;
  /** What the view last declared for the toolbar. */
  toolbar: ViewToolbar | null;
  /** From the last snapshot: the declared parameters and the run's current values. */
  params: { specs: { [name: string]: ParamSpec }; values: JsonObject } | null;
  /** The last follow-up state, from `followUpChanged` (via the server) or a snapshot; null before the first. */
  followUp: FollowUpState | null;
}

// ───────────── helpers ─────────────

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`#${id} is missing`);
  return element as T;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: { class?: string; text?: string } = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props.class) element.className = props.class;
  if (props.text !== undefined) element.textContent = props.text;
  for (const child of children) element.append(child);
  return element;
}

function jsonBlock(value: unknown, limit = 20_000): HTMLPreElement {
  let text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  if (text === undefined) text = "undefined";
  if (text.length > limit) text = `${text.slice(0, limit)}\n… (${text.length - limit} more characters)`;
  return el("pre", { class: "json", text });
}

function details(summary: string, body: Node, open = false): HTMLDetailsElement {
  const element = el("details", {}, [el("summary", { text: summary }), body]);
  element.open = open;
  return element;
}

class ApiError extends Error {
  constructor(readonly info: ErrorInfo) {
    super(info.message);
  }
}

async function api<T>(path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    ...init,
  });
  const json = (await response.json().catch(() => ({}))) as { error?: ErrorInfo };
  if (!response.ok) throw new ApiError(json.error ?? { code: "unknown", message: `HTTP ${response.status}` });
  return json as T;
}

function show(element: HTMLElement, text: string | null): void {
  element.hidden = !text;
  element.textContent = text ?? "";
}

// ───────────── state ─────────────

let state: HostState | null = null;
let tools: ToolInfo[] = [];
let panel: OpenPanel | null = null;
let image: { id: string; url: string; width: number; height: number; mime: string } | null = null;
let pipeline: { state: PipelineState; props: Json; followUp: FollowUpState | null } | null = null;
const logs: LogEntry[] = [];
const records = new Map<number, AiRecord>();
let activeTab = "pipeline";

const SAMPLE = [
  "The development host lets you try tools on any computer. Select a sentence and press a tool button.",
  "",
  "开发宿主让你在任何系统上试用工具。选中一段文字，然后点一个工具按钮。",
  "",
  "The quick brown fox jumps over the lazy dog while the",
  "farmer watches from the porch, wondering whether the",
  "fence will hold until the very end of the season.",
  "",
  "I dont think teh results is correct, and their is alot more to check before we recieve the final report.",
  "",
  "serendipity",
].join("\n");

const OCR_SAMPLE = {
  text: "Paragraph merging joins lines that the\nlayout broke, and keeps real breaks.",
  lines: [
    { text: "Paragraph merging joins lines that the", box: { x: 0.05, y: 0.1, width: 0.88, height: 0.08 }, confidence: 0.98 },
    { text: "layout broke, and keeps real breaks.", box: { x: 0.05, y: 0.2, width: 0.8, height: 0.08 }, confidence: 0.97 },
  ],
  languages: ["en-US"],
};

// ───────────── rendering ─────────────

function applySettings(): void {
  if (!state) return;
  const s = state.settings;
  document.documentElement.dataset.theme = s.theme;
  setLocale(s.locale);
  translatePage();
  ($("theme") as HTMLSelectElement).value = s.theme;
  const locale = $("locale") as HTMLSelectElement;
  if (![...locale.options].some((o) => o.value === s.locale)) locale.append(new Option(s.locale, s.locale));
  locale.value = s.locale;
  ($("fake-toggle") as HTMLInputElement).checked = s.fakeAi;
  ($("native-toolbar-toggle") as HTMLInputElement).checked = s.nativeToolbar;
  const badge = $("ai-mode");
  badge.textContent = state.fakeReason === null ? tr("aiReal") : state.fakeReason === "switch" ? tr("aiFake") : tr("aiFakeNoKeys");
  badge.className = `badge ${state.fakeReason === null ? "real" : "fake"}`;
  renderTools();
  renderPipeline();
  renderAi();
  renderLogs();
  renderToolbar();
  renderFollowUp();
}

/** The follow-up input under the frame: the host's, as in the app (views draw none). */
function renderFollowUp(): void {
  const target = panel;
  const tool = target ? tools.find((m) => m.id === target.toolId) : undefined;
  const locale = state?.settings.locale ?? "en";
  const declared = tool?.followUp ?? null;
  const bar = followUpBar(Boolean(target && declared), target?.followUp ?? null, declared?.placeholder !== undefined ? localized(declared.placeholder, locale) : null, {
    placeholder: tr("followUpPlaceholder"),
    turns: (count) => `${count} ${tr("followUpTurns")}`,
    undoable: (count) => `${tr("followUpUndoable")} ${count}`,
    failed: (code) => `${tr("followUpFailed")}: ${code}`,
    stopped: tr("followUpStopped"),
  });
  $("follow-up").hidden = !bar.visible;
  const input = $("follow-up-input") as HTMLInputElement;
  input.disabled = !bar.enabled;
  input.placeholder = bar.placeholder;
  ($("follow-up-send") as HTMLButtonElement).disabled = !bar.enabled;
  $("follow-up-stop").hidden = !bar.running;
  ($("follow-up-undo") as HTMLButtonElement).disabled = !bar.undo;
  $("follow-up-note").textContent = bar.note;
}

async function undoFollowUp(): Promise<void> {
  if (!panel) return;
  try {
    await api(`/api/panels/${panel.id}/undo`, {});
  } catch (error) {
    show($("run-error"), error instanceof ApiError ? `${error.info.code}: ${error.info.message}` : String(error));
  }
}

async function sendFollowUp(): Promise<void> {
  const target = panel;
  const input = $("follow-up-input") as HTMLInputElement;
  const instruction = input.value.trim();
  if (!target || instruction === "") return;
  try {
    await api(`/api/panels/${target.id}/follow-up`, { instruction });
    input.value = "";
  } catch (error) {
    show($("run-error"), error instanceof ApiError ? `${error.info.code}: ${error.info.message}` : String(error));
  }
}

/** What the simulated toolbar was last drawn from, so unchanged input does not redraw it. */
let drawnToolbar = "";

/** The simulated native toolbar, shown above the frame while the switch is on. */
function renderToolbar(): void {
  const bar = $("native-toolbar");
  bar.hidden = !(state?.settings.nativeToolbar && panel);
  if (bar.hidden || !panel) {
    drawnToolbar = "";
    return;
  }
  const target = panel;
  const tool = tools.find((m) => m.id === target.toolId);
  const locale = state?.settings.locale ?? "en";
  const specs = target.params?.specs ?? tool?.params ?? {};
  const values = target.params?.values ?? {};
  // Snapshots arrive many times a second while a step streams. Redrawing on
  // each would close an open drop-down and move focus out of the toolbar.
  const key = JSON.stringify([target.id, target.toolbar, specs, values, locale]);
  if (key === drawnToolbar) return;
  drawnToolbar = key;
  renderNativeToolbar(bar, {
    toolbar: target.toolbar,
    specs,
    values,
    localize: (text) => localized(text, locale),
    onCommand: (id) => void sendCommand(target.id, id),
    onParam: (name, value) => void rerunWith(target.id, { [name]: value }),
  });
}

async function sendCommand(panelId: string, id: string): Promise<void> {
  try {
    await api(`/api/panels/${panelId}/command`, { id });
  } catch (error) {
    show($("run-error"), error instanceof ApiError ? `${error.info.code}: ${error.info.message}` : String(error));
  }
}

async function rerunWith(panelId: string, params: JsonObject): Promise<void> {
  try {
    await api(`/api/panels/${panelId}/rerun`, { params });
  } catch (error) {
    show($("run-error"), error instanceof ApiError ? `${error.info.code}: ${error.info.message}` : String(error));
  }
}

function renderTools(): void {
  const box = $("tools");
  box.replaceChildren();
  const locale = state?.settings.locale ?? "en";
  for (const tool of tools) {
    const button = el("button", { class: "primary", text: localized(tool.name, locale) }, [
      el("small", { text: tool.input.map((k) => tr(k === "text" ? "input_text" : "input_image")).join("/") }),
    ]);
    button.title = `${tool.id} · ${tool.source}\n${localized(tool.description, locale)}`;
    button.addEventListener("mousedown", (event) => event.preventDefault()); // keep the selection visible
    button.addEventListener("click", () => void runTool(tool));
    box.append(button);
  }
}

function renderProblems(problems: Problem[]): void {
  const box = $("problems");
  if (problems.length === 0) return show(box, null);
  show(box, `${tr("problems")}\n${problems.map((p) => `• ${p.file}: ${p.message}`).join("\n")}`);
}

function renderPipeline(): void {
  const tab = $("tab-pipeline");
  if (!pipeline) {
    tab.replaceChildren(el("p", { class: "hint", text: tr("noRun") }));
    return;
  }
  const { state: run, props } = pipeline;
  const head = el("p", {}, [
    el("strong", { text: `${run.toolId} · ${run.runId} · ` }),
    el("span", { class: `status-${run.status}`, text: run.status }),
  ]);
  const children: Node[] = [head];
  if (run.error) children.push(el("div", { class: "error", text: `${run.error.code}${run.error.step ? ` @ ${run.error.step}` : ""}: ${run.error.message}` }));
  const table = el("table", { class: "steps" }, [el("tr", {}, [el("th", { text: tr("step") }), el("th", { text: tr("status") }), el("th", { text: tr("output") })])]);
  for (const [id, step] of Object.entries(run.steps)) {
    const cell = el("td");
    if (step.error) cell.append(el("div", { class: "error", text: `${step.error.code}: ${step.error.message}` }));
    if (step.output !== undefined) cell.append(details(Object.keys(step.output as object).join(", "), jsonBlock(step.output)));
    table.append(el("tr", {}, [el("td", { text: id }), el("td", { class: `status-${step.status}`, text: step.status }), cell]));
  }
  children.push(table);
  const followUp = pipeline.followUp;
  if (followUp) {
    const p = followUp.pending;
    const pending = p ? ` · ${tr("followUpPending")}: “${p.instruction}” ${p.kind ?? "?"} ${p.status}${p.error ? ` (${p.error.code})` : ""}` : "";
    const summary = `${tr("followUp")} · ${followUp.available ? tr("followUpAvailable") : tr("followUpUnavailable")} · ${followUp.turns.length} ${tr("followUpTurns")} · ${tr("followUpUndoable")} ${followUp.undoable}${pending}`;
    children.push(details(summary, jsonBlock(followUp), followUp.turns.length > 0 || followUp.pending !== null));
  }
  children.push(details(tr("props"), jsonBlock(props)), details(tr("input"), jsonBlock(run.input)), details("params", jsonBlock(run.params)));
  tab.replaceChildren(...children);
}

function contentText(content: Json): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return JSON.stringify(content);
  return content
    .map((part) => {
      const p = part as { type?: string; text?: string; image?: { id: string; width: number; height: number; mime: string } };
      return p.type === "image" && p.image ? `[image ${p.image.id} ${p.image.width}×${p.image.height} ${p.image.mime}]` : (p.text ?? "");
    })
    .join("\n");
}

function renderAi(): void {
  const tab = $("tab-ai");
  const list = [...records.values()].sort((a, b) => b.id - a.id);
  if (list.length === 0) {
    tab.replaceChildren(el("p", { class: "hint", text: tr("noRequests") }));
    return;
  }
  tab.replaceChildren(
    ...list.map((record, index) => {
      const r = record.request;
      const head = el("div", { class: "record-head" }, [
        el("strong", { text: `#${record.id} ${record.toolId}` }),
        el("span", { text: record.model ? `${record.provider} · ${record.model}` : "" }),
        el("span", { class: `status-${record.status}`, text: record.status }),
        el("span", { text: record.fake ? "fake" : "gateway" }),
        el("span", { text: new Date(record.time).toLocaleTimeString() }),
      ]);
      const params = { temperature: r.temperature ?? null, maxTokens: r.maxTokens ?? null, responseFormat: r.responseFormat ?? null };
      const body: Node[] = [head, el("div", { class: "hint", text: JSON.stringify(params) })];
      if (r.system !== undefined) body.push(details(tr("system"), jsonBlock(r.system), index === 0));
      body.push(details(tr("messages"), jsonBlock(r.messages.map((m) => `[${m.role}]\n${contentText(m.content)}`).join("\n\n")), index === 0));
      if (record.error) body.push(el("div", { class: "error", text: `${record.error.code}: ${record.error.message}` }));
      if (record.text !== undefined) {
        body.push(details(`${tr("result")} (${record.finishReason ?? ""})`, jsonBlock({ text: record.text, reasoning: record.reasoning ?? null, usage: record.usage ?? null })));
      }
      if (record.http) body.push(details(tr("http"), jsonBlock(record.http)));
      return el("div", { class: "record" }, body);
    }),
  );
}

const LEVELS = ["debug", "info", "warn", "error"];

function renderLogs(): void {
  const min = LEVELS.indexOf(($("log-level") as HTMLSelectElement).value);
  const list = $("log-list");
  const shown = logs.filter((entry) => LEVELS.indexOf(entry.level) >= min).slice(-300).reverse();
  list.replaceChildren(
    ...shown.map((entry) => {
      const line = el("div", { class: `log log-${entry.level}`, text: `${new Date(entry.time).toLocaleTimeString()} ${entry.level.toUpperCase()} ${entry.message}` });
      if (entry.data !== undefined) line.append(details("data", jsonBlock(entry.data, 4000)));
      return line;
    }),
  );
}

function selectTab(name: string): void {
  activeTab = name;
  for (const button of document.querySelectorAll<HTMLButtonElement>(".tabs button")) button.setAttribute("aria-selected", String(button.dataset.tab === name));
  for (const tab of ["pipeline", "ai", "logs"]) $(`tab-${tab}`).hidden = tab !== name;
}

// ───────────── loading ─────────────

async function loadState(): Promise<void> {
  state = await api<HostState>("/api/state");
  logs.splice(0, logs.length, ...state.logs);
  records.clear();
  for (const record of state.ai) records.set(record.id, record);
  applySettings();
}

async function loadTools(): Promise<void> {
  const result = await api<{ tools: ToolInfo[]; problems: Problem[] }>("/api/tools");
  tools = result.tools;
  renderTools();
  renderFollowUp();
  renderProblems(result.problems);
}

// ───────────── running a tool ─────────────

function currentSelection(): Selection | null {
  const doc = $("doc") as HTMLTextAreaElement;
  const { selectionStart: start, selectionEnd: end } = doc;
  const text = doc.value.slice(start, end);
  return text.trim() === "" ? null : { start, end, text };
}

function buildInput(tool: ToolInfo): { input: JsonObject; selection: Selection | null } {
  const selection = currentSelection();
  if (tool.input.includes("image") && image && !(tool.input.includes("text") && selection)) {
    return { input: { kind: "image", imageId: image.id }, selection: null };
  }
  if (tool.input.includes("text")) {
    if (selection) return { input: { kind: "text", text: selection.text }, selection };
    const ocrText = ($("ocr") as HTMLTextAreaElement).value.trim();
    if (ocrText !== "") {
      let ocr: Json;
      try {
        ocr = JSON.parse(ocrText) as Json;
      } catch (error) {
        throw new Error(tr("badOcr") + (error instanceof Error ? error.message : String(error)));
      }
      return { input: { kind: "text", ocr, ...(image ? { imageId: image.id } : {}) }, selection: null };
    }
    throw new Error(image ? tr("needOcr") : tr("needSelection"));
  }
  throw new Error(tr("needImage"));
}

async function runTool(tool: ToolInfo): Promise<void> {
  show($("run-error"), null);
  show($("view-problem"), null);
  let built: { input: JsonObject; selection: Selection | null };
  try {
    built = buildInput(tool);
  } catch (error) {
    return show($("run-error"), error instanceof Error ? error.message : String(error));
  }
  try {
    const result = await api<{ panelId: string; viewUrl: string | null; viewProblem: string | null }>("/api/run", { toolId: tool.id, input: built.input });
    stopSpeaking();
    panel = { id: result.panelId, toolId: tool.id, selection: built.selection, queue: Promise.resolve(), toolbar: null, params: null, followUp: null };
    pipeline = null;
    renderPipeline();
    renderToolbar();
    renderFollowUp();
    $("panel-name").textContent = `${localized(tool.name, state?.settings.locale ?? "en")} · ${tool.view}`;
    $("panel").hidden = false;
    $("panel-empty").hidden = true;
    const frame = $("frame") as HTMLIFrameElement;
    frame.style.height = "240px";
    if (result.viewUrl) frame.src = `${result.viewUrl}?panel=${encodeURIComponent(result.panelId)}`;
    else frame.removeAttribute("src");
    show($("view-problem"), result.viewProblem);
  } catch (error) {
    show($("run-error"), error instanceof ApiError ? `${error.info.code}: ${error.info.message}` : String(error));
  }
}

function closePanelUi(): void {
  panel = null;
  stopSpeaking();
  $("panel").hidden = true;
  $("panel-empty").hidden = false;
  ($("frame") as HTMLIFrameElement).removeAttribute("src");
  renderToolbar();
  renderFollowUp();
}

function toNode(message: JsonObject): void {
  const target = panel;
  if (!target) return;
  target.queue = target.queue
    .then(() => api(`/api/panels/${target.id}/message`, { message }))
    .catch((error: unknown) => console.warn("view message not delivered", error));
}

// ───────────── actions the view asked for ─────────────

const urlDialog = (): HTMLDialogElement => $("url-dialog") as HTMLDialogElement;

function confirmUrl(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    $("url-text").textContent = url;
    const dialog = urlDialog();
    const done = (answer: boolean): void => {
      $("url-open").onclick = null;
      $("url-cancel").onclick = null;
      dialog.onclose = null;
      if (dialog.open) dialog.close();
      resolve(answer);
    };
    $("url-open").onclick = () => done(true);
    $("url-cancel").onclick = () => done(false);
    dialog.onclose = () => done(false);
    dialog.showModal();
  });
}

/** `panelId`: the panel whose view asked, which may have closed since. */
async function perform(action: string, payload: JsonObject, panelId: string | null): Promise<Json> {
  const doc = $("doc") as HTMLTextAreaElement;
  const text = typeof payload.text === "string" ? payload.text : "";
  switch (action) {
    case "copy": {
      $("clipboard").textContent = text;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // The real clipboard needs focus and a user gesture; the simulated one is enough here.
      }
      return null;
    }
    case "replace-selection":
    case "insert-after-selection": {
      const selection = panel?.selection;
      if (!selection) throw { code: "unsupported_input", message: tr("noSelection") };
      if (doc.value.slice(selection.start, selection.end) !== selection.text) throw { code: "unsupported_input", message: tr("selectionChanged") };
      const [start, end] = action === "replace-selection" ? [selection.start, selection.end] : [selection.end, selection.end];
      doc.setRangeText(text, start, end, "select");
      doc.focus();
      if (panel && action === "replace-selection") panel.selection = { start, end: start + text.length, text };
      return null;
    }
    case "open-url": {
      const url = typeof payload.url === "string" ? payload.url : "";
      if (!/^(https?:|mailto:)/i.test(url)) throw { code: "permission_denied", message: tr("urlNotAllowed") };
      if (!(await confirmUrl(url))) throw { code: "cancelled", message: "The user declined to open the address" };
      window.open(url, "_blank", "noopener,noreferrer");
      return { opened: true };
    }
    case "speak":
      speakForPanel(panelId, panel?.id ?? null, text, typeof payload.language === "string" ? payload.language : undefined);
      return null;
    default:
      throw { code: "bad_request", message: `Unknown action ${action}` };
  }
}

async function answerAction(id: string, panelId: string | null, action: string, payload: JsonObject): Promise<void> {
  try {
    const value = await perform(action, payload, panelId);
    await api(`/api/actions/${id}`, { ok: true, value });
  } catch (error) {
    const info = error && typeof error === "object" && "code" in error ? (error as ErrorInfo) : { code: "unknown", message: String(error) };
    await api(`/api/actions/${id}`, { ok: false, error: { code: info.code, message: info.message } }).catch(() => {});
  }
}

// ───────────── events from Node ─────────────

type PageEvent =
  | { type: "hello" }
  | { type: "view"; panelId: string; message: JsonObject }
  | { type: "pipeline"; panelId: string; state: PipelineState; props: Json; followUp: FollowUpState | null }
  | { type: "follow-up"; panelId: string; followUp: FollowUpState }
  | { type: "panel-closed"; panelId: string }
  | { type: "toolbar"; panelId: string; toolbar: ViewToolbar }
  | { type: "action"; id: string; panelId: string | null; action: string; payload: JsonObject }
  | { type: "settings" }
  | { type: "log"; entry: LogEntry }
  | { type: "ai"; record: AiRecord }
  | { type: "host-error"; error: ErrorInfo; toolId: string };

function onEvent(event: PageEvent): void {
  switch (event.type) {
    case "hello":
      void loadState().then(loadTools);
      break;
    case "view": {
      if (!panel || event.panelId !== panel.id) return;
      ($("frame") as HTMLIFrameElement).contentWindow?.postMessage({ channel: FRAME_CHANNEL, message: event.message }, "*");
      const message = event.message as {
        type?: string;
        snapshot?: { tool: { params: { [name: string]: ParamSpec } }; state: { params: JsonObject }; followUp?: FollowUpState };
      };
      if (message.type === "snapshot" && message.snapshot) {
        panel.params = { specs: message.snapshot.tool.params, values: message.snapshot.state.params };
        renderToolbar();
        if (message.snapshot.followUp) {
          panel.followUp = message.snapshot.followUp;
          renderFollowUp();
        }
      }
      break;
    }
    case "follow-up":
      if (!panel || event.panelId !== panel.id) return;
      panel.followUp = event.followUp;
      renderFollowUp();
      break;
    case "toolbar":
      if (!panel || event.panelId !== panel.id) return;
      panel.toolbar = event.toolbar;
      renderToolbar();
      break;
    case "pipeline":
      if (panel && event.panelId !== panel.id) return;
      pipeline = { state: event.state, props: event.props, followUp: event.followUp };
      if (activeTab === "pipeline") renderPipeline();
      break;
    case "panel-closed":
      if (panel && event.panelId === panel.id) closePanelUi();
      break;
    case "action":
      void answerAction(event.id, event.panelId, event.action, event.payload);
      break;
    case "settings":
      void loadState();
      break;
    case "log":
      logs.push(event.entry);
      if (logs.length > 1000) logs.splice(0, logs.length - 1000);
      if (activeTab === "logs") renderLogs();
      break;
    case "ai":
      records.set(event.record.id, event.record);
      if (activeTab === "ai") renderAi();
      break;
    case "host-error":
      show($("run-error"), `${event.toolId}: ${event.error.code}: ${event.error.message}`);
      break;
  }
}

// ───────────── images ─────────────

async function addImage(file: Blob): Promise<void> {
  show($("run-error"), null);
  const url = URL.createObjectURL(file);
  const size = await new Promise<{ width: number; height: number }>((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve({ width: 0, height: 0 });
    image.src = url;
  });
  try {
    const ref = await api<{ id: string; mime: string; width: number; height: number }>(`/api/images?width=${size.width}&height=${size.height}`, undefined, {
      method: "POST",
      headers: { "content-type": file.type || "application/octet-stream" },
      body: file,
    });
    if (image) URL.revokeObjectURL(image.url);
    image = { ...ref, url };
    ($("thumb") as HTMLImageElement).src = url;
    $("image-meta").textContent = `${ref.width}×${ref.height} ${ref.mime}`;
    $("image-info").hidden = false;
  } catch (error) {
    URL.revokeObjectURL(url);
    show($("run-error"), error instanceof ApiError ? error.info.message : String(error));
  }
}

function clearImage(): void {
  if (image) URL.revokeObjectURL(image.url);
  image = null;
  $("image-info").hidden = true;
}

// ───────────── settings dialog ─────────────

function openSettings(): void {
  if (!state) return;
  const s = state.settings;
  ($("lang-primary") as HTMLInputElement).value = s.languages.primary;
  ($("lang-secondary") as HTMLInputElement).value = s.languages.secondary;
  ($("providers") as HTMLTextAreaElement).value = JSON.stringify(s.ai.providers, null, 2);
  ($("tool-providers") as HTMLTextAreaElement).value = JSON.stringify(s.toolProviders, null, 2);
  ($("tool-params") as HTMLTextAreaElement).value = JSON.stringify(s.toolParams, null, 2);
  show($("settings-error"), null);
  renderCredentials();
  ($("settings-dialog") as HTMLDialogElement).showModal();
}

function renderCredentials(): void {
  const list = $("credential-list");
  list.replaceChildren();
  if (!state) return;
  for (const [id, source] of Object.entries(state.credentials)) {
    const input = el("input");
    input.type = "password";
    input.autocomplete = "off";
    const save = el("button", { text: tr("saveKey") });
    save.type = "button";
    const remove = el("button", { text: tr("removeKey") });
    remove.type = "button";
    const status = source === "env" ? tr("keyFromEnv") : source === "file" ? tr("keyFromFile") : tr("keyMissing");
    const submit = async (key: string | null): Promise<void> => {
      try {
        const result = await api<{ credentials: HostState["credentials"]; fakeReason: HostState["fakeReason"] }>("/api/credentials", { providerId: id, key });
        if (state) {
          state.credentials = result.credentials;
          state.fakeReason = result.fakeReason;
        }
        input.value = "";
        renderCredentials();
      } catch (error) {
        show($("settings-error"), error instanceof Error ? error.message : String(error));
      }
    };
    save.addEventListener("click", () => void submit(input.value));
    remove.addEventListener("click", () => void submit(null));
    list.append(el("div", { class: "credential" }, [el("code", { text: id }), el("span", { class: "hint", text: status }), input, save, remove]));
  }
}

async function saveSettings(): Promise<void> {
  const parse = (id: string, label: string): Json => {
    try {
      return JSON.parse(($(id) as HTMLTextAreaElement).value || "null") as Json;
    } catch (error) {
      throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  try {
    const providers = parse("providers", tr("providers"));
    const toolProviders = parse("tool-providers", tr("toolProviders"));
    const toolParams = parse("tool-params", tr("toolParams"));
    await api("/api/settings", {
      ai: { providers },
      toolProviders,
      toolParams,
      languages: { primary: ($("lang-primary") as HTMLInputElement).value.trim(), secondary: ($("lang-secondary") as HTMLInputElement).value.trim() },
    });
    ($("settings-dialog") as HTMLDialogElement).close();
    await loadState();
  } catch (error) {
    show($("settings-error"), error instanceof Error ? error.message : String(error));
  }
}

function insertExample(): void {
  ($("providers") as HTMLTextAreaElement).value = JSON.stringify(
    [
      { id: "openai", name: "OpenAI", kind: "openai-compatible", baseUrl: "https://api.openai.com/v1", model: "<model name>" },
      { id: "anthropic", name: "Anthropic", kind: "anthropic", baseUrl: "https://api.anthropic.com", model: "<model name>" },
    ],
    null,
    2,
  );
  ($("tool-providers") as HTMLTextAreaElement).value = JSON.stringify({ "formula-latex": "anthropic" }, null, 2);
}

// ───────────── wiring ─────────────

function init(): void {
  setLocale("en");
  translatePage();
  const doc = $("doc") as HTMLTextAreaElement;
  doc.value = SAMPLE;
  $("reset-doc").addEventListener("click", () => (doc.value = SAMPLE));
  $("reload-tools").addEventListener("click", () => void loadTools());
  $("open-settings").addEventListener("click", openSettings);
  $("settings-cancel").addEventListener("click", () => ($("settings-dialog") as HTMLDialogElement).close());
  $("settings-save").addEventListener("click", () => void saveSettings());
  $("insert-example").addEventListener("click", insertExample);
  $("ocr-sample").addEventListener("click", () => (($("ocr") as HTMLTextAreaElement).value = JSON.stringify(OCR_SAMPLE, null, 2)));
  $("theme").addEventListener("change", (e) => void api("/api/settings", { theme: (e.target as HTMLSelectElement).value }));
  $("locale").addEventListener("change", (e) => void api("/api/settings", { locale: (e.target as HTMLSelectElement).value }));
  $("fake-toggle").addEventListener("change", (e) => void api("/api/settings", { fakeAi: (e.target as HTMLInputElement).checked }));
  $("native-toolbar-toggle").addEventListener("change", (e) => void api("/api/settings", { nativeToolbar: (e.target as HTMLInputElement).checked }));
  // Shortcuts pressed while focus is in the simulated toolbar (key presses inside the frame go to the view).
  $("native-toolbar").addEventListener("keydown", (event) => {
    const id = panel ? toolbarShortcut(panel.toolbar, event) : undefined;
    if (!id || !panel) return;
    event.preventDefault();
    void sendCommand(panel.id, id);
  });
  $("log-level").addEventListener("change", renderLogs);
  $("close-panel").addEventListener("click", () => {
    if (panel) void api(`/api/panels/${panel.id}/close`, {});
    closePanelUi();
  });
  $("clear-image").addEventListener("click", clearImage);
  // Enter in the field submits the form.
  $("follow-up").addEventListener("submit", (event) => {
    event.preventDefault();
    void sendFollowUp();
  });
  $("follow-up-undo").addEventListener("click", () => void undoFollowUp());
  $("follow-up-stop").addEventListener("click", () => {
    if (panel) void api(`/api/panels/${panel.id}/cancel`, {}).catch(() => {});
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>(".tabs button")) {
    button.addEventListener("click", () => {
      selectTab(button.dataset.tab ?? "pipeline");
      renderPipeline();
      renderAi();
      renderLogs();
    });
  }
  selectTab("pipeline");

  const drop = $("drop");
  const file = $("file") as HTMLInputElement;
  file.addEventListener("change", () => {
    if (file.files?.[0]) void addImage(file.files[0]);
    file.value = "";
  });
  drop.addEventListener("dragover", (e) => {
    e.preventDefault();
    drop.classList.add("over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    const item = e.dataTransfer?.files[0];
    if (item) void addImage(item);
  });
  document.addEventListener("paste", (e) => {
    const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
    const blob = item?.getAsFile();
    if (blob) {
      e.preventDefault();
      void addImage(blob);
    }
  });

  // Messages from the view inside the frame.
  window.addEventListener("message", (event) => {
    const frame = $("frame") as HTMLIFrameElement;
    if (event.source !== frame.contentWindow) return;
    const data = event.data as { channel?: string; message?: JsonObject } | null;
    if (!data || data.channel !== FRAME_CHANNEL || !data.message) return;
    if (data.message.type === "resize" && typeof data.message.height === "number") {
      frame.style.height = `${Math.max(80, Math.min(2000, data.message.height))}px`;
    }
    toNode(data.message);
  });

  const events = new EventSource("/api/events");
  events.onmessage = (message) => {
    try {
      onEvent(JSON.parse(message.data as string) as PageEvent);
    } catch (error) {
      console.error(error);
    }
  };
}

init();
