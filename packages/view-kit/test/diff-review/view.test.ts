// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ActionName,
  ErrorInfo,
  FollowUpState,
  JsonObject,
  PipelineState,
  RuntimeToViewMessage,
  ViewSnapshot,
  ViewToRuntimeMessage,
} from "@toolery/protocol";
import { connect, type ViewTransport } from "@toolery/view-bridge";
import { computeDiff, type DiffResult } from "@toolery/steps-diff";
import { renderMarkdown } from "../../src/markdown.ts";
import { tick } from "../../src/testing.ts";
import { mountDiffReview, type MountedReview } from "../../views/diff-review/app.ts";

class FakeTransport implements ViewTransport {
  sent: ViewToRuntimeMessage[] = [];
  private receiver: ((message: RuntimeToViewMessage) => void) | null = null;
  send(message: ViewToRuntimeMessage): void {
    this.sent.push(message);
  }
  listen(receiver: (message: RuntimeToViewMessage) => void): void {
    this.receiver = receiver;
  }
  push(message: RuntimeToViewMessage): void {
    this.receiver?.(message);
  }
  of<T extends ViewToRuntimeMessage["type"]>(type: T): Array<Extract<ViewToRuntimeMessage, { type: T }>> {
    return this.sent.filter((m): m is Extract<ViewToRuntimeMessage, { type: T }> => m.type === type);
  }
}

interface SnapshotOptions {
  original?: string;
  revised?: string | null;
  diff?: DiffResult | null;
  status?: PipelineState["status"];
  error?: ErrorInfo;
  locale?: string;
  actions?: ActionName[];
  theme?: "light" | "dark";
  nativeToolbar?: boolean;
  params?: ViewSnapshot["tool"]["params"];
  /** The `params` prop: the parameters to offer in the toolbar. */
  offered?: string[];
}

function snapshot(options: SnapshotOptions): ViewSnapshot {
  const original = options.original ?? "";
  return {
    props: {
      original,
      revised: options.revised ?? null,
      diff: (options.diff ?? null) as unknown as JsonObject | null,
      ...(options.offered ? { params: options.offered } : {}),
    },
    state: {
      runId: "run-1",
      toolId: "grammar-review",
      status: options.status ?? "done",
      input: { kind: "text", text: original, source: "selection" },
      params: {},
      steps: {},
      ...(options.error ? { error: options.error } : {}),
    },
    tool: {
      id: "grammar-review",
      name: "Grammar review",
      actions: options.actions ?? ["copy", "replace-selection", "close"],
      params: options.params ?? {},
    },
    theme: options.theme ?? "light",
    locale: options.locale ?? "en",
    ...(options.nativeToolbar !== undefined ? { nativeToolbar: options.nativeToolbar } : {}),
  };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

let transport: FakeTransport;
let mounted: MountedReview | null;
let root: HTMLElement;

function mount(options: SnapshotOptions, renderMarkdown: ((text: string, o?: { streaming?: boolean }) => string) | null = null) {
  transport = new FakeTransport();
  root = document.createElement("div");
  document.body.append(root);
  const view = connect(transport);
  mounted = mountDiffReview(root, view, { renderMarkdown, mac: true });
  transport.push({ type: "snapshot", snapshot: snapshot(options) });
}

function reviewOf(original: string, revised: string): SnapshotOptions {
  return { original, revised, diff: computeDiff(original, revised) };
}

const key = (k: string, init: KeyboardEventInit = {}): void => {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));
};
/** A toolbar command button (`data-command`) or, failing that, a content button (`data-action`). */
const btn = (id: string): HTMLButtonElement | null =>
  root.querySelector<HTMLButtonElement>(`button[data-command="${id}"]`) ?? root.querySelector<HTMLButtonElement>(`button[data-action="${id}"]`);
const click = (action: string): void => {
  const button = btn(action);
  expect(button, `button ${action}`).not.toBeNull();
  button?.click();
};
const states = (): string[] => [...root.querySelectorAll(".dr-chg")].map((n) => n.getAttribute("data-state") ?? "");
const currentId = (): string | null => root.querySelector(".dr-chg[data-current]")?.getAttribute("data-id") ?? null;

async function lastAction(): Promise<Extract<ViewToRuntimeMessage, { type: "action" }>> {
  const action = transport.of("action").at(-1);
  expect(action).toBeDefined();
  transport.push({ type: "result", requestId: action!.requestId, ok: true, value: null });
  await flush();
  return action!;
}

const ORIGINAL = "Their was five apples. She go to school. I recieve your mesage.";
const REVISED = "There were five apples. She goes to school. I receive your message.";

beforeEach(() => {
  mounted = null;
});
afterEach(() => {
  mounted?.destroy();
  document.body.innerHTML = "";
});

describe("rendering", () => {
  it("shows every change inline with deletions and insertions", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    const changes = root.querySelectorAll(".dr-chg");
    expect(changes).toHaveLength(4);
    const first = changes[0]!;
    expect(first.querySelector("del")?.textContent).toBe("Their was");
    expect(first.querySelector("ins")?.textContent).toBe("There were");
    expect(root.querySelector(".dr-text")?.textContent).toContain("five apples.");
    expect(root.querySelector(".dr-progress")?.textContent).toBe("4 changes · 0 decided");
    expect(currentId()).toBe("c0");
    expect(root.textContent).toContain("Undecided changes are accepted");
  });

  it("follows the snapshot theme and locale", () => {
    mount({ ...reviewOf(ORIGINAL, REVISED), theme: "dark", locale: "zh-Hans" });
    expect(root.querySelector(".dr")?.getAttribute("data-theme")).toBe("dark");
    expect(root.querySelector(".dr-progress")?.textContent).toBe("共 4 处修改 · 已处理 0 处");
    expect(btn("replace")?.textContent).toContain("替换");
  });

  it("makes whitespace-only changes visible", () => {
    mount(reviewOf("This is  a test.", "This is a test."));
    const change = root.querySelector(".dr-chg")!;
    expect(change.getAttribute("data-kind")).toBe("whitespace");
    expect(change.querySelector("del")?.textContent).toBe("·");
    expect(root.querySelector(".dr-pair del")?.textContent).toBe("(space)");
  });

  it("lists each change once: in its row, with the pair spelled out only for spaces, and no tag for wording", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    const ledger = (): Element => root.querySelector(".dr-ledger")!;
    expect(ledger().textContent?.split("There were")).toHaveLength(2);
    expect(ledger().querySelector(".dr-pair, .dr-tag, .dr-detail")).toBeNull();
    // The open row has the three buttons; the closed ones the two quick ones.
    const items = [...ledger().querySelectorAll(".dr-acc-item")];
    expect(items.map((item) => item.querySelectorAll("button").length)).toEqual([3, 2, 2, 2]);
    // The explanation opens in the row, without the change again.
    click("explain");
    expect(ledger().querySelector(".is-expanded .dr-detail .dr-explain")).not.toBeNull();
    expect(ledger().textContent?.split("There were")).toHaveLength(2);
    mounted?.destroy();
    mount(reviewOf("Hello , world.", "Hello, world."));
    expect([...root.querySelectorAll(".dr-ledger .dr-tag")].map((tag) => tag.textContent)).toEqual(["Spacing"]);
  });

  it("rejects line-break removals by default and says so", () => {
    mount(reviewOf("This sentence is\nsplit across lines.", "This sentence is split across lines."));
    expect(states()).toEqual(["rejected"]);
    // Nothing left to decide, so no change is open; opening it shows why it was rejected.
    expect(root.querySelector(".dr-acc-item.is-expanded")).toBeNull();
    root.querySelector<HTMLElement>(".dr-acc-row")!.click();
    expect(root.textContent).toContain("removes a line break");
    expect(root.querySelector(".dr-progress")?.textContent).toBe("1 changes · 1 decided");
  });

  it("tells the user when there is nothing to change", () => {
    mount({ original: "All good.", revised: "All good.", diff: computeDiff("All good.", "All good."), locale: "zh-CN" });
    expect(root.querySelector(".dr-empty")?.textContent).toContain("没有发现需要修改的地方");
    expect(btn("replace")).toBeNull();
    expect(btn("copy")).not.toBeNull();
  });

  it("warns about large changes and offers a retry", () => {
    const before = "Can you tell me what the weather is going to be like tomorrow in the city?";
    const after = "Tomorrow will be sunny with a high of 24 degrees and light winds from the west.";
    mount(reviewOf(before, after));
    const banner = root.querySelector('[data-banner="large-change"]');
    expect(banner?.textContent).toMatch(/About \d+% of the text changed/);
    banner?.querySelector<HTMLButtonElement>('button[data-action="retry"]')?.click();
    expect(transport.of("rerun")).toHaveLength(1);
  });

  it("hides actions the manifest does not allow", () => {
    mount({ ...reviewOf(ORIGINAL, REVISED), actions: ["copy"] });
    expect(btn("replace")).toBeNull();
    expect(btn("close")).toBeNull();
    expect(btn("copy")).not.toBeNull();
  });
});

describe("decisions", () => {
  it("accepts, rejects, changes its mind and undoes with buttons", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    click("accept");
    expect(states()).toEqual(["accepted", "pending", "pending", "pending"]);
    expect(currentId()).toBe("c1");
    click("reject");
    expect(states()).toEqual(["accepted", "rejected", "pending", "pending"]);
    root.querySelector<HTMLElement>('.dr-chg[data-id="c1"]')!.click();
    click("accept");
    expect(states()[1]).toBe("accepted");
    key("z", { metaKey: true });
    expect(states()[1]).toBe("rejected");
    expect(currentId()).toBe("c1");
    expect(root.querySelector(".dr-progress")?.textContent).toBe("4 changes · 2 decided");
  });

  it("accepts all as a single undo step", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    click("accept-all");
    expect(states()).toEqual(["accepted", "accepted", "accepted", "accepted"]);
    expect(root.querySelector(".dr-acc-item.is-expanded")).toBeNull();
    key("z", { metaKey: true });
    expect(states()).toEqual(["pending", "pending", "pending", "pending"]);
    expect(transport.of("commands").at(-1)?.commands.find((c: { id: string }) => c.id === "undo")?.enabled).toBe(false);
  });

  it("shows every change in the collapsible accordion with live states and inline quick buttons", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    const items = root.querySelectorAll(".dr-acc-item");
    expect(items).toHaveLength(4);
    expect(items[0]!.classList.contains("is-expanded")).toBe(true);
    expect(items[1]!.classList.contains("is-expanded")).toBe(false);
    const expanded = (): number[] =>
      [...root.querySelectorAll(".dr-acc-item")].flatMap((item, index) => (item.classList.contains("is-expanded") ? [index] : []));
    // Quick-reject #2 without expanding it: the next undecided one (#3) opens, #1 closes.
    items[1]!.querySelector<HTMLButtonElement>('[data-quick="reject"]')!.click();
    expect(states()[1]).toBe("rejected");
    expect(root.querySelectorAll(".dr-acc-item")[1]!.getAttribute("data-state")).toBe("rejected");
    expect(expanded()).toEqual([2]);
    // Clicking row #4 opens it and closes #3; clicking it again closes it.
    root.querySelectorAll<HTMLElement>(".dr-acc-row")[3]!.click();
    expect(expanded()).toEqual([3]);
    root.querySelectorAll<HTMLElement>(".dr-acc-row")[3]!.click();
    expect(expanded()).toEqual([]);
  });

  it("opens one change at a time: each decision closes it and opens the next undecided one", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    const expanded = (): string[] => [...root.querySelectorAll(".dr-acc-item.is-expanded")].map((n) => n.getAttribute("data-id") ?? "");
    expect(expanded()).toEqual(["c0"]);
    // Deciding the second one first: the next undecided after it opens.
    root.querySelectorAll<HTMLElement>(".dr-acc-row")[1]!.click();
    click("accept");
    expect(expanded()).toEqual(["c2"]);
    click("reject");
    expect(expanded()).toEqual(["c3"]);
    // From the last one it wraps around to the first undecided.
    click("accept");
    expect(expanded()).toEqual(["c0"]);
    click("accept");
    expect(states()).toEqual(["accepted", "accepted", "rejected", "accepted"]);
    expect(expanded()).toEqual([]);
    // Undo reopens the change it gives back.
    key("z", { metaKey: true });
    expect(expanded()).toEqual(["c0"]);
  });

  it("lets the user edit the document card and recheck on Enter", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    click("edit-source");
    const textarea = root.querySelector<HTMLTextAreaElement>(".dr-edit-input")!;
    expect(textarea).not.toBeNull();
    textarea.value = "Updated sentence to check.";
    textarea.dispatchEvent(new Event("input"));
    textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(transport.of("rerun").at(-1)).toEqual({ type: "rerun", text: "Updated sentence to check." });
  });

  it("shows the chosen side after a decision", () => {
    mount(reviewOf("She go home.", "She goes home."));
    click("reject");
    const rejected = root.querySelector(".dr-chg")!;
    expect(rejected.querySelector("ins")).toBeNull();
    expect(rejected.textContent).toBe("go");
    rejected.querySelector<HTMLElement>("span")!.click();
    click("accept");
    expect(root.querySelector(".dr-chg")?.textContent).toBe("goes");
  });
});

describe("keyboard", () => {
  it("moves with ↑ ↓, accepts with ↩, rejects with ⌫ and undoes with ⌘Z", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    key("ArrowDown");
    expect(currentId()).toBe("c1");
    key("ArrowDown");
    expect(currentId()).toBe("c2");
    key("ArrowUp");
    key("ArrowUp");
    expect(currentId()).toBe("c0");
    key("Enter");
    expect(states()[0]).toBe("accepted");
    key("Backspace");
    expect(states()[1]).toBe("rejected");
    key("Enter");
    expect(states()[2]).toBe("accepted");
    key("Delete");
    expect(states()[3]).toBe("rejected");
    key("z", { metaKey: true });
    expect(states()[3]).toBe("pending");
  });

  it("keeps E for explain and ignores other single-letter keys", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    for (const letter of ["a", "r", "y", "n", "j", "k", "u", "?"]) key(letter);
    key("A", { shiftKey: true });
    key("R", { shiftKey: true });
    key("E", { shiftKey: true });
    expect(states()).toEqual(["pending", "pending", "pending", "pending"]);
    expect(currentId()).toBe("c0");
    expect(transport.of("emit")).toHaveLength(0);
    key("e");
    expect(transport.of("emit")).toHaveLength(1);
  });

  it("shows the keys on the buttons of the change's row, and no hint line", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    expect(root.querySelector('button[data-action="accept"] kbd')?.textContent).toBe("↩");
    expect(root.querySelector('button[data-action="reject"] kbd')?.textContent).toBe("⌫");
    expect(root.querySelector('button[data-action="explain"] kbd')?.textContent).toBe("E");
    expect(root.querySelector(".dr-keys")).toBeNull();
  });

  it("ignores keys typed into text fields", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
    // In a text field ⌘Z undoes typing, not a decision.
    click("accept");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true, cancelable: true }));
    expect(states()[0]).toBe("accepted");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "c", metaKey: true, bubbles: true, cancelable: true }));
    expect(transport.of("action")).toHaveLength(0);
  });
});

describe("final text and actions", () => {
  it("replaces with undecided changes accepted", async () => {
    mount(reviewOf(ORIGINAL, REVISED));
    key("ArrowDown");
    key("Backspace"); // reject "go → goes"
    key("Enter", { metaKey: true });
    const action = await lastAction();
    expect(action.action).toBe("replace-selection");
    expect(action.payload).toEqual({ text: "There were five apples. She go to school. I receive your message." });
    expect(root.querySelector(".dr-status")?.textContent).toBe("Replaced.");
  });

  it("copies exactly the original when everything is rejected", async () => {
    mount(reviewOf("a  b\nc teh d\n", "a b\nc the d\n"));
    key("Backspace");
    key("Backspace");
    click("copy");
    expect((await lastAction()).payload).toEqual({ text: "a  b\nc teh d\n" });
  });

  it("copies exactly the revision when everything is accepted", async () => {
    mount(reviewOf("Line one.\n\n- itme\n- two", "Line one.\n\n- item\n- two"));
    click("accept-all");
    key("c", { metaKey: true });
    expect((await lastAction()).payload).toEqual({ text: "Line one.\n\n- item\n- two" });
  });

  it("closes through the close action", async () => {
    mount(reviewOf(ORIGINAL, REVISED));
    key("Escape");
    const action = await lastAction();
    expect(action.action).toBe("close");
    expect(action.payload).toEqual({});
  });

  it("reports a refused action", async () => {
    mount(reviewOf(ORIGINAL, REVISED));
    click("replace");
    const action = transport.of("action").at(-1)!;
    transport.push({
      type: "result",
      requestId: action.requestId,
      ok: false,
      error: { code: "permission_denied", message: "nope" },
    });
    await flush();
    expect(root.querySelector(".dr-status-error")?.textContent).toContain("This action is not allowed.");
  });
});

describe("explain", () => {
  it("requests an explanation, streams it and caches it", async () => {
    const seen: Array<{ text: string; streaming?: boolean }> = [];
    mount(reviewOf("First is fine. She go to school.", "First is fine. She goes to school."), (text, options) => {
      seen.push({ text, streaming: options?.streaming });
      return `<p class="md">${text.replace(/</g, "&lt;")}</p>`;
    });
    click("explain");
    const emits = transport.of("emit");
    expect(emits).toHaveLength(1);
    expect(emits[0]!.event).toBe("explain");
    expect(emits[0]!.payload).toEqual({
      changeId: "c0",
      before: "go",
      after: "goes",
      context: "She go to school.",
      contextAfter: "She goes to school.",
      locale: "en",
    });
    expect(root.querySelector(".dr-explain")?.textContent).toContain("Explaining…");

    transport.push({ type: "progress", requestId: emits[0]!.requestId, partial: { text: "[requ" } });
    expect(root.querySelector(".dr-badge")).toBeNull();
    transport.push({ type: "progress", requestId: emits[0]!.requestId, partial: { text: "[required]\nSubject–verb agree" } });
    expect(root.querySelector(".dr-badge")?.textContent).toBe("Needed");
    expect(root.querySelector(".dr-explain-body .md")?.textContent).toBe("Subject–verb agree");
    expect(seen.at(-1)?.streaming).toBe(true);

    transport.push({
      type: "result",
      requestId: emits[0]!.requestId,
      ok: true,
      value: { text: "[required]\nSubject–verb agreement: “she” takes “goes”.", reasoning: null },
    });
    await flush();
    expect(root.querySelector(".dr-explain-body")?.textContent).toContain("“she” takes “goes”");
    expect(root.querySelector(".dr-explain")?.textContent).not.toContain("Explaining…");
    expect(seen.at(-1)?.streaming).toBe(false);

    click("explain");
    expect(transport.of("emit")).toHaveLength(1);
  });

  it("falls back to plain text without a renderer and retries after an error", async () => {
    mount(reviewOf("She go home.", "She goes home."), null);
    click("explain");
    const first = transport.of("emit")[0]!;
    transport.push({ type: "result", requestId: first.requestId, ok: false, error: { code: "timeout", message: "slow" } });
    await flush();
    expect(root.querySelector(".dr-explain")?.textContent).toContain("Could not get an explanation.");
    root.querySelector<HTMLButtonElement>(".dr-explain button")!.click();
    const second = transport.of("emit")[1]!;
    transport.push({ type: "result", requestId: second.requestId, ok: true, value: { text: "<b>plain</b>" } });
    await flush();
    const body = root.querySelector(".dr-explain-body")!;
    expect(body.classList.contains("dr-plain")).toBe(true);
    expect(body.textContent).toBe("<b>plain</b>");
    expect(body.querySelector("b")).toBeNull();
  });

  it("renders Markdown explanations with formula styles applied through the CSSOM", async () => {
    mount(reviewOf("She go home.", "She goes home."), renderMarkdown);
    click("explain");
    const request = transport.of("emit")[0]!;
    transport.push({ type: "result", requestId: request.requestId, ok: true, value: { text: "[optional]\nCompare $x^2$ with **this**." } });
    await flush();
    const body = root.querySelector(".dr-explain-body")!;
    expect(body.classList.contains("tb-markdown")).toBe(true);
    expect(body.querySelector("strong")?.textContent).toBe("this");
    expect(body.querySelector(".katex")).not.toBeNull();
    expect(body.querySelector("[data-tb-style]")).toBeNull();
    expect(body.querySelector("[style]")).not.toBeNull();
  });

  it("describes whitespace-only pieces to the model", () => {
    mount(reviewOf("However , we disagree.", "However, we disagree."));
    click("explain");
    expect(transport.of("emit")[0]!.payload).toMatchObject({ before: "(space)", after: "(nothing)" });
  });
});

describe("progress, errors and cancellation", () => {
  it("shows the streamed revision while the diff is not ready and can cancel", () => {
    mount({ original: "Helo world", revised: "<result>Hello wor", diff: null, status: "running" });
    expect(root.querySelector(".dr-streaming")?.textContent).toBe("Hello wor");
    expect(root.textContent).toContain("Checking the text…");
    click("cancel");
    expect(transport.of("cancel")).toHaveLength(1);
    // Esc closes the panel, which stops the run as well.
    key("Escape");
    expect(transport.of("action").at(-1)?.action).toBe("close");
  });

  it("shows a localized error by code with a retry", () => {
    mount({ original: "x", diff: null, status: "error", error: { code: "rate_limit", message: "429" }, locale: "zh-Hans" });
    expect(root.querySelector(".dr-error")?.getAttribute("data-code")).toBe("rate_limit");
    expect(root.querySelector(".dr-error")?.textContent).toContain("请求过于频繁");
    click("retry");
    expect(transport.of("rerun")).toEqual([{ type: "rerun" }]);
  });

  it("explains a truncated model answer", () => {
    mount({
      original: "x",
      diff: null,
      status: "error",
      error: { code: "step_failed", message: "cut off", detail: { finishReason: "length" } },
    });
    expect(root.querySelector(".dr-error")?.textContent).toContain("cut off before it finished");
  });

  it("offers a retry after cancellation", () => {
    mount({ original: "x", diff: null, status: "cancelled" });
    expect(root.textContent).toContain("Stopped.");
    click("retry");
    expect(transport.of("rerun")).toHaveLength(1);
  });

  it("starts a fresh review when a new diff arrives", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    click("accept-all");
    transport.push({ type: "snapshot", snapshot: snapshot(reviewOf("She go home.", "She goes home.")) });
    expect(states()).toEqual(["pending"]);
  });
});

describe("commands", () => {
  type Declared = { id: string; enabled?: boolean; primary?: boolean; group?: string; icon?: string; shortcut?: object; toolbar?: boolean };
  const declared = (): Declared[] => (transport.of("commands").at(-1)?.commands ?? []) as Declared[];
  const ids = (): string[] => declared().map((c) => c.id);
  const find = (id: string): Declared | undefined => declared().find((c) => c.id === id);
  const command = (id: string): void => transport.push({ type: "command", id });

  it("declares the review commands in groups, with Accept all, Explain all and Replace on the toolbar", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    expect(ids()).toEqual(["retry", "previous", "next", "accept", "reject", "explain", "accept-all", "explain-all", "undo", "replace", "copy", "close"]);
    expect(declared().filter((c) => c.toolbar !== false).map((c) => c.id)).toEqual(["accept-all", "explain-all", "replace"]);
    expect(declared().map((c) => c.group)).toEqual(["run", "navigate", "navigate", "decide", "decide", "decide", "all", "all", "all", "output", "output", "window"]);
    expect(declared().filter((c) => c.primary).map((c) => c.id)).toEqual(["replace"]);
    // The few keys: ↑ ↓ ↩ ⌫ E ⌘Z, and the shared ⌘R ⌘↩ ⌘C Esc.
    expect(Object.fromEntries(declared().filter((c) => c.shortcut).map((c) => [c.id, c.shortcut]))).toEqual({
      retry: { key: "r", mod: true },
      previous: { key: "ArrowUp" },
      next: { key: "ArrowDown" },
      accept: { key: "Enter" },
      reject: { key: "Backspace" },
      explain: { key: "e" },
      undo: { key: "z", mod: true },
      replace: { key: "Enter", mod: true },
      copy: { key: "c", mod: true },
      close: { key: "Escape" },
    });
    expect(transport.of("commands").at(-1)?.params).toEqual([]);
  });

  it("keeps copy off the toolbar even when replacing is not allowed", () => {
    mount({ ...reviewOf(ORIGINAL, REVISED), actions: ["copy", "close"] });
    expect(declared().filter((c) => c.toolbar !== false).map((c) => c.id)).toEqual(["accept-all", "explain-all"]);
    expect(btn("copy")).not.toBeNull();
  });

  it("keeps the enabled flags in step with the review", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    expect(find("previous")?.enabled).toBe(false);
    expect(find("next")?.enabled).toBeUndefined();
    expect(find("undo")?.enabled).toBe(false);
    command("accept");
    expect(find("previous")?.enabled).toBeUndefined();
    expect(find("undo")?.enabled).toBeUndefined();
    command("accept-all");
    expect(find("accept-all")?.enabled).toBe(false);
    key("ArrowDown");
    key("ArrowDown");
    key("ArrowDown");
    expect(currentId()).toBe("c3");
    expect(find("next")?.enabled).toBe(false);
  });

  it("disables explain while an explanation is loading or shown, and enables it again after a failure", async () => {
    mount(reviewOf("She go home.", "She goes home."));
    key("e");
    expect(btn("explain")?.disabled).toBe(true);
    expect(find("explain")?.enabled).toBe(false);
    expect(find("explain-all")?.enabled).toBe(false);
    expect(transport.of("emit")).toHaveLength(1);
    const first = transport.of("emit")[0]!;
    transport.push({ type: "result", requestId: first.requestId, ok: false, error: { code: "timeout", message: "slow" } });
    await flush();
    expect(find("explain")?.enabled).toBeUndefined();
    expect(find("explain-all")?.enabled).toBeUndefined();
  });

  it("carries out commands the host sends", async () => {
    mount(reviewOf(ORIGINAL, REVISED));
    command("next");
    expect(currentId()).toBe("c1");
    command("reject");
    expect(states()[1]).toBe("rejected");
    command("undo");
    expect(states()[1]).toBe("pending");
    command("accept-all");
    expect(states()).toEqual(["accepted", "accepted", "accepted", "accepted"]);
    command("replace");
    expect((await lastAction()).payload).toEqual({ text: REVISED });
  });

  it("ignores commands that are disabled or not declared", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    command("previous");
    command("undo");
    command("cancel");
    command("bogus");
    expect(currentId()).toBe("c0");
    expect(transport.of("cancel")).toHaveLength(0);
  });

  it("draws the toolbar in the page without a native toolbar, and nothing with one", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    const toolbar = root.querySelector<HTMLElement>(".tb-commandbar")!;
    expect(toolbar.hidden).toBe(false);
    expect([...toolbar.querySelectorAll("button")].map((b) => b.dataset.command)).toEqual(["accept-all", "explain-all", "replace"]);
    // The open row keeps the actions on the current change.
    expect([...root.querySelectorAll(".dr-buttons button")].map((b) => b.getAttribute("data-action"))).toEqual(["accept", "reject", "explain"]);
    transport.push({ type: "snapshot", snapshot: snapshot({ ...reviewOf(ORIGINAL, REVISED), nativeToolbar: true }) });
    expect(toolbar.hidden).toBe(true);
    expect(root.querySelectorAll("button[data-command]")).toHaveLength(0);
    expect(root.querySelectorAll(".dr-buttons button")).toHaveLength(3);
    key("Enter");
    expect(states()[0]).toBe("accepted");
    transport.push({ type: "snapshot", snapshot: snapshot({ ...reviewOf(ORIGINAL, REVISED), nativeToolbar: false }) });
    expect(toolbar.hidden).toBe(false);
    expect(states()[0]).toBe("accepted");
  });

  it("offers cancel (a button only) and close while working", () => {
    mount({ original: "Helo", revised: "Hel", diff: null, status: "running" });
    expect(ids()).toEqual(["cancel", "close"]);
    expect(find("cancel")?.shortcut).toBeUndefined();
    key("Enter");
    expect(transport.of("action")).toHaveLength(0);
  });

  it("offers retry and close after an error, retry also on ⌘R", () => {
    mount({ original: "x", diff: null, status: "error", error: { code: "network", message: "x" } });
    expect(ids()).toEqual(["retry", "close"]);
    expect(root.querySelector('button[data-command="retry"]')).toBeNull();
    key("r", { metaKey: true });
    command("retry");
    expect(transport.of("rerun")).toHaveLength(2);
  });

  it("shows the error, not the review, when the run failed after the diff", () => {
    mount({ ...reviewOf(ORIGINAL, REVISED), status: "error", error: { code: "network", message: "x" } });
    expect(root.querySelector(".dr-error")).not.toBeNull();
    expect(ids()).toEqual(["retry", "close"]);
    key("Enter");
    expect(root.querySelectorAll(".dr-chg")).toHaveLength(0);
  });

  it("offers copy and close when there is nothing to change", () => {
    mount({ original: "Fine.", revised: "Fine.", diff: computeDiff("Fine.", "Fine.") });
    expect(ids()).toEqual(["retry", "copy", "close"]);
    expect(btn("copy")).not.toBeNull();
  });

  it("offers the parameters its params prop names as toolbar controls that rerun", () => {
    const strength = {
      type: "enum" as const,
      label: { en: "How much to change", "zh-Hans": "修改力度" },
      default: "errors",
      options: [
        { value: "errors", label: { en: "Fix errors only", "zh-Hans": "只改错误" } },
        { value: "fluency", label: { en: "Fix errors and awkward wording", "zh-Hans": "改错误并润色不通顺的表达" } },
      ],
    };
    const params = { strength, other: { type: "boolean" as const, default: false } };
    mount({ ...reviewOf(ORIGINAL, REVISED), params, locale: "zh-Hans" });
    expect(transport.of("commands").at(-1)?.params).toEqual([]);
    expect(root.querySelector("select[data-param]")).toBeNull();
    mounted?.destroy();
    mount({ ...reviewOf(ORIGINAL, REVISED), params, offered: ["strength", "missing"], locale: "zh-Hans" });
    expect(transport.of("commands").at(-1)?.params).toEqual(["strength"]);
    const select = root.querySelector<HTMLSelectElement>('select[data-param="strength"]')!;
    expect([...select.options].map((o) => o.textContent)).toEqual(["只改错误", "改错误并润色不通顺的表达"]);
    select.value = "fluency";
    select.dispatchEvent(new Event("change"));
    expect(transport.of("rerun").at(-1)).toEqual({ type: "rerun", params: { strength: "fluency" } });
  });

  it("ignores keys while an input method is composing", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    key("Enter", { isComposing: true });
    expect(states()[0]).toBe("pending");
  });

  it("does not take Enter from a focused button", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    const reject = root.querySelector<HTMLButtonElement>('.dr-buttons button[data-action="reject"]')!;
    reject.focus();
    reject.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(states()[0]).toBe("pending");
  });
});

describe("follow-ups", () => {
  const conversation = (change: Partial<FollowUpState> = {}): FollowUpState => ({
    placeholder: "Ask about a change, or ask for another",
    available: true,
    turns: [],
    pending: null,
    undoable: 0,
    ...change,
  });
  /** A snapshot of run `runId` of the same panel, with the follow-up state. */
  const ofRun = (runId: string, options: SnapshotOptions, followUp: FollowUpState): ViewSnapshot => {
    const value = snapshot(options);
    return { ...value, state: { ...value.state, runId }, followUp };
  };
  const questions = (): string[] => [...root.querySelectorAll(".tb-thread-question")].map((n) => n.textContent ?? "");
  const REVISED_AGAIN = "There were five apples. She went to school. I receive your message.";

  it("carries decisions over a revision to the changes that stayed the same; altered changes are undecided", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    click("accept");
    click("reject");
    click("accept");
    expect(states()).toEqual(["accepted", "rejected", "accepted", "pending"]);
    // The revision starts: a new run, its diff not made yet.
    const pending = { instruction: "use 'went' there", status: "running" as const, kind: "revision" as const };
    transport.push({ type: "snapshot", snapshot: ofRun("run-2", { original: ORIGINAL, revised: "<result>There were", diff: null, status: "running" }, conversation({ pending })) });
    expect(root.querySelectorAll(".dr-chg")).toHaveLength(0);
    expect(root.textContent).toContain("Checking the text…");
    transport.push({ type: "snapshot", snapshot: ofRun("run-2", reviewOf(ORIGINAL, REVISED_AGAIN), conversation({ turns: [{ kind: "revision", instruction: pending.instruction, note: null }], undoable: 1 })) });
    expect(root.querySelectorAll(".dr-chg")).toHaveLength(4);
    expect(root.textContent).toContain("went");
    expect(states()).toEqual(["accepted", "pending", "accepted", "pending"]);
    // The first change still to decide opens, and the change the revision brought in has a revision dot.
    expect(currentId()).toBe("c1");
    expect([...root.querySelectorAll(".dr-acc-item.is-expanded")].map((n) => n.getAttribute("data-id"))).toEqual(["c1"]);
    expect([...root.querySelectorAll(".dr-chg[data-fresh]")].map((n) => n.getAttribute("data-id"))).toEqual(["c1"]);
    expect(root.querySelectorAll(".dr-fresh")).toHaveLength(1);
    expect(root.querySelector(".tb-thread")?.textContent).toContain("Result updated");
    // Turned off in Settings: no dots.
    transport.push({ type: "snapshot", snapshot: { ...ofRun("run-2", reviewOf(ORIGINAL, REVISED_AGAIN), conversation({ turns: [{ kind: "revision", instruction: pending.instruction, note: null }], undoable: 1 })), markRevisions: false } });
    expect(root.querySelectorAll(".dr-fresh")).toHaveLength(0);
  });

  it("carries the decisions back on undo, and reviews a different text afresh", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    click("accept");
    transport.push({ type: "snapshot", snapshot: ofRun("run-2", reviewOf(ORIGINAL, REVISED_AGAIN), conversation({ undoable: 1 })) });
    expect(states()).toEqual(["accepted", "pending", "pending", "pending"]);
    click("reject");
    transport.push({ type: "snapshot", snapshot: ofRun("run-1", reviewOf(ORIGINAL, REVISED), conversation()) });
    expect(states()).toEqual(["accepted", "pending", "pending", "pending"]);
    // A rerun with other text: nothing to carry.
    transport.push({ type: "snapshot", snapshot: ofRun("run-3", reviewOf("Their was one.", "There was one."), conversation()) });
    expect(states()).toEqual(["pending"]);
  });

  it("answers below the review and leaves decisions, the current change and an explanation as they are", async () => {
    mount(reviewOf(ORIGINAL, REVISED), (text) => `<p class="md">${text.replace(/</g, "&lt;")}</p>`);
    click("accept");
    click("reject");
    click("explain");
    const explain = transport.of("emit")[0]!;
    transport.push({ type: "result", requestId: explain.requestId, ok: true, value: { text: "[optional]\nA better word." } });
    await flush();
    const before = { states: states(), current: currentId(), explanation: root.querySelector(".dr-explain-body")?.textContent };
    expect(before).toEqual({ states: ["accepted", "rejected", "pending", "pending"], current: "c2", explanation: "A better word." });
    const card = root.querySelector(".dr-doc-card");
    const kept = (): void => {
      expect({ states: states(), current: currentId(), explanation: root.querySelector(".dr-explain-body")?.textContent }).toEqual(before);
      // Not redrawn at all: the same elements, so a selection or an edit in them survives.
      expect(root.querySelector(".dr-doc-card")).toBe(card);
    };
    const push = (followUp: FollowUpState): void => transport.push({ type: "snapshot", snapshot: { ...snapshot(reviewOf(ORIGINAL, REVISED)), followUp } });

    push(conversation());
    kept();
    expect(root.querySelector<HTMLElement>(".tb-thread")?.hidden).toBe(true);

    push(conversation({ pending: { instruction: "Why was “were” chosen?", status: "running", kind: null } }));
    kept();
    const thread = root.querySelector<HTMLElement>(".tb-thread")!;
    expect(thread.hidden).toBe(false);
    expect(thread.previousElementSibling?.classList.contains("dr-body")).toBe(true);
    expect(questions()).toEqual(["Why was “were” chosen?"]);
    expect(thread.textContent).toContain("Working…");

    push(conversation({ pending: { instruction: "Why was “were” chosen?", status: "running", kind: "answer", text: "The subject is **plural**" } }));
    await tick(40);
    kept();
    expect(thread.querySelector(".tb-thread-answer strong")?.textContent).toBe("plural");
    const answer = thread.querySelector(".tb-thread-answer");

    const turns = [{ kind: "answer" as const, instruction: "Why was “were” chosen?", text: "The subject is **plural**." }];
    push(conversation({ turns }));
    await tick(40);
    kept();
    expect(thread.querySelector(".tb-thread-answer"), "the streamed answer became the turn, not a new element").toBe(answer);

    push(conversation({ turns, pending: { instruction: "And the comma?", status: "error", kind: null, error: { code: "network", message: "offline" } } }));
    kept();
    expect(questions()).toEqual(["Why was “were” chosen?", "And the comma?"]);
    expect(thread.querySelector(".tb-thread-error")?.textContent).toBe("Could not reach the AI service. Check the network connection.");

    // The view's own explanations keep working beside the conversation.
    key("ArrowDown");
    expect(currentId()).toBe("c3");
    click("explain");
    expect(transport.of("emit")).toHaveLength(2);
    expect(transport.of("emit")[1]!.payload).toMatchObject({ changeId: "c3" });
    expect(questions()).toHaveLength(2);
  });

  it("shows the conversation in Chinese and follows the theme with the review", () => {
    mount(reviewOf(ORIGINAL, REVISED));
    transport.push({
      type: "snapshot",
      snapshot: { ...snapshot({ ...reviewOf(ORIGINAL, REVISED), theme: "dark", locale: "zh-Hans" }), followUp: conversation({ pending: { instruction: "为什么？", status: "running", kind: "answer" } }) },
    });
    expect(root.querySelector(".dr")?.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(root.querySelector(".tb-thread")?.getAttribute("aria-label")).toBe("追问");
    expect(root.querySelector(".tb-thread")?.textContent).toContain("正在回答…");
  });
});
