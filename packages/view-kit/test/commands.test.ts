import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ParamSpec, ViewSnapshot } from "@toolery/protocol";
import { ariaShortcut, createCommandBar, formatShortcut, matchesShortcut, type CommandBar, type CommandSpec } from "../src/commands.ts";
import { harness, key, snapshot, type Harness, type SnapshotOptions } from "../src/testing.ts";

const PARAMS: { [name: string]: ParamSpec } = {
  target: {
    type: "enum",
    label: { en: "Target language", "zh-Hans": "目标语言" },
    default: "auto",
    options: [{ value: "auto", label: { en: "Automatic", "zh-Hans": "自动" } }, { value: "en", label: "English" }, { value: "ja" }],
  },
  formal: { type: "boolean", label: { en: "Formal", "zh-Hans": "正式" }, default: false },
  count: { type: "number", label: "Count", default: 3, min: 1, max: 10 },
  note: { type: "string", default: "" },
};

let h: Harness;
let bar: CommandBar;
let container: HTMLElement;
let runs: string[];
let enabled: { [id: string]: boolean };

/** A view with five commands in three groups, one of them page-only. */
function commands(snapshot: ViewSnapshot): CommandSpec[] {
  const spec = (id: string, extra: Partial<CommandSpec> = {}): CommandSpec => ({
    id,
    label: snapshot.locale.startsWith("zh") ? `命令${id}` : `Command ${id}`,
    enabled: enabled[id] ?? true,
    run: () => runs.push(id),
    ...extra,
  });
  return [
    spec("prev", { icon: "previous", group: "nav", shortcut: { key: "k" }, aliases: [{ key: "ArrowUp" }] }),
    spec("next", { icon: "next", group: "nav", shortcut: { key: "j" } }),
    spec("copy", { icon: "copy", group: "out", primary: true, shortcut: { key: "c", mod: true, shift: true } }),
    spec("send", { group: "out", shortcut: { key: "Enter", mod: true } }),
    spec("retry", { icon: "retry", group: "run", inPageToolbar: false, shortcut: { key: "r", mod: true } }),
    spec("close", { icon: "close", group: "window", shortcut: { key: "Escape" } }),
  ];
}

function setup(options: SnapshotOptions = {}, params: string[] = []): void {
  h = harness();
  container = document.createElement("div");
  document.body.append(container);
  bar = createCommandBar(h.view, { container, commands, params: () => params, mac: true });
  h.view.subscribe(() => bar.refresh());
  h.push(snapshot(options));
}

const button = (id: string): HTMLButtonElement | null => container.querySelector<HTMLButtonElement>(`button[data-command="${id}"]`);
const declared = (): string[] => h.commands()?.commands.map((c) => c.id) ?? [];

beforeEach(() => {
  runs = [];
  enabled = {};
});
afterEach(() => {
  bar?.destroy();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("formatShortcut and ariaShortcut", () => {
  it("uses macOS symbols in the system's modifier order", () => {
    expect(formatShortcut({ key: "c", mod: true, shift: true }, true)).toBe("⇧⌘C");
    expect(formatShortcut({ key: "Enter", mod: true, shift: true, alt: true }, true)).toBe("⌥⇧⌘↩");
    expect(formatShortcut({ key: "Escape" }, true)).toBe("⎋");
    expect(formatShortcut({ key: "." , mod: true }, true)).toBe("⌘.");
    expect(formatShortcut({ key: "ArrowDown" }, true)).toBe("↓");
  });
  it("spells the keys out elsewhere", () => {
    expect(formatShortcut({ key: "c", mod: true, shift: true }, false)).toBe("Ctrl+Shift+C");
    expect(formatShortcut({ key: "Escape" }, false)).toBe("Esc");
    expect(formatShortcut({ key: "Enter", mod: true, alt: true }, false)).toBe("Ctrl+Alt+Enter");
  });
  it("gives the aria-keyshortcuts form", () => {
    expect(ariaShortcut({ key: "c", mod: true, shift: true }, true)).toBe("Meta+Shift+C");
    expect(ariaShortcut({ key: "z", mod: true }, false)).toBe("Control+Z");
    expect(ariaShortcut({ key: " " }, true)).toBe("Space");
  });
});

describe("matchesShortcut", () => {
  const event = (key: string, init: KeyboardEventInit = {}): KeyboardEvent => new KeyboardEvent("keydown", { key, ...init });

  it("compares letters without regard to case but requires the same Shift", () => {
    expect(matchesShortcut({ key: "a" }, event("a"), true)).toBe(true);
    expect(matchesShortcut({ key: "a" }, event("A", { shiftKey: true }), true)).toBe(false);
    expect(matchesShortcut({ key: "a", shift: true }, event("A", { shiftKey: true }), true)).toBe(true);
    expect(matchesShortcut({ key: "A", shift: true }, event("a", { shiftKey: true }), true)).toBe(true);
  });
  it("reads mod as Command on macOS and Control elsewhere", () => {
    expect(matchesShortcut({ key: "z", mod: true }, event("z", { metaKey: true }), true)).toBe(true);
    expect(matchesShortcut({ key: "z", mod: true }, event("z", { ctrlKey: true }), true)).toBe(false);
    expect(matchesShortcut({ key: "z", mod: true }, event("z", { ctrlKey: true }), false)).toBe(true);
  });
  it("never matches a plain shortcut while Command or Control is held", () => {
    expect(matchesShortcut({ key: "a" }, event("a", { metaKey: true }), true)).toBe(false);
    expect(matchesShortcut({ key: "a" }, event("a", { ctrlKey: true }), true)).toBe(false);
  });
  it("requires Option to match", () => {
    expect(matchesShortcut({ key: "a" }, event("a", { altKey: true }), true)).toBe(false);
    // Option changes the character on macOS (⌥A types å), so letters with alt match by physical key.
    expect(matchesShortcut({ key: "a", alt: true }, event("å", { altKey: true, code: "KeyA" }), true)).toBe(true);
  });
  it("ignores Shift for punctuation typed with it unless the shortcut says otherwise", () => {
    expect(matchesShortcut({ key: "?" }, event("?", { shiftKey: true }), true)).toBe(true);
    expect(matchesShortcut({ key: "?", shift: false }, event("?", { shiftKey: true }), true)).toBe(false);
  });
  it("requires the same Shift for named keys", () => {
    expect(matchesShortcut({ key: "Enter", mod: true }, event("Enter", { metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(matchesShortcut({ key: "Enter", mod: true, shift: true }, event("Enter", { metaKey: true, shiftKey: true }), true)).toBe(true);
    expect(matchesShortcut({ key: "escape" }, event("Escape"), true)).toBe(true);
  });
});

describe("declaring commands", () => {
  it("declares the complete list with protocol fields only, defaults left out", () => {
    setup();
    const message = h.commands()!;
    expect(message.commands.map((c) => c.id)).toEqual(["prev", "next", "copy", "send", "retry", "close"]);
    expect(message.commands[0]).toEqual({ id: "prev", label: "Command prev", icon: "previous", shortcut: { key: "k" }, group: "nav" });
    expect(message.commands[2]).toEqual({
      id: "copy",
      label: "Command copy",
      icon: "copy",
      primary: true,
      shortcut: { key: "c", mod: true, shift: true },
      group: "out",
    });
    expect(JSON.stringify(message)).not.toContain("aliases");
    expect(JSON.stringify(message)).not.toContain("inPageToolbar");
    expect(message.params).toEqual([]);
  });

  it("sends again only when something changed", () => {
    setup();
    const count = (): number => h.sent.filter((m) => m.type === "commands").length;
    expect(count()).toBe(1);
    bar.refresh();
    h.push(snapshot());
    expect(count()).toBe(1);
    enabled.next = false;
    bar.refresh();
    expect(count()).toBe(2);
    expect(h.commands()!.commands[1]).toMatchObject({ id: "next", enabled: false });
  });

  it("declares only parameters the tool has, once each", () => {
    setup({ params: PARAMS }, ["target", "missing", "target", "formal"]);
    expect(h.commands()!.params).toEqual(["target", "formal"]);
  });

  it("keeps the first of two commands with the same id", () => {
    h = harness();
    container = document.createElement("div");
    bar = createCommandBar(h.view, {
      container,
      mac: true,
      commands: () => [
        { id: "a", label: "First", run: () => runs.push("first") },
        { id: "a", label: "Second", run: () => runs.push("second") },
      ],
    });
    h.push(snapshot());
    bar.refresh();
    expect(h.commands()!.commands).toEqual([{ id: "a", label: "First" }]);
    h.command("a");
    expect(runs).toEqual(["first"]);
  });

  it("does nothing before the first snapshot", () => {
    h = harness();
    container = document.createElement("div");
    bar = createCommandBar(h.view, { container, commands, mac: true });
    bar.refresh();
    expect(h.commands()).toBeUndefined();
    expect(container.hidden).toBe(true);
  });
});

describe("the default toolbar", () => {
  it("draws groups in order, marks the primary command and shows shortcut hints", () => {
    setup();
    expect(container.hidden).toBe(false);
    expect(container.getAttribute("role")).toBe("toolbar");
    const groups = [...container.querySelectorAll<HTMLElement>(".tb-cmd-group")];
    expect(groups.map((g) => g.dataset.group)).toEqual(["nav", "out", "window"]);
    expect(groups.map((g) => [...g.querySelectorAll("button")].map((b) => b.dataset.command))).toEqual([["prev", "next"], ["copy", "send"], ["close"]]);
    expect(button("copy")?.classList.contains("tb-primary")).toBe(true);
    expect(button("next")?.classList.contains("tb-primary")).toBe(false);
    expect(button("copy")?.querySelector("kbd")?.textContent).toBe("⇧⌘C");
    expect(button("copy")?.title).toBe("Command copy (⇧⌘C)");
    expect(button("copy")?.getAttribute("aria-keyshortcuts")).toBe("Meta+Shift+C");
    expect(button("copy")?.dataset.icon).toBe("copy");
  });

  it("leaves out commands the page already shows in its content", () => {
    setup();
    expect(button("retry")).toBeNull();
    expect(declared()).toContain("retry");
  });

  it("disables commands and does not run them on click", () => {
    enabled.copy = false;
    setup();
    expect(button("copy")?.disabled).toBe(true);
    button("copy")!.click();
    expect(runs).toEqual([]);
    button("next")!.click();
    expect(runs).toEqual(["next"]);
  });

  it("follows the locale", () => {
    setup({ locale: "zh-Hans" });
    expect(button("copy")?.querySelector(".tb-cmd-label")?.textContent).toBe("命令copy");
    expect(container.getAttribute("aria-label")).toBe("命令");
    h.push(snapshot({ locale: "en" }));
    expect(button("copy")?.querySelector(".tb-cmd-label")?.textContent).toBe("Command copy");
    expect(container.getAttribute("aria-label")).toBe("Commands");
  });

  it("is hidden when there is nothing to draw", () => {
    h = harness();
    container = document.createElement("div");
    bar = createCommandBar(h.view, { container, commands: () => [], mac: true });
    h.push(snapshot());
    bar.refresh();
    expect(container.hidden).toBe(true);
    expect(h.commands()).toEqual({ type: "commands", commands: [], params: [] });
  });

  it("keeps focus on the same control when it redraws", () => {
    setup();
    button("next")!.focus();
    enabled.prev = false;
    bar.refresh();
    expect((document.activeElement as HTMLElement).dataset.command).toBe("next");
  });
});

describe("parameter controls", () => {
  it("draws a pop-up for an enum, localized, with the current value, and reruns on change", () => {
    setup({ params: PARAMS, paramValues: { target: "en" }, locale: "zh-Hans" }, ["target"]);
    const select = container.querySelector<HTMLSelectElement>('select[data-param="target"]')!;
    expect(select.closest("label")?.querySelector(".tb-param-label")?.textContent).toBe("目标语言");
    expect([...select.options].map((o) => o.textContent)).toEqual(["自动", "English", "ja"]);
    expect(select.value).toBe("en");
    select.value = "ja";
    select.dispatchEvent(new Event("change"));
    expect(h.sent.at(-1)).toEqual({ type: "rerun", params: { target: "ja" } });
    h.push(snapshot({ params: PARAMS, paramValues: { target: "ja" }, locale: "zh-Hans" }));
    expect(container.querySelector<HTMLSelectElement>('select[data-param="target"]')!.value).toBe("ja");
  });

  it("shows the default for an enum value the manifest does not list", () => {
    setup({ params: PARAMS, paramValues: { target: "xx" } }, ["target"]);
    expect(container.querySelector<HTMLSelectElement>('select[data-param="target"]')!.value).toBe("auto");
  });

  it("asks the view for option labels the manifest leaves out", () => {
    h = harness();
    container = document.createElement("div");
    bar = createCommandBar(h.view, {
      container,
      commands: () => [],
      params: () => ["target"],
      optionLabel: (param, value, locale) => (value === "ja" ? `${param}:${value}:${locale}` : null),
      mac: true,
    });
    h.push(snapshot({ params: PARAMS }));
    bar.refresh();
    expect([...container.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Automatic", "English", "target:ja:en"]);
  });

  it("draws a check box for a boolean", () => {
    setup({ params: PARAMS, paramValues: { formal: true } }, ["formal"]);
    const box = container.querySelector<HTMLInputElement>('input[data-param="formal"]')!;
    expect(box.type).toBe("checkbox");
    expect(box.checked).toBe(true);
    box.checked = false;
    box.dispatchEvent(new Event("change"));
    expect(h.sent.at(-1)).toEqual({ type: "rerun", params: { formal: false } });
  });

  it("draws a number field that clamps to the declared range and ignores junk", () => {
    setup({ params: PARAMS }, ["count"]);
    const input = container.querySelector<HTMLInputElement>('input[data-param="count"]')!;
    expect(input.type).toBe("number");
    expect(input.value).toBe("3");
    expect([input.min, input.max]).toEqual(["1", "10"]);
    input.value = "50";
    input.dispatchEvent(new Event("change"));
    expect(h.sent.at(-1)).toEqual({ type: "rerun", params: { count: 10 } });
    expect(input.value).toBe("10");
    const before = h.sent.length;
    input.value = "";
    input.dispatchEvent(new Event("change"));
    expect(h.sent.length).toBe(before);
    expect(input.value).toBe("3");
    input.value = "3";
    input.dispatchEvent(new Event("change"));
    expect(h.sent.length).toBe(before);
  });

  it("draws a text field for a string and reruns only when the value changed", () => {
    setup({ params: PARAMS }, ["note"]);
    const input = container.querySelector<HTMLInputElement>('input[data-param="note"]')!;
    expect(input.type).toBe("text");
    expect(input.closest("label")?.querySelector(".tb-param-label")?.textContent).toBe("note");
    const before = h.sent.length;
    input.dispatchEvent(new Event("change"));
    expect(h.sent.length).toBe(before);
    input.value = "short";
    input.dispatchEvent(new Event("change"));
    expect(h.sent.at(-1)).toEqual({ type: "rerun", params: { note: "short" } });
  });

  it("puts parameters before the commands", () => {
    setup({ params: PARAMS }, ["target"]);
    expect(container.firstElementChild?.classList.contains("tb-cmd-params")).toBe(true);
  });
});

describe("with a native toolbar", () => {
  it("still declares everything but draws nothing", () => {
    setup({ params: PARAMS, nativeToolbar: true }, ["target"]);
    expect(declared()).toEqual(["prev", "next", "copy", "send", "retry", "close"]);
    expect(h.commands()!.params).toEqual(["target"]);
    expect(container.hidden).toBe(true);
    expect(container.children).toHaveLength(0);
  });

  it("switches both ways while the panel is open", () => {
    setup({ params: PARAMS }, ["target"]);
    expect(button("copy")).not.toBeNull();
    h.push(snapshot({ params: PARAMS, nativeToolbar: true }));
    expect(container.children).toHaveLength(0);
    expect(container.hidden).toBe(true);
    h.push(snapshot({ params: PARAMS, nativeToolbar: false }));
    expect(button("copy")).not.toBeNull();
    expect(container.querySelector('[data-param="target"]')).not.toBeNull();
    expect(container.hidden).toBe(false);
  });

  it("runs commands the host sends, but not disabled or unknown ones", () => {
    enabled.send = false;
    setup({ nativeToolbar: true });
    h.command("copy");
    h.command("send");
    h.command("nope");
    expect(runs).toEqual(["copy"]);
  });

  it("still handles shortcuts while the page has focus", () => {
    setup({ nativeToolbar: true });
    key("j");
    expect(runs).toEqual(["next"]);
  });
});

describe("shortcuts in the page", () => {
  it("runs the command for its shortcut and its aliases, and prevents the default", () => {
    setup();
    expect(key("k").defaultPrevented).toBe(true);
    key("ArrowUp");
    key("c", { mod: true, shift: true });
    key("Enter", { mod: true });
    key("r", { mod: true });
    key("Escape");
    expect(runs).toEqual(["prev", "prev", "copy", "send", "retry", "close"]);
  });

  it("leaves unrelated keys alone", () => {
    setup();
    expect(key("x").defaultPrevented).toBe(false);
    expect(key("k", { mod: true }).defaultPrevented).toBe(false);
    expect(runs).toEqual([]);
  });

  it("does not run disabled commands", () => {
    enabled.next = false;
    setup();
    expect(key("j").defaultPrevented).toBe(false);
    expect(runs).toEqual([]);
  });

  it("ignores keys while an input method is composing", () => {
    setup();
    key("j", { isComposing: true });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Process", keyCode: 229, bubbles: true }));
    expect(runs).toEqual([]);
  });

  it("in a text field fires only shortcuts with ⌘ and Escape", () => {
    setup();
    const field = document.createElement("textarea");
    document.body.append(field);
    key("j", { target: field });
    key("k", { target: field, shift: true });
    expect(runs).toEqual([]);
    key("c", { mod: true, shift: true, target: field });
    key("Escape", { target: field });
    expect(runs).toEqual(["copy", "close"]);
    const text = document.createElement("input");
    document.body.append(text);
    key("j", { target: text });
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    document.body.append(editable);
    key("j", { target: editable });
    expect(runs).toEqual(["copy", "close"]);
  });

  it("lets Enter activate a focused button instead of a plain Enter command", () => {
    h = harness();
    container = document.createElement("div");
    document.body.append(container);
    bar = createCommandBar(h.view, { container, mac: true, commands: () => [{ id: "go", label: "Go", shortcut: { key: "Enter" }, run: () => runs.push("go") }] });
    h.push(snapshot());
    bar.refresh();
    const other = document.createElement("button");
    document.body.append(other);
    expect(key("Enter", { target: other }).defaultPrevented).toBe(false);
    expect(runs).toEqual([]);
    key("Enter");
    expect(runs).toEqual(["go"]);
  });

  it("ignores events another handler already took", () => {
    setup();
    const event = new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true });
    event.preventDefault();
    document.dispatchEvent(event);
    expect(runs).toEqual([]);
  });

  it("listens on the given target", () => {
    h = harness();
    container = document.createElement("div");
    const area = document.createElement("div");
    document.body.append(area);
    bar = createCommandBar(h.view, { container, keyTarget: area, mac: true, commands: () => [{ id: "a", label: "A", shortcut: { key: "a" }, run: () => runs.push("a") }] });
    h.push(snapshot());
    bar.refresh();
    key("a");
    expect(runs).toEqual([]);
    key("a", { target: area });
    expect(runs).toEqual(["a"]);
  });
});

describe("flash", () => {
  it("shows feedback in the page and through the host, then restores the label", () => {
    vi.useFakeTimers();
    setup();
    bar.flash("copy", "Copied", 1000);
    expect(button("copy")?.querySelector(".tb-cmd-label")?.textContent).toBe("Copied");
    expect(h.commands()!.commands.find((c) => c.id === "copy")?.label).toBe("Copied");
    vi.advanceTimersByTime(999);
    expect(h.commands()!.commands.find((c) => c.id === "copy")?.label).toBe("Copied");
    vi.advanceTimersByTime(1);
    expect(button("copy")?.querySelector(".tb-cmd-label")?.textContent).toBe("Command copy");
    expect(h.commands()!.commands.find((c) => c.id === "copy")?.label).toBe("Command copy");
  });

  it("works the same with a native toolbar", () => {
    vi.useFakeTimers();
    setup({ nativeToolbar: true });
    bar.flash("copy", "Copied", 500);
    expect(h.commands()!.commands.find((c) => c.id === "copy")?.label).toBe("Copied");
    vi.advanceTimersByTime(500);
    expect(h.commands()!.commands.find((c) => c.id === "copy")?.label).toBe("Command copy");
  });

  it("restarts the timer when flashed again", () => {
    vi.useFakeTimers();
    setup();
    bar.flash("copy", "Copied", 1000);
    vi.advanceTimersByTime(800);
    bar.flash("copy", "Copied again", 1000);
    vi.advanceTimersByTime(800);
    expect(h.commands()!.commands.find((c) => c.id === "copy")?.label).toBe("Copied again");
    vi.advanceTimersByTime(200);
    expect(h.commands()!.commands.find((c) => c.id === "copy")?.label).toBe("Command copy");
  });

  it("forgets the label when the command goes away", () => {
    vi.useFakeTimers();
    let present = true;
    h = harness();
    container = document.createElement("div");
    bar = createCommandBar(h.view, { container, mac: true, commands: () => (present ? [{ id: "copy", label: "Copy", run: () => {} }] : []) });
    h.push(snapshot());
    bar.refresh();
    bar.flash("copy", "Copied", 1000);
    present = false;
    bar.refresh();
    present = true;
    bar.refresh();
    expect(h.commands()!.commands[0]?.label).toBe("Copy");
  });
});

describe("destroy", () => {
  it("stops listening and empties the toolbar", () => {
    setup();
    bar.destroy();
    key("j");
    h.command("copy");
    expect(runs).toEqual([]);
    expect(container.children).toHaveLength(0);
    expect(container.hidden).toBe(true);
    bar.refresh();
    expect(container.children).toHaveLength(0);
  });

  it("invoke runs enabled commands only", () => {
    enabled.send = false;
    setup();
    expect(bar.invoke("copy")).toBe(true);
    expect(bar.invoke("send")).toBe(false);
    expect(bar.invoke("missing")).toBe(false);
    expect(runs).toEqual(["copy"]);
  });
});
