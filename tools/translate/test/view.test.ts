// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { harness, key, snapshot, tick } from "@toolery/view-kit/testing";
import { startTranslateView } from "../view/app.ts";

/** A command button of the default toolbar. */
const cmd = (id: string): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>(`button[data-command="${id}"]`);
const cmdLabel = (id: string): string | null | undefined => cmd(id)?.querySelector(".tb-cmd-label")?.textContent;

let stop: (() => void) | null = null;
let root: HTMLElement;

function mount(start: (root: HTMLElement, view: ReturnType<typeof harness>["view"]) => () => void) {
  root = document.createElement("div");
  document.body.appendChild(root);
  const h = harness();
  stop = start(root, h.view);
  return h;
}

afterEach(() => {
  stop?.();
  stop = null;
  root?.remove();
  vi.useRealTimers();
});

const TARGET = {
  type: "enum" as const,
  default: "auto",
  options: [{ value: "auto" }, { value: "en", label: { en: "English", "zh-Hans": "英语" } }, { value: "ja" }],
};

describe("the translate view", () => {
  const props = { source: "你好", translation: "Hello", reasoning: null, sourceLanguage: "zh", targetLanguage: "en", kind: "word" };

  it("shows source and translation, languages, and reruns on Enter in source input", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props }));
    const input = root.querySelector<HTMLTextAreaElement>(".tb-source-input")!;
    expect(input.value).toBe("你好");
    expect(root.querySelector(".tb-content")?.textContent?.trim()).toBe("Hello");
    expect(root.querySelector(".tb-source-pane .tb-lang")?.textContent).toBeTruthy();
    input.value = "早上好";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(h.sent.at(-1)).toEqual({ type: "rerun", text: "早上好" });
    // Shift+Enter does not retranslate.
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }));
    expect(h.sent.filter((m) => m.type === "rerun")).toHaveLength(1);
    // ⌘R also retranslates (the key that makes the result again in every tool).
    key("r", { mod: true });
    expect(h.sent.filter((m) => m.type === "rerun")).toHaveLength(2);
  });

  it("offers the target parameter as a picker that reruns", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props, params: { target: TARGET }, paramValues: { target: "en" }, locale: "zh-Hans" }));
    const select = root.querySelector<HTMLSelectElement>('select[data-param="target"]')!;
    expect(select).not.toBeNull();
    expect(select.value).toBe("en");
    expect(Array.from(select.options).map((o) => o.textContent)).toContain("英语");
    select.value = "ja";
    select.dispatchEvent(new Event("change"));
    expect(h.sent.at(-1)).toEqual({ type: "rerun", params: { target: "ja" } });
  });

  it("hides the picker without an enum target parameter", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props }));
    expect(root.querySelector("[data-param]")).toBeNull();
    expect(h.sent.filter((m) => m.type === "commands").at(-1)).toMatchObject({ params: [] });
  });

  it("puts Replace in the toolbar and Copy buttons in both cards", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props }));
    expect(cmd("replace")).toBeNull();
    expect(cmd("retranslate")).toBeNull();
    expect(cmd("copy")).toBeNull();
    h.push(snapshot({ props, actions: ["copy", "close", "replace-selection"] }));
    cmd("replace")!.click();
    expect(h.actions("replace-selection")[0]!.payload).toEqual({ text: "Hello" });
    key("Enter", { mod: true });
    expect(h.actions("replace-selection")).toHaveLength(2);
    root.querySelector<HTMLButtonElement>(".tb-copy-source")!.click();
    expect(h.actions("copy")[0]!.payload).toEqual({ text: "你好" });
    root.querySelector<HTMLButtonElement>(".tb-copy-translation")!.click();
    expect(h.actions("copy")[1]!.payload).toEqual({ text: "Hello" });
  });

  it("offers cancel while streaming and keeps the user's edit", async () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ status: "running", props: { ...props, translation: "Hel" } }));
    cmd("cancel")!.click();
    expect(h.sent.at(-1)).toEqual({ type: "cancel" });
    const input = root.querySelector<HTMLTextAreaElement>(".tb-source-input")!;
    input.value = "我在改";
    input.dispatchEvent(new Event("input"));
    h.push(snapshot({ status: "running", props: { ...props, translation: "Hello wor" } }));
    await tick(40);
    expect(input.value).toBe("我在改");
    expect(root.querySelector(".tb-content")?.textContent?.trim()).toBe("Hello wor");
    h.push(snapshot({ status: "done", props: { ...props, source: "新原文" } }));
    expect(input.value).toBe("我在改");
    expect(cmd("cancel")).toBeNull();
  });

  it("shows errors with retry", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ status: "error", error: { code: "network", message: "x" }, props: { ...props, translation: null } }));
    expect(root.querySelector(".tb-error-text")?.textContent).toMatch(/network/);
    root.querySelector<HTMLButtonElement>(".tb-retry")!.click();
    expect(h.sent.at(-1)).toEqual({ type: "rerun" });
  });
});

describe("command declarations", () => {
  type Declared = { id: string; enabled?: boolean; primary?: boolean; group?: string; icon?: string; shortcut?: object; toolbar?: boolean };
  const declared = (h: ReturnType<typeof harness>): Declared[] => (h.commands()?.commands ?? []) as Declared[];
  const ids = (h: ReturnType<typeof harness>): string[] => declared(h).map((c) => c.id);
  const find = (h: ReturnType<typeof harness>, id: string): Declared | undefined => declared(h).find((c) => c.id === id);
  const toolbar = (): HTMLElement => root.querySelector<HTMLElement>(".tb-commandbar")!;

  it("makes replace the primary toolbar CTA and hides retry/copy from toolbar", () => {
    const h = mount(startTranslateView);
    const props = { source: "你好", translation: "Hello", reasoning: null, sourceLanguage: "zh", targetLanguage: "en", kind: "word" };
    h.push(snapshot({ props, params: { target: TARGET }, actions: ["copy", "close", "replace-selection"] }));
    expect(ids(h)).toEqual(["retranslate", "swap", "copy", "replace", "close"]);
    expect(declared(h).filter((c) => c.toolbar !== false).map((c) => c.id)).toEqual(["swap", "replace"]);
    expect(h.commands()?.params).toEqual(["target"]);
    expect(declared(h).filter((c) => c.primary).map((c) => c.id)).toEqual(["replace"]);
    expect(find(h, "replace")).toMatchObject({ group: "output", shortcut: { key: "Enter", mod: true } });
    expect(find(h, "retranslate")?.shortcut).toEqual({ key: "r", mod: true });
    expect(find(h, "copy")?.shortcut).toEqual({ key: "c", mod: true });
    h.command("replace");
    expect(h.actions("replace-selection")[0]!.payload).toEqual({ text: "Hello" });
    h.push(snapshot({ status: "running", props: { ...props, translation: "" }, params: { target: TARGET }, actions: ["copy", "close", "replace-selection"] }));
    expect(ids(h)).toEqual(["retranslate", "cancel", "swap", "copy", "replace", "close"]);
    expect(find(h, "swap")?.enabled).toBe(false);
    expect(find(h, "copy")?.enabled).toBe(false);
    expect(find(h, "replace")?.enabled).toBe(false);
    h.command("replace");
    expect(h.actions("replace-selection")).toHaveLength(1);
  });
  it("swap translates the translation back into the source language", () => {
    const h = mount(startTranslateView);
    const target = { type: "enum" as const, default: "auto", options: [{ value: "auto" }, { value: "zh-Hans" }, { value: "en" }] };
    h.push(snapshot({ props: { source: "hello", translation: "你好", sourceLanguage: "en", targetLanguage: "zh-Hans" }, params: { target }, nativeToolbar: true }));
    h.command("swap");
    expect(h.sent.at(-1)).toEqual({ type: "rerun", text: "你好", params: { target: "en" } });
    expect(root.querySelector<HTMLTextAreaElement>(".tb-source-input")!.value).toBe("你好");
    // Same base language when the exact tag is not an option; "auto" when no option fits.
    h.push(snapshot({ props: { source: "妳好", translation: "Hi", sourceLanguage: "zh-Hant", targetLanguage: "en" }, params: { target }, nativeToolbar: true }));
    h.command("swap");
    expect(h.sent.at(-1)).toEqual({ type: "rerun", text: "Hi", params: { target: "zh-Hans" } });
    h.push(snapshot({ props: { source: "こんにちは", translation: "Hello", sourceLanguage: "ja", targetLanguage: "en" }, params: { target }, nativeToolbar: true }));
    h.command("swap");
    expect(h.sent.at(-1)).toEqual({ type: "rerun", text: "Hello", params: { target: "auto" } });
  });
  it("the target picker is a toolbar control only without a native toolbar", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props: { source: "a", translation: "b" }, params: { target: TARGET }, nativeToolbar: true }));
    expect(root.querySelector("[data-param]")).toBeNull();
    expect(h.commands()?.params).toEqual(["target"]);
    h.push(snapshot({ props: { source: "a", translation: "b" }, params: { target: TARGET }, nativeToolbar: false }));
    const select = root.querySelector<HTMLSelectElement>('select[data-param="target"]')!;
    expect(select.value).toBe("auto");
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["auto", "English", "Japanese"]);
  });
  it("shows the pill after editing source text, with the ⇧↩ tip as its tooltip and no hint line", () => {
    const h = mount((r, v) => startTranslateView(r, v, { mac: true }));
    h.push(snapshot({ props: { source: "hello", translation: "你好" }, nativeToolbar: true }));
    const input = root.querySelector<HTMLTextAreaElement>(".tb-source-input")!;
    const pill = root.querySelector<HTMLElement>(".tb-retranslate-pill")!;
    expect(pill.hidden).toBe(true);
    input.value = "hello there";
    input.dispatchEvent(new Event("input"));
    expect(pill.hidden).toBe(false);
    expect(pill.title).toBe("Press Enter to translate · ⇧↩ new line");
    expect(root.querySelector(".tb-source-pane .tb-hint")).toBeNull();
    input.value = "   ";
    input.dispatchEvent(new Event("input"));
    expect(find(h, "retranslate")?.enabled).toBe(false);
    h.command("retranslate");
    expect(h.sent.filter((m) => m.type === "rerun")).toHaveLength(0);
    key("c", { target: input });
    expect(h.actions("copy")).toHaveLength(0);
  });
});

describe("screenshots", () => {
  it("says so when no text was recognized and the image itself was translated", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props: { source: "", translation: "Hello", sourceLanguage: null, targetLanguage: "en", kind: "text" }, source: "screenshot", locale: "zh-Hans" }));
    const input = root.querySelector<HTMLTextAreaElement>(".tb-source-input")!;
    expect(input.placeholder).toBe("截图里没有识别出文字，已直接把图片交给 AI 翻译。");
    h.push(snapshot({ props: { source: "你好", translation: "Hello", sourceLanguage: "zh-Hans", targetLanguage: "en", kind: "text" }, source: "screenshot" }));
    expect(input.placeholder).toBe("");
    h.push(snapshot({ props: { source: "", translation: "", sourceLanguage: null, targetLanguage: "en", kind: "text" }, source: "selection" }));
    expect(input.placeholder).toBe("");
  });
});

describe("reading aloud", () => {
  const props = { source: "你好", translation: "Hello", reasoning: null, sourceLanguage: "zh-Hans", targetLanguage: "en", kind: "word" };
  const actions: ("copy" | "speak")[] = ["copy", "speak"];
  const source = (): HTMLButtonElement => root.querySelector<HTMLButtonElement>(".tb-source-pane .tb-speak-source")!;
  const translated = (): HTMLButtonElement => root.querySelector<HTMLButtonElement>(".tb-target-pane .tb-speak-translation")!;

  it("reads either card in its language from a button beside Copy, one at a time", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props, actions }));
    expect(source().nextElementSibling?.classList.contains("tb-copy-source")).toBe(true);
    expect(translated().nextElementSibling?.classList.contains("tb-copy-translation")).toBe(true);
    source().click();
    expect(source().classList.contains("tb-speaking")).toBe(true);
    translated().click();
    expect(source().classList.contains("tb-speaking")).toBe(false);
    expect(translated().title).toBe("Stop reading");
    translated().click();
    expect(translated().title).toBe("Read aloud");
    expect(h.actions("speak").map((m) => m.payload)).toEqual([{ text: "你好", language: "zh-Hans" }, { text: "Hello", language: "en" }, { text: "" }]);
  });

  it("reads an edited source as it is now, leaving its language to the host", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props, actions }));
    const input = root.querySelector<HTMLTextAreaElement>(".tb-source-input")!;
    input.value = "Good morning";
    input.dispatchEvent(new Event("input"));
    source().click();
    expect(h.actions("speak")[0]!.payload).toEqual({ text: "Good morning" });
  });

  it("disables the buttons with nothing to read, but never the one that stops", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props, actions }));
    translated().click();
    h.push(snapshot({ status: "running", props: { ...props, source: "", translation: "" }, actions }));
    expect(source().disabled).toBe(true);
    expect(translated().disabled).toBe(false);
    translated().click();
    expect(h.actions("speak").at(-1)!.payload).toEqual({ text: "" });
    expect(translated().disabled).toBe(true);
  });

  it("reads the translation on ⌥⌘S, without a toolbar button", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props, actions }));
    expect(cmd("speak")).toBeNull();
    key("s", { mod: true, alt: true });
    expect(h.actions("speak")[0]!.payload).toEqual({ text: "Hello", language: "en" });
    expect(translated().classList.contains("tb-speaking")).toBe(true);
  });

  it("reads the translation as it is shown, without Markdown syntax", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props: { ...props, translation: "See [the **docs**](https://example.com/a).\n\n- `one`\n- two" }, actions }));
    translated().click();
    translated().click();
    key("s", { mod: true, alt: true });
    const spoken = { text: "See the docs.\none\ntwo", language: "en" };
    expect(h.actions("speak").map((m) => m.payload)).toEqual([spoken, { text: "" }, spoken]);
  });

  it("reads the text selected in the source field on ⌥⌘S", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props: { ...props, source: "Good morning all" }, actions }));
    const input = root.querySelector<HTMLTextAreaElement>(".tb-source-input")!;
    input.focus();
    input.setSelectionRange(5, 12);
    key("s", { mod: true, alt: true, target: input });
    expect(h.actions("speak")[0]!.payload).toEqual({ text: "morning" });
  });

  it("shows Stop on the toolbar only while selected text is read, which no button beside the texts stops", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props: { ...props, source: "Good morning all" }, actions }));
    translated().click();
    expect(cmd("speak")).toBeNull();
    translated().click();
    const input = root.querySelector<HTMLTextAreaElement>(".tb-source-input")!;
    input.focus();
    input.setSelectionRange(5, 12);
    key("s", { mod: true, alt: true, target: input });
    expect(h.commands()?.commands.find((c) => c.id === "speak")).toMatchObject({ label: "Stop reading", icon: "stop-speak" });
    cmd("speak")!.click();
    expect(cmd("speak")).toBeNull();
    expect(h.actions("speak").at(-1)!.payload).toEqual({ text: "" });
  });

  it("hides the buttons when the manifest does not allow speak", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props }));
    expect(source().hidden && translated().hidden).toBe(true);
    expect(h.commands()?.commands.some((c) => c.id === "speak")).toBe(false);
  });
});

describe("follow-ups", () => {
  const conversation = { placeholder: "Ask about the translation, or ask for a change", available: true, turns: [], pending: null, undoable: 0 };
  const base = { source: "你好", translation: "Hello", reasoning: null, sourceLanguage: "zh", targetLanguage: "en", kind: "sentence" };
  const actions: ("copy" | "close" | "replace-selection")[] = ["copy", "close", "replace-selection"];
  const thread = (): HTMLElement => root.querySelector<HTMLElement>(".tb-thread")!;
  const translationText = (): string | undefined => root.querySelector(".tb-target-pane .tb-content")?.textContent?.trim();

  it("answers a question below the translation, which stays as it is", async () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props: base, actions, followUp: conversation }));
    expect(thread().hidden).toBe(true);
    expect(thread().previousElementSibling?.classList.contains("tb-target-pane")).toBe(true);
    h.push(snapshot({ props: base, actions, followUp: { ...conversation, pending: { instruction: "What does it mean?", status: "running", kind: "answer", text: "A **greeting**" } } }));
    await tick(40);
    expect(thread().hidden).toBe(false);
    expect(thread().querySelector(".tb-thread-question")?.textContent).toBe("What does it mean?");
    expect(thread().querySelector(".tb-thread-answer strong")?.textContent).toBe("greeting");
    expect(translationText()).toBe("Hello");
    key("c", { mod: true });
    expect(h.actions("copy").at(-1)!.payload).toEqual({ text: "Hello" });
  });

  it("shows a revision as it streams in, copies and replaces with it, and goes back on undo", async () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props: base, actions, followUp: conversation }));
    // The revision is a new run: the earlier steps are carried over, the translation starts again.
    const pending = { instruction: "more formal", status: "running" as const, kind: "revision" as const };
    h.push(snapshot({ runId: "run-2", status: "running", props: { ...base, translation: "Good" }, actions, followUp: { ...conversation, pending } }));
    await tick(40);
    expect(root.querySelector<HTMLTextAreaElement>(".tb-source-input")!.value).toBe("你好");
    expect(translationText()).toBe("Good");
    expect(cmd("replace")?.disabled).toBe(true);
    expect(thread().textContent).toContain("Revising…");
    const turns = [{ kind: "revision" as const, instruction: "more formal", note: "More formal now." }];
    h.push(snapshot({ runId: "run-2", props: { ...base, translation: "Good day" }, actions, followUp: { ...conversation, turns, undoable: 1 } }));
    await tick(40);
    expect(translationText()).toBe("Good day");
    expect(thread().textContent).toContain("Result updated");
    expect(thread().textContent).toContain("More formal now.");
    cmd("replace")!.click();
    expect(h.actions("replace-selection").at(-1)!.payload).toEqual({ text: "Good day" });
    key("c", { mod: true });
    expect(h.actions("copy").at(-1)!.payload).toEqual({ text: "Good day" });
    // Undo: the first run again, the revision dimmed.
    h.push(snapshot({ runId: "run-1", props: base, actions, followUp: { ...conversation, turns: [{ ...turns[0]!, undone: true }] } }));
    await tick(40);
    expect(translationText()).toBe("Hello");
    expect(thread().querySelector(".tb-thread-undone")?.textContent).toContain("Undone");
  });

  it("keeps a source the user is editing while a revision replaces the translation", () => {
    const h = mount(startTranslateView);
    h.push(snapshot({ props: base, actions, followUp: conversation }));
    const input = root.querySelector<HTMLTextAreaElement>(".tb-source-input")!;
    input.value = "你好吗";
    input.dispatchEvent(new Event("input"));
    h.push(snapshot({ runId: "run-2", props: { ...base, translation: "Good day" }, actions, followUp: conversation }));
    expect(input.value).toBe("你好吗");
    expect(root.querySelector<HTMLElement>(".tb-retranslate-pill")?.hidden).toBe(false);
  });

  it("retries a failed revision with an unchanged rerun, which repeats it", () => {
    const h = mount(startTranslateView);
    const error = { code: "network" as const, message: "offline", step: "translate" };
    const pending = { instruction: "more formal", status: "error" as const, kind: "revision" as const, error };
    h.push(snapshot({ runId: "run-2", status: "error", error, props: { ...base, translation: "Goo" }, actions, followUp: { ...conversation, pending, undoable: 1 } }));
    root.querySelector<HTMLButtonElement>(".tb-retry")!.click();
    expect(h.sent.at(-1)).toEqual({ type: "rerun" });
  });
});
