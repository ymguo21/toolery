import { afterEach, describe, expect, it, vi } from "vitest";
import { startMarkdownView } from "../views/markdown/app.ts";
import { harness, key, snapshot, tick } from "../src/testing.ts";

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

describe("core/markdown", () => {
  it("says ready, renders text and follows theme and locale", () => {
    const h = mount(startMarkdownView);
    expect(h.sent[0]).toEqual({ type: "ready" });
    h.push(snapshot({ props: { text: "# Hi\n\n$x^2$ and **bold**", reasoning: null }, theme: "dark", locale: "zh-Hans" }));
    expect(root.querySelector(".tb-content h1")?.textContent).toBe("Hi");
    expect(root.querySelector(".tb-content .tb-math")).not.toBeNull();
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(cmdLabel("copy")).toBe("复制");
    expect(root.querySelector<HTMLElement>(".tb-reasoning")?.hidden).toBe(true);
  });

  it("shows progress and collapsed reasoning while running, and streams text", async () => {
    const h = mount(startMarkdownView);
    h.push(snapshot({ status: "running", props: { text: null, reasoning: "Let me think" } }));
    expect(root.querySelector<HTMLElement>(".tb-status")?.hidden).toBe(false);
    const details = root.querySelector<HTMLDetailsElement>(".tb-reasoning")!;
    expect(details.hidden).toBe(false);
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toBe("Thinking…");
    h.push(snapshot({ status: "running", props: { text: "Partial **ans", reasoning: "Let me think" } }));
    await tick(40);
    expect(root.querySelector<HTMLElement>(".tb-status")?.hidden).toBe(true);
    expect(root.querySelector(".tb-content strong")?.textContent).toBe("ans");
    expect(details.querySelector("summary")?.textContent).toBe("Reasoning");
  });

  it("explains errors by code and retries with rerun", () => {
    const h = mount(startMarkdownView);
    h.push(snapshot({ status: "error", error: { code: "auth", message: "401" }, locale: "zh-CN" }));
    expect(root.querySelector(".tb-error-text")?.textContent).toBe("API 密钥被拒绝，请在设置里检查。");
    root.querySelector<HTMLButtonElement>(".tb-retry")!.click();
    expect(h.sent.at(-1)).toEqual({ type: "rerun" });
    key("r", { mod: true });
    expect(h.sent.filter((m) => m.type === "rerun")).toHaveLength(2);
  });

  it("copies through the host, opens links through the host and closes on Escape", async () => {
    const h = mount(startMarkdownView);
    h.push(snapshot({ props: { text: "See [docs](https://example.com/docs)" }, actions: ["copy", "close", "open-url"] }));
    cmd("copy")!.click();
    expect(h.actions("copy")[0]!.payload).toEqual({ text: "See [docs](https://example.com/docs)" });
    h.answer("action", null);
    await tick();
    expect(cmdLabel("copy")).toBe("Copied");
    const link = root.querySelector("a")!;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(h.actions("open-url")[0]!.payload).toEqual({ url: "https://example.com/docs" });
    key("Escape");
    expect(h.actions("close")).toHaveLength(1);
    key("c", { mod: true });
    expect(h.actions("copy")).toHaveLength(2);
  });

  it("leaves ⌘C to the system while text in the page is selected", () => {
    const h = mount(startMarkdownView);
    h.push(snapshot({ props: { text: "Some result" } }));
    const range = document.createRange();
    range.selectNodeContents(root.querySelector(".tb-content p")!);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    key("c", { mod: true });
    expect(h.actions("copy")).toHaveLength(0);
    document.getSelection()!.removeAllRanges();
    key("c", { mod: true });
    expect(h.actions("copy")).toHaveLength(1);
  });

  it("offers Replace on ⌘↩ to a tool that may replace the selection", () => {
    const h = mount(startMarkdownView);
    h.push(snapshot({ props: { text: "Better" }, actions: ["copy", "replace-selection", "close"], source: "selection" }));
    key("Enter", { mod: true });
    expect(h.actions("replace-selection")[0]!.payload).toEqual({ text: "Better" });
    h.push(snapshot({ props: { text: "Better" }, actions: ["copy", "replace-selection", "close"], source: "typed" }));
    expect(h.commands()?.commands.some((c) => c.id === "replace")).toBe(false);
  });

  it("offers the parameters its params prop names as toolbar controls, and none by default", () => {
    const params = { tone: { type: "enum" as const, default: "plain", options: [{ value: "plain" }, { value: "formal" }] } };
    const h = mount(startMarkdownView);
    h.push(snapshot({ props: { text: "Hi" }, params }));
    expect(h.commands()?.params).toEqual([]);
    h.push(snapshot({ props: { text: "Hi", params: ["tone"] }, params }));
    expect(h.commands()?.params).toEqual(["tone"]);
    const select = root.querySelector<HTMLSelectElement>('select[data-param="tone"]')!;
    select.value = "formal";
    select.dispatchEvent(new Event("change"));
    expect(h.sent.at(-1)).toEqual({ type: "rerun", params: { tone: "formal" } });
  });

  it("shows a stopped note after cancel, offers retry and disables copy without text", () => {
    const h = mount(startMarkdownView);
    h.push(snapshot({ status: "cancelled", props: { text: null } }));
    expect(root.querySelector(".tb-error")?.textContent).toBe("Stopped.");
    expect(cmd("copy")?.disabled).toBe(true);
    cmd("retry")!.click();
    expect(h.sent.at(-1)).toEqual({ type: "rerun" });
  });
});

describe("command declarations", () => {
  type Declared = { id: string; enabled?: boolean; primary?: boolean; group?: string; icon?: string; shortcut?: object; toolbar?: boolean };
  const declared = (h: ReturnType<typeof harness>): Declared[] => (h.commands()?.commands ?? []) as Declared[];
  const ids = (h: ReturnType<typeof harness>): string[] => declared(h).map((c) => c.id);
  const find = (h: ReturnType<typeof harness>, id: string): Declared | undefined => declared(h).find((c) => c.id === id);
  const toolbar = (): HTMLElement => root.querySelector<HTMLElement>(".tb-commandbar")!;

  it("core/markdown: copy is primary and follows the text; cancel and retry follow the run", () => {
    const h = mount(startMarkdownView);
    h.push(snapshot({ status: "running", props: { text: null } }));
    expect(ids(h)).toEqual(["cancel", "copy", "close"]);
    expect(find(h, "copy")).toMatchObject({ primary: true, enabled: false, icon: "copy", shortcut: { key: "c", mod: true } });
    expect(find(h, "cancel")?.shortcut).toBeUndefined();
    h.command("cancel");
    expect(h.sent.at(-1)).toEqual({ type: "cancel" });
    h.push(snapshot({ props: { text: "Done" } }));
    // ⌘R makes the result again; keyboard only once there is a result.
    expect(ids(h)).toEqual(["retry", "copy", "close"]);
    expect(find(h, "retry")).toMatchObject({ label: "Regenerate", toolbar: false, shortcut: { key: "r", mod: true } });
    expect(find(h, "copy")?.enabled).toBeUndefined();
    h.command("copy");
    expect(h.actions("copy")[0]!.payload).toEqual({ text: "Done" });
    h.push(snapshot({ status: "error", error: { code: "network", message: "x" } }));
    expect(ids(h)).toEqual(["retry", "copy", "close"]);
    expect(cmd("retry")).toBeNull();
    h.command("retry");
    expect(h.sent.at(-1)).toEqual({ type: "rerun" });
  });
  it("core/markdown: leaves close out when the manifest does not allow it", () => {
    const h = mount(startMarkdownView);
    h.push(snapshot({ props: { text: "x" }, actions: ["copy"] }));
    expect(ids(h)).toEqual(["retry", "copy"]);
    key("Escape");
    expect(h.actions("close")).toHaveLength(0);
  });
  it("core/markdown: draws no buttons with a native toolbar and switches back", () => {
    const h = mount(startMarkdownView);
    h.push(snapshot({ props: { text: "x" }, nativeToolbar: true }));
    expect(toolbar().hidden).toBe(true);
    expect(root.querySelectorAll("button[data-command]")).toHaveLength(0);
    key("c", { mod: true });
    expect(h.actions("copy")).toHaveLength(1);
    h.push(snapshot({ props: { text: "x" }, nativeToolbar: false }));
    expect(toolbar().hidden).toBe(false);
    expect(cmd("copy")).not.toBeNull();
  });
  it("core/markdown: shows Copied through the host too", async () => {
    const h = mount(startMarkdownView);
    h.push(snapshot({ props: { text: "x" }, nativeToolbar: true }));
    h.command("copy");
    h.answer("action", null);
    await tick();
    expect(find(h, "copy")).toMatchObject({ label: "Copied" });
  });
});
