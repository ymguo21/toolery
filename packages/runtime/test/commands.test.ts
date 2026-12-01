import { describe, expect, it } from "vitest";
import { TooleryError, type ToolManifest, type ViewToRuntimeMessage } from "@toolery/protocol";
import {
  createRuntime,
  parseViewMessage,
  MAX_COMMANDS,
  MAX_LABEL_LENGTH,
  MAX_TOOLBAR_PARAMS,
  type ParsedViewMessage,
} from "../src/index.ts";
import { ControlledStep, FakeAi, RecordingView, createFakeHost, defaultSettings, echoStep, flush, resolved, textInput } from "./helpers.ts";

type CommandsMessage = Extract<ViewToRuntimeMessage, { type: "commands" }>;

function parsed(raw: unknown, declaredParams?: string[]): { message: CommandsMessage; warnings: string[] } {
  const result: ParsedViewMessage = parseViewMessage(raw, declaredParams ? { declaredParams } : {});
  if (!result.ok) throw new Error(`expected a message, got: ${result.reason}`);
  if (result.message.type !== "commands") throw new Error("not a commands message");
  return { message: result.message, warnings: result.warnings };
}

const copy = { id: "copy", label: "Copy" };

describe("parseViewMessage: commands", () => {
  it("keeps a well-formed command, fills enabled and primary, and drops unknown members", () => {
    const { message, warnings } = parsed({
      type: "commands",
      extra: 1,
      commands: [
        {
          id: "replace",
          label: "Replace",
          icon: "replace",
          enabled: false,
          primary: true,
          shortcut: { key: "Enter", mod: true, shift: false, meta: true },
          group: "write",
          handler: "x",
        },
        copy,
      ],
      params: ["target"],
    });
    expect(message).toEqual({
      type: "commands",
      commands: [
        { id: "replace", label: "Replace", icon: "replace", enabled: false, primary: true, shortcut: { key: "Enter", mod: true }, group: "write" },
        { id: "copy", label: "Copy", enabled: true, primary: false },
      ],
      params: ["target"],
    });
    expect(warnings).toEqual([]);
  });

  it("drops commands with a bad id or label, keeping the rest", () => {
    const bad = [
      null,
      "copy",
      [],
      { label: "No id" },
      { id: "", label: "Empty" },
      { id: "Copy", label: "Upper case" },
      { id: "has space", label: "Space" },
      { id: "-lead", label: "Leading hyphen" },
      { id: "a_b", label: "Underscore" },
      { id: 7, label: "Number" },
      { id: "x".repeat(65), label: "Too long" },
      { id: "no-label" },
      { id: "empty-label", label: "  " },
      { id: "number-label", label: 3 },
    ];
    const { message, warnings } = parsed({ type: "commands", commands: [...bad, copy, { id: "a-1", label: "Ok" }] });
    expect(message.commands.map((c) => c.id)).toEqual(["copy", "a-1"]);
    expect(warnings).toHaveLength(bad.length);
    expect(warnings.every((w) => w.includes("dropped"))).toBe(true);
  });

  it("keeps the first of two commands with the same id", () => {
    const { message, warnings } = parsed({ type: "commands", commands: [copy, { id: "copy", label: "Copy again", primary: true }] });
    expect(message.commands).toEqual([{ id: "copy", label: "Copy", enabled: true, primary: false }]);
    expect(warnings[0]).toContain("already used");
  });

  it("drops only the shortcut when it is malformed", () => {
    const shortcuts: unknown[] = [
      "c",
      null,
      {},
      { key: "" },
      { key: 3 },
      { key: "c", mod: "yes" },
      { key: "c", shift: 1 },
      { key: "x".repeat(25) },
    ];
    const { message, warnings } = parsed({ type: "commands", commands: shortcuts.map((shortcut, i) => ({ id: `c${i}`, label: "L", shortcut })) });
    expect(message.commands).toHaveLength(shortcuts.length);
    expect(message.commands.every((c) => c.shortcut === undefined)).toBe(true);
    expect(warnings).toHaveLength(shortcuts.length);
    expect(warnings.every((w) => w.includes("shortcut dropped"))).toBe(true);
  });

  it("keeps unknown icon names that look like names, drops other icons, groups and flags", () => {
    const { message, warnings } = parsed({
      type: "commands",
      commands: [
        { id: "a", label: "A", icon: "sparkle" },
        { id: "b", label: "B", icon: "doc.on.doc" },
        { id: "c", label: "C", icon: 3 },
        { id: "d", label: "D", group: "" },
        { id: "e", label: "E", group: 5 },
        { id: "f", label: "F", enabled: "no", primary: 1 },
      ],
    });
    expect(message.commands).toEqual([
      { id: "a", label: "A", icon: "sparkle", enabled: true, primary: false },
      { id: "b", label: "B", enabled: true, primary: false },
      { id: "c", label: "C", enabled: true, primary: false },
      { id: "d", label: "D", enabled: true, primary: false },
      { id: "e", label: "E", enabled: true, primary: false },
      { id: "f", label: "F", enabled: true, primary: false },
    ]);
    expect(warnings).toHaveLength(6);
  });

  it("keeps only the first primary command", () => {
    const { message, warnings } = parsed({
      type: "commands",
      commands: [
        { id: "a", label: "A" },
        { id: "b", label: "B", primary: true },
        { id: "c", label: "C", primary: true },
      ],
    });
    expect(message.commands.map((c) => c.primary)).toEqual([false, true, false]);
    expect(warnings[0]).toContain('"b" is already primary');
  });

  it("cuts long labels without splitting a character", () => {
    const long = "😀".repeat(MAX_LABEL_LENGTH + 5);
    const { message, warnings } = parsed({ type: "commands", commands: [{ id: "a", label: long }] });
    const label = message.commands[0]!.label;
    expect(Array.from(label)).toHaveLength(MAX_LABEL_LENGTH);
    expect(label.endsWith("😀…")).toBe(true);
    expect(warnings[0]).toContain("label cut");
    // Exactly at the limit is kept whole.
    const exact = "a".repeat(MAX_LABEL_LENGTH);
    expect(parsed({ type: "commands", commands: [{ id: "a", label: exact }] }).message.commands[0]!.label).toBe(exact);
  });

  it("limits the number of commands", () => {
    const many = Array.from({ length: MAX_COMMANDS + 3 }, (_, i) => ({ id: `c${i}`, label: `C${i}` }));
    const { message, warnings } = parsed({ type: "commands", commands: many });
    expect(message.commands).toHaveLength(MAX_COMMANDS);
    expect(warnings).toHaveLength(3);
  });

  it("keeps each declared parameter once and drops the others", () => {
    const { message, warnings } = parsed({ type: "commands", commands: [], params: ["target", 3, "nope", "target", "style", ""] }, ["target", "style"]);
    expect(message.params).toEqual(["target", "style"]);
    expect(warnings).toHaveLength(3);
    // Without a list of declared names every non-empty name is kept.
    expect(parsed({ type: "commands", commands: [], params: ["a", "a", "b"] }).message.params).toEqual(["a", "b"]);
    // Missing params is an empty list; params that is not an array is ignored with a warning.
    expect(parsed({ type: "commands", commands: [] }).message.params).toEqual([]);
    const notArray = parsed({ type: "commands", commands: [], params: "target" }, ["target"]);
    expect(notArray.message.params).toEqual([]);
    expect(notArray.warnings[0]).toContain("not an array");
  });

  it("limits the number of parameters", () => {
    const names = Array.from({ length: MAX_TOOLBAR_PARAMS + 2 }, (_, i) => `p${i}`);
    const { message, warnings } = parsed({ type: "commands", commands: [], params: names });
    expect(message.params).toHaveLength(MAX_TOOLBAR_PARAMS);
    expect(warnings).toHaveLength(2);
  });

  it("refuses a message whose commands is not an array", () => {
    for (const commands of [undefined, null, {}, "copy", 1]) {
      const result = parseViewMessage({ type: "commands", commands });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toContain("commands is not an array");
    }
  });

  it("gives other messages an empty warning list", () => {
    expect(parseViewMessage({ type: "ready" })).toEqual({ ok: true, message: { type: "ready" }, warnings: [] });
  });
});

const paramsManifest: Partial<ToolManifest> = {
  params: {
    target: { type: "string", default: "en" },
    style: { type: "enum", options: [{ value: "plain" }, { value: "formal" }], default: "plain" },
  },
  steps: [{ id: "a", use: "core/echo", with: { text: "$input.text", target: "$params.target" } }],
  view: { use: "core/markdown", with: { text: "$steps.a.text" } },
};

function setup(manifest: Partial<ToolManifest> = paramsManifest) {
  const host = createFakeHost(defaultSettings());
  let n = 0;
  const step = new ControlledStep();
  const runtime = createRuntime({
    host,
    ai: new FakeAi(),
    coreSteps: { "core/c": step, "core/echo": echoStep("echo") },
    createRunId: () => `r${++n}`,
    snapshotIntervalMs: 0,
  });
  const view = new RecordingView();
  const tool = resolved(manifest);
  return { host, runtime, view, step, tool };
}

const declare = (commands: unknown[], params?: unknown): unknown => ({ type: "commands", commands, ...(params === undefined ? {} : { params }) });

describe("view commands", () => {
  it("accepts commands sent before ready and tells the host", async () => {
    const { runtime, view, tool, host } = setup();
    const run = runtime.start(tool, textInput, { view });
    view.send(declare([copy, { id: "replace", label: "Replace", primary: true }], ["target", "missing"]));
    expect(view.posted).toEqual([]);
    expect(host.toolbars).toEqual([
      {
        toolbar: {
          commands: [
            { id: "copy", label: "Copy", enabled: true, primary: false },
            { id: "replace", label: "Replace", enabled: true, primary: true },
          ],
          params: ["target"],
        },
        context: { runId: "r1", toolId: "demo" },
      },
    ]);
    expect(host.warnings().some((w) => w.includes("Repaired") && w.includes('"missing"'))).toBe(true);
    view.send({ type: "ready" });
    expect(view.snapshots()).toHaveLength(1);
    expect(run.toolbar?.params).toEqual(["target"]);
    await run.done;
  });

  it("handles ready and commands a channel held back from before the run started", async () => {
    const { runtime, tool, host } = setup();
    // A channel as hosts must write it: messages that arrive before the receiver are held.
    const view = new RecordingView();
    const held: unknown[] = [{ type: "commands", commands: [copy] }, { type: "ready" }];
    const register = view.onMessage.bind(view);
    view.onMessage = (receiver) => {
      register(receiver);
      for (const message of held.splice(0)) view.send(message);
    };
    const run = runtime.start(tool, textInput, { view });
    expect(host.toolbars).toEqual([{ toolbar: { commands: [{ ...copy, enabled: true, primary: false }], params: [] }, context: { runId: "r1", toolId: "demo" } }]);
    expect(view.snapshots()).toHaveLength(1);
    expect(view.lastSnapshot().state.runId).toBe("r1");
    await run.done;
    expect(host.warnings()).toEqual([]);
  });

  it("tells the host only when the toolbar changes", () => {
    const { runtime, view, tool, host } = setup();
    runtime.start(tool, textInput, { view });
    view.send(declare([copy]));
    view.send(declare([{ ...copy, extra: true }], []));
    expect(host.toolbars).toHaveLength(1);
    view.send(declare([{ ...copy, enabled: false }]));
    view.send(declare([{ ...copy, enabled: false }]));
    expect(host.toolbars).toHaveLength(2);
    expect(host.toolbars[1]!.toolbar.commands[0]!.enabled).toBe(false);
    view.send(declare([copy], ["style"]));
    expect(host.toolbars).toHaveLength(3);
  });

  it("logs malformed commands messages and keeps the last good toolbar", () => {
    const { runtime, view, tool, host } = setup();
    const run = runtime.start(tool, textInput, { view });
    view.send(declare([copy]));
    view.send({ type: "commands" });
    view.send({ type: "commands", commands: "copy" });
    expect(host.warnings().filter((w) => w.includes("malformed view message"))).toHaveLength(2);
    expect(host.toolbars).toHaveLength(1);
    expect(run.toolbar?.commands.map((c) => c.id)).toEqual(["copy"]);
    // An empty list is a valid declaration: the view has no commands now.
    view.send(declare([]));
    expect(run.toolbar).toEqual({ commands: [], params: [] });
    expect(host.toolbars).toHaveLength(2);
  });

  it("returns copies of the toolbar", () => {
    const { runtime, view, tool, host } = setup();
    const run = runtime.start(tool, textInput, { view });
    expect(run.toolbar).toBeNull();
    view.send(declare([copy]));
    run.toolbar!.commands.push({ id: "evil", label: "Evil" });
    host.toolbars[0]!.toolbar.commands[0]!.enabled = false;
    expect(run.toolbar!.commands).toEqual([{ id: "copy", label: "Copy", enabled: true, primary: false }]);
    run.command("copy");
    expect(view.commands()).toEqual(["copy"]);
  });

  it("sends declared, enabled commands to the view and ignores others with a warning", () => {
    const { runtime, view, tool, host } = setup();
    const run = runtime.start(tool, textInput, { view });
    run.command("copy");
    expect(view.commands()).toEqual([]);
    expect(host.warnings().some((w) => w.includes('command "copy"') && w.includes("not declared"))).toBe(true);

    view.send(declare([copy, { id: "replace", label: "Replace" }]));
    run.command("copy");
    run.command("unknown");
    run.command(42 as unknown as string);
    expect(view.commands()).toEqual(["copy"]);
    expect(view.posted.filter((m) => m.type === "command")).toEqual([{ type: "command", id: "copy" }]);

    // From enabled to disabled and back.
    view.send(declare([{ ...copy, enabled: false }, { id: "replace", label: "Replace" }]));
    run.command("copy");
    run.command("replace");
    expect(view.commands()).toEqual(["copy", "replace"]);
    expect(host.warnings().some((w) => w.includes('command "copy"') && w.includes("disabled"))).toBe(true);
    view.send(declare([copy]));
    run.command("copy");
    run.command("replace");
    expect(view.commands()).toEqual(["copy", "replace", "copy"]);
  });

  it("works after the run has ended", async () => {
    const { runtime, view, tool } = setup();
    const run = runtime.start(tool, textInput, { view });
    view.send({ type: "ready" });
    view.send(declare([copy]));
    expect((await run.done).status).toBe("done");
    run.command("copy");
    expect(view.commands()).toEqual(["copy"]);
  });

  it("warns for a command on a run without a view", async () => {
    const { runtime, tool, host } = setup();
    const run = runtime.start(tool, textInput);
    run.command("copy");
    expect(run.toolbar).toBeNull();
    expect(host.warnings().some((w) => w.includes("has no view"))).toBe(true);
    await run.done;
  });

  it("keeps the toolbar across reruns, from the view or the host", async () => {
    const { runtime, view, tool, host } = setup();
    const first = runtime.start(tool, textInput, { view });
    view.send({ type: "ready" });
    view.send(declare([copy], ["target"]));
    await first.done;
    view.send({ type: "rerun", text: "again" });
    const second = first.current;
    expect(second).not.toBe(first);
    expect(second.toolbar).toEqual(first.toolbar);
    expect(second.toolbar?.commands.map((c) => c.id)).toEqual(["copy"]);
    second.command("copy");
    first.command("copy");
    expect(view.commands()).toEqual(["copy", "copy"]);

    const third = first.rerun({ params: { target: "fr" } });
    expect(third.toolbar?.params).toEqual(["target"]);
    // Declaring again after a rerun reports the new run's id.
    view.send(declare([copy, { id: "replace", label: "Replace" }], ["target"]));
    expect(host.toolbars.at(-1)!.context).toEqual({ runId: "r3", toolId: "demo" });
    await third.done;
  });

  it("works without viewCommandsChanged on the host", async () => {
    const { runtime, view, tool, host } = setup();
    delete (host as { viewCommandsChanged?: unknown }).viewCommandsChanged;
    const run = runtime.start(tool, textInput, { view });
    view.send({ type: "ready" });
    view.send(declare([copy]));
    run.command("copy");
    expect(view.commands()).toEqual(["copy"]);
    expect(host.warnings()).toEqual([]);
    expect((await run.done).status).toBe("done");
  });

  it("survives a host whose viewCommandsChanged throws", async () => {
    const { runtime, view, tool, host } = setup();
    host.viewCommandsChanged = () => {
      throw new Error("toolbar exploded");
    };
    const run = runtime.start(tool, textInput, { view });
    view.send({ type: "ready" });
    view.send(declare([copy]));
    expect(host.warnings().some((w) => w.includes("viewCommandsChanged failed: toolbar exploded"))).toBe(true);
    expect(run.toolbar?.commands).toHaveLength(1);
    run.command("copy");
    expect(view.commands()).toEqual(["copy"]);
    expect((await run.done).status).toBe("done");
  });
});

describe("nativeToolbar", () => {
  it("is false in snapshots when the channel does not say", async () => {
    const { runtime, view, tool } = setup();
    const run = runtime.start(tool, textInput, { view });
    view.send({ type: "ready" });
    await run.done;
    expect(view.snapshots().every((s) => s.nativeToolbar === false)).toBe(true);
  });

  it("is read from the channel for every snapshot", async () => {
    const { runtime, view, step } = setup();
    view.nativeToolbar = true;
    const run = runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }] }), textInput, { view });
    view.send({ type: "ready" });
    expect(view.lastSnapshot().nativeToolbar).toBe(true);
    await flush();
    view.nativeToolbar = false;
    step.last.result.resolve({ text: "x" });
    await run.done;
    expect(view.lastSnapshot().nativeToolbar).toBe(false);
    expect(view.snapshots()[0]!.nativeToolbar).toBe(true);
  });

  it("counts a throwing getter as false", async () => {
    const { runtime, tool } = setup();
    const view = new RecordingView();
    Object.defineProperty(view, "nativeToolbar", {
      get() {
        throw new Error("gone");
      },
    });
    const run = runtime.start(tool, textInput, { view });
    view.send({ type: "ready" });
    expect((await run.done).status).toBe("done");
    expect(view.lastSnapshot().nativeToolbar).toBe(false);
  });
});

describe("Run.rerun", () => {
  it("starts the pipeline again with new params, acting on the current run", async () => {
    const { runtime, view, tool, host } = setup();
    const first = runtime.start(tool, textInput, { view });
    view.send({ type: "ready" });
    await first.done;
    const second = first.rerun({ params: { target: "fr" } });
    expect(second).toBe(first.current);
    expect(second.runId).toBe("r2");
    expect(second.current).toBe(second);
    expect((await second.done).steps.a!.output).toEqual({ text: "hello", target: "fr", ran: "echo" });
    expect(view.lastSnapshot().state.runId).toBe("r2");
    // Called on an old run, it still acts on the current one; params accumulate.
    const third = first.rerun({ text: "changed" });
    expect(third.runId).toBe("r3");
    expect((await third.done).steps.a!.output).toEqual({ text: "changed", target: "fr", ran: "echo" });
    expect(host.settingsCalls).toBe(3);
  });

  const inputOf = (run: unknown) => (run as { input: unknown }).input;

  it("drops the screenshot (OCR lines and image) when the text is edited, and keeps it otherwise", async () => {
    const { runtime, view, tool } = setup();
    const image = { id: "img-1", mime: "image/png", width: 10, height: 10 };
    const ocr = { text: "hello", lines: [], languages: ["en-US"] };
    const first = runtime.start(tool, { kind: "text", text: "hello", source: "screenshot", ocr, image }, { view });
    view.send({ type: "ready" });
    await first.done;
    const second = first.rerun({ params: { target: "fr" } });
    expect(inputOf(second)).toMatchObject({ ocr, image });
    await second.done;
    const third = first.rerun({ text: "changed" });
    expect(inputOf(third)).toEqual({ kind: "text", text: "changed", source: "screenshot" });
    await third.done;
  });

  it("cancels a run that is still going", async () => {
    const { runtime, view, step } = setup();
    const first = runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }] }), textInput, { view });
    view.send({ type: "ready" });
    await flush();
    const second = first.rerun({});
    expect((await first.done).status).toBe("cancelled");
    expect(second.state.status).toBe("running");
    await flush();
    step.last.result.resolve({ text: "new" });
    expect((await second.done).status).toBe("done");
  });

  it("checks params like the view's message: bad values are ignored with a warning", async () => {
    const { runtime, view, tool, host } = setup();
    const first = runtime.start(tool, textInput, { view });
    const second = first.rerun({ params: { style: "shouting", nope: 1, target: "de" } });
    const final = await second.done;
    expect(final.params).toEqual({ target: "de", style: "plain" });
    expect(host.warnings().some((w) => w.includes('"style"'))).toBe(true);
    expect(host.warnings().some((w) => w.includes('"nope"'))).toBe(true);
  });

  it("throws bad_request for a change that is not shaped like a rerun", () => {
    const { runtime, view, tool } = setup();
    const run = runtime.start(tool, textInput, { view });
    const cases: unknown[] = [{ text: 5 }, { params: "x" }, { params: [1] }, null, "text"];
    for (const change of cases) {
      let caught: unknown;
      try {
        run.rerun(change as { text?: string });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(TooleryError);
      expect((caught as TooleryError).info.code).toBe("bad_request");
    }
    expect(run.current).toBe(run);
  });

  it("ignores text for image input, as for the view", async () => {
    const manifest: Partial<ToolManifest> = { input: ["image"], steps: [{ id: "a", use: "core/echo" }] };
    const { runtime, view, host } = setup(manifest);
    const image = { kind: "image" as const, image: { id: "i", mime: "image/png", width: 2, height: 2 }, source: "screenshot" as const };
    const first = runtime.start(resolved(manifest), image, { view });
    const second = first.rerun({ text: "nope" });
    expect((await second.done).input).toEqual(image);
    expect(host.warnings().some((w) => w.includes("rerun text"))).toBe(true);
  });

  it("replaces a headless run with another headless run", async () => {
    const { runtime, tool, host } = setup();
    const first = runtime.start(tool, textInput);
    await first.done;
    const second = first.rerun({ params: { target: "ja" } });
    expect(first.current).toBe(second);
    expect((await second.done).params.target).toBe("ja");
    expect(host.reported).toEqual([]);
  });
});
