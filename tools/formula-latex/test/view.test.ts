// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { harness, key, snapshot, tick } from "@toolery/view-kit/testing";
import { draftLatex, startLatexPreviewView } from "../view/app.ts";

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

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("the LaTeX preview view", () => {
  it("shows preview and source, copies from the source card and format menu, and keeps shortcuts", async () => {
    const h = mount(startLatexPreviewView);
    h.push(snapshot({ props: { latex: "\\frac{a}{b}", image: null } }));
    expect(root.querySelector<HTMLTextAreaElement>(".tb-latex-input")!.value).toBe("\\frac{a}{b}");
    expect(root.querySelector(".tb-preview .katex-display")).not.toBeNull();
    expect(root.querySelector(".tb-preview [data-tb-style]")).toBeNull();
    // Copy buttons are in the source card, not the toolbar.
    expect(cmd("copy")).toBeNull();
    root.querySelector<HTMLButtonElement>(".tb-copy-latex")!.click();
    root.querySelector<HTMLButtonElement>(".tb-split-caret")!.click();
    root.querySelector<HTMLButtonElement>('[data-copy-form="inline"]')!.click();
    root.querySelector<HTMLButtonElement>(".tb-split-caret")!.click();
    root.querySelector<HTMLButtonElement>('[data-copy-form="display"]')!.click();
    expect(h.actions("copy").map((m) => m.payload.text)).toEqual(["\\frac{a}{b}", "$\\frac{a}{b}$", "$$\n\\frac{a}{b}\n$$"]);
    // ⌘C copies the default form; the other forms have no keys.
    key("c", { mod: true });
    expect(h.actions("copy").at(-1)!.payload.text).toBe("\\frac{a}{b}");
    key("i", { mod: true, shift: true });
    key("d", { mod: true, shift: true });
    expect(h.actions("copy")).toHaveLength(4);
  });

  it("copies in the form chosen in the tool's settings, and ticks it in the menu", () => {
    const h = mount(startLatexPreviewView);
    h.push(snapshot({ props: { latex: "x^2", image: null }, paramValues: { copyFormat: "inline" } }));
    key("c", { mod: true });
    root.querySelector<HTMLButtonElement>(".tb-copy-latex")!.click();
    expect(h.actions("copy").map((m) => m.payload.text)).toEqual(["$x^2$", "$x^2$"]);
    const ticked = [...root.querySelectorAll("[data-copy-form]")].filter((b) => b.querySelector(".tb-menu-key")?.textContent === "✓");
    expect(ticked.map((b) => b.getAttribute("data-copy-form"))).toEqual(["inline"]);
    h.push(snapshot({ props: { latex: "x^2", image: null }, paramValues: { copyFormat: "display" } }));
    key("c", { mod: true });
    expect(h.actions("copy").at(-1)!.payload.text).toBe("$$\nx^2\n$$");
  });

  it("marks what a follow-up revision changed in the source, until the user edits it", () => {
    const h = mount(startLatexPreviewView);
    const conversation = { placeholder: null, available: true, turns: [], pending: null, undoable: 0 };
    h.push(snapshot({ runId: "run-1", props: { latex: "a + b = c" }, followUp: conversation }));
    h.push(snapshot({ runId: "run-2", status: "running", props: { latex: null, draft: "" }, followUp: { ...conversation, pending: { instruction: "use d", status: "running", kind: "revision" } } }));
    const revised = { ...conversation, turns: [{ kind: "revision" as const, instruction: "use d", note: null }], undoable: 1 };
    h.push(snapshot({ runId: "run-2", props: { latex: "a + d = c" }, followUp: revised }));
    const backdrop = root.querySelector<HTMLElement>(".tb-latex-backdrop")!;
    expect([...backdrop.querySelectorAll("mark.tb-rev")].map((m) => m.textContent)).toEqual(["d"]);
    const input = root.querySelector<HTMLTextAreaElement>(".tb-latex-input")!;
    input.value = "a + d = e";
    input.dispatchEvent(new Event("input"));
    expect(backdrop.querySelector("mark")).toBeNull();
    expect(backdrop.textContent).toBe("");
  });

  it("re-renders immediately on Enter and explains errors without blanking the preview", () => {
    vi.useFakeTimers();
    const h = mount(startLatexPreviewView);
    h.push(snapshot({ props: { latex: "x^2", image: null }, locale: "zh-Hans" }));
    const input = root.querySelector<HTMLTextAreaElement>(".tb-latex-input")!;
    input.value = "\\frac{1}{";
    input.dispatchEvent(new Event("input"));
    vi.advanceTimersByTime(200);
    const error = root.querySelector<HTMLElement>(".tb-preview-error")!;
    expect(error.hidden).toBe(false);
    expect(error.textContent).toMatch(/^公式无法渲染：/);
    const preview = root.querySelector<HTMLElement>(".tb-preview")!;
    expect(preview.classList.contains("tb-stale")).toBe(true);
    expect(preview.querySelector(".katex")).not.toBeNull();
    input.value = "\\sqrt{2}";
    input.dispatchEvent(new Event("input"));
    // Enter renders right away without waiting for debounce.
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(error.hidden).toBe(true);
    expect(preview.querySelector("annotation")?.textContent).toBe("\\sqrt{2}");
    h.push(snapshot({ props: { latex: "y", image: null } }));
    expect(input.value).toBe("\\sqrt{2}");
  });

  it("shows an error message even when nothing rendered before", () => {
    const h = mount(startLatexPreviewView);
    h.push(snapshot({ props: { latex: "\\undefinedthing", image: null } }));
    expect(root.querySelector<HTMLElement>(".tb-preview-error")?.hidden).toBe(false);
    expect(root.querySelector(".tb-preview .tb-math-error")?.textContent).toBe("\\undefinedthing");
  });

  it("previews the streaming draft quietly and read-only", () => {
    const h = mount(startLatexPreviewView);
    h.push(snapshot({ status: "running", props: { latex: null, image: null, draft: "```latex\n\\frac{1}{" } }));
    const input = root.querySelector<HTMLTextAreaElement>(".tb-latex-input")!;
    expect(input.readOnly).toBe(true);
    expect(input.value).toBe("\\frac{1}{");
    expect(root.querySelector<HTMLElement>(".tb-preview-error")?.hidden).toBe(true);
    expect(root.querySelector(".tb-preview")?.classList.contains("tb-pending")).toBe(true);
    h.push(snapshot({ status: "running", props: { latex: null, image: null, draft: "```latex\n\\frac{1}{2}\n```" } }));
    expect(root.querySelector(".tb-preview .katex")).not.toBeNull();
    expect(root.querySelector(".tb-preview")?.classList.contains("tb-pending")).toBe(false);
    h.push(snapshot({ status: "done", props: { latex: "\\frac{1}{2}", image: null, draft: "x" } }));
    expect(input.readOnly).toBe(false);
  });

  it("asks the host for the screenshot and toggles it from the toolbar", async () => {
    const h = mount(startLatexPreviewView);
    const image = { id: "img-1", mime: "image/png", width: 10, height: 10 };
    h.push(snapshot({ props: { latex: "x", image } }));
    const request = h.sent.find((m) => m.type === "image");
    expect(request).toMatchObject({ type: "image", image, maxEdge: 800 });
    h.answer("image", { url: PNG });
    await tick();
    const block = root.querySelector<HTMLElement>(".tb-source-image")!;
    expect(block.hidden).toBe(true);
    expect(block.querySelector("img")?.getAttribute("src")).toBe(PNG);
    cmd("toggle-image")!.click();
    expect(block.hidden).toBe(false);
    cmd("toggle-image")!.click();
    expect(block.hidden).toBe(true);
    h.push(snapshot({ props: { latex: "x", image } }));
    expect(h.sent.filter((m) => m.type === "image")).toHaveLength(1);
  });

  it("keeps the preview above the source however wide the panel is, and closes on Escape", () => {
    vi.stubGlobal("innerWidth", 900);
    const h = mount(startLatexPreviewView);
    window.dispatchEvent(new Event("resize"));
    const panes = [...root.querySelector(".tb-latex-panes")!.children].map((pane) => pane.className);
    expect(panes).toEqual([expect.stringContaining("tb-latex-result"), expect.stringContaining("tb-latex-source")]);
    expect(root.querySelector<HTMLElement>(".tb-latex-view")?.dataset.layout).toBeUndefined();
    vi.unstubAllGlobals();
    h.push(snapshot({ props: { latex: "x" } }));
    key("Escape");
    expect(h.actions("close")).toHaveLength(1);
  });

  it("shows a revision's new version as a first run, also over a manual edit, and the old one again on undo", () => {
    const h = mount(startLatexPreviewView);
    const conversation = { placeholder: null, available: true, turns: [], pending: null, undoable: 0 };
    const pending = { instruction: "the subscript is n", status: "running" as const, kind: "revision" as const };
    h.push(snapshot({ props: { latex: "x_m", image: null, draft: "x_m" }, followUp: conversation }));
    const input = root.querySelector<HTMLTextAreaElement>(".tb-latex-input")!;
    input.value = "x_m + edited";
    input.dispatchEvent(new Event("input"));

    // The revision opens a new run at its first partial: the steps from recognize on run again.
    h.push(snapshot({ runId: "run-2", status: "running", props: { latex: null, image: null, draft: "x_" }, followUp: { ...conversation, pending } }));
    expect(input.readOnly).toBe(true);
    expect(input.value).toBe("x_");
    // An unfinished draft leaves the previous version in the preview, dimmed, without an error.
    expect(root.querySelector(".tb-preview")?.classList.contains("tb-stale")).toBe(true);
    expect(root.querySelector<HTMLElement>(".tb-preview-error")?.hidden).toBe(true);
    expect(root.querySelector(".tb-thread")?.textContent).toContain("Revising…");
    const turns = [{ kind: "revision" as const, instruction: "the subscript is n", note: null }];
    h.push(snapshot({ runId: "run-2", props: { latex: "x_n", image: null, draft: "x_n" }, followUp: { ...conversation, turns, undoable: 1 } }));
    expect(input.value).toBe("x_n");
    expect(input.readOnly).toBe(false);
    expect(root.querySelector(".tb-preview .katex")).not.toBeNull();

    // Undo, after another edit: the first version replaces the field.
    input.value = "x_n edited again";
    input.dispatchEvent(new Event("input"));
    h.push(snapshot({ runId: "run-1", props: { latex: "x_m", image: null, draft: "x_m" }, followUp: { ...conversation, turns: [{ ...turns[0]!, undone: true }] } }));
    expect(input.value).toBe("x_m");
  });

  it("keeps a manual edit while a question is answered, and across a rerun that starts over", () => {
    const h = mount(startLatexPreviewView);
    const conversation = { placeholder: null, available: true, turns: [], pending: null, undoable: 0 };
    h.push(snapshot({ props: { latex: "x", image: null }, followUp: conversation }));
    const input = root.querySelector<HTMLTextAreaElement>(".tb-latex-input")!;
    input.value = "y";
    input.dispatchEvent(new Event("input"));
    const turns = [{ kind: "answer" as const, instruction: "What is x?", text: "A variable, $x$." }];
    h.push(snapshot({ props: { latex: "x", image: null }, followUp: { ...conversation, turns } }));
    expect(input.value).toBe("y");
    // Answers are plain text here: the view renders no Markdown.
    expect(root.querySelector(".tb-thread-answer")?.textContent?.trim()).toBe("A variable, $x$.");
    h.push(snapshot({ runId: "run-2", props: { latex: "z", image: null }, followUp: conversation }));
    expect(input.value).toBe("y");
  });

  it("extracts a rough draft from streaming output", () => {
    expect(draftLatex("$$x^2$$")).toBe("x^2");
    expect(draftLatex("```latex\n\\alpha\n```")).toBe("\\alpha");
    expect(draftLatex("\\[ a \\]")).toBe("a");
    expect(draftLatex("```\n\\beta")).toBe("\\beta");
  });
});

describe("command declarations", () => {
  type Declared = { id: string; enabled?: boolean; primary?: boolean; group?: string; icon?: string; shortcut?: object; toolbar?: boolean };
  const declared = (h: ReturnType<typeof harness>): Declared[] => (h.commands()?.commands ?? []) as Declared[];
  const ids = (h: ReturnType<typeof harness>): string[] => declared(h).map((c) => c.id);
  const find = (h: ReturnType<typeof harness>, id: string): Declared | undefined => declared(h).find((c) => c.id === id);
  const toolbar = (): HTMLElement => root.querySelector<HTMLElement>(".tb-commandbar")!;

  it("declares one copy command on ⌘C and ⌘R, none of them on the toolbar", () => {
    const h = mount(startLatexPreviewView);
    h.push(snapshot({ status: "running", props: { latex: null, draft: "" } }));
    expect(ids(h)).toEqual(["cancel", "copy", "close"]);
    expect(declared(h).filter((c) => c.toolbar !== false).map((c) => c.id)).toEqual(["cancel"]);
    expect(declared(h).filter((c) => c.enabled === false).map((c) => c.id)).toEqual(["copy"]);
    h.push(snapshot({ props: { latex: "x^2" } }));
    expect(ids(h)).toEqual(["retry", "copy", "close"]);
    expect(declared(h).filter((c) => c.toolbar !== false)).toEqual([]);
    expect(find(h, "copy")).toMatchObject({ group: "copy", shortcut: { key: "c", mod: true } });
    expect(find(h, "retry")).toMatchObject({ shortcut: { key: "r", mod: true } });
    h.command("copy");
    expect(h.actions("copy")[0]!.payload).toEqual({ text: "x^2" });
    const input = root.querySelector<HTMLTextAreaElement>(".tb-latex-input")!;
    input.value = "";
    input.dispatchEvent(new Event("input"));
    expect(find(h, "copy")?.enabled).toBe(false);
  });
});
