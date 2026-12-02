import { describe, expect, it } from "vitest";
import { FOLLOW_UP_NOTE, TooleryError, type FollowUpState, type JsonObject, type StepDefinition, type ToolManifest } from "@toolery/protocol";
import { MAX_UNDO, createRuntime, llmStep, parseViewMessage, validateManifest, type CoreStepTable, type Run } from "../src/index.ts";
import { ControlledStep, FakeAi, RecordingView, createFakeHost, flush, manifest, resolved, textInput } from "./helpers.ts";

// ───────────── manifest and message ─────────────

function issues(value: unknown): { path: string; message: string }[] {
  try {
    validateManifest(value);
  } catch (error) {
    expect(error).toBeInstanceOf(TooleryError);
    return ((error as TooleryError).info.detail as { issues: { path: string; message: string }[] }).issues;
  }
  return [];
}

describe("manifest: followUp", () => {
  const steps = [
    { id: "a", use: "core/echo" },
    { id: "t", use: "core/llm", with: { prompt: "x" } },
  ];

  it("accepts a step of the main list, with and without a placeholder", () => {
    expect(issues(manifest({ steps, followUp: { step: "t", placeholder: { en: "Change it", "zh-Hans": "修改" } } }))).toEqual([]);
    expect(issues(manifest({ steps, followUp: { step: "a" } }))).toEqual([]);
    expect(issues(manifest({ steps, followUp: { step: "t", placeholder: "Ask" } }))).toEqual([]);
  });

  it("rejects mode and other unknown keys, a missing or foreign step and a bad placeholder", () => {
    const on = { explain: [{ id: "h", use: "core/echo" }] };
    expect(issues(manifest({ steps, followUp: { step: "t", mode: "revise" } as never }))).toEqual([
      { path: "followUp.mode", message: "unknown key (allowed: step, placeholder)" },
    ]);
    expect(issues(manifest({ steps, followUp: { step: "t", stepp: "t" } as never })).map((i) => i.path)).toEqual(["followUp.stepp"]);
    expect(issues(manifest({ steps, on, followUp: { step: "h" } })).map((i) => i.path)).toEqual(["followUp.step"]);
    expect(issues(manifest({ steps, followUp: { step: "nope" } }))[0]!.message).toBe('"nope" is not the id of a step in "steps"');
    expect(issues(manifest({ steps, followUp: {} as never })).map((i) => i.path)).toEqual(["followUp.step"]);
    expect(issues(manifest({ steps, followUp: { step: "t", placeholder: "" } })).map((i) => i.path)).toEqual(["followUp.placeholder"]);
    expect(issues(manifest({ steps, followUp: "t" as never })).map((i) => i.path)).toEqual(["followUp"]);
  });
});

describe("view message: follow-up", () => {
  it("is parsed with its instruction as it was typed", () => {
    expect(parseViewMessage({ type: "follow-up", instruction: "  shorter " })).toEqual({ ok: true, message: { type: "follow-up", instruction: "  shorter " }, warnings: [] });
    expect(parseViewMessage({ type: "follow-up", instruction: "x", extra: 1 })).toEqual({ ok: true, message: { type: "follow-up", instruction: "x" }, warnings: [] });
  });

  it("is refused without a string instruction", () => {
    expect(parseViewMessage({ type: "follow-up" })).toEqual({ ok: false, reason: '"follow-up" message: instruction is not a string' });
    expect(parseViewMessage({ type: "follow-up", instruction: 3 })).toMatchObject({ ok: false });
  });
});

// ───────────── runtime ─────────────

/** A step that counts its runs and returns what it is given, with `ran`. */
function counting(name: string): StepDefinition & { runs: number } {
  const step = {
    name,
    runs: 0,
    run(input: JsonObject) {
      step.runs++;
      return { ...input, ran: name };
    },
  };
  return step;
}

/** a → t (the follow-up step, controlled by the test) → c (upper-cases t's text). The view shows c. */
function setup(overrides: Partial<ToolManifest> = {}, intervalMs = 0) {
  const host = createFakeHost();
  const changes: FollowUpState[] = [];
  host.followUpChanged = (state) => changes.push(state);
  const ai = new FakeAi();
  const first = counting("first");
  const target = new ControlledStep();
  const after: StepDefinition & { runs: number; fail: boolean } = {
    name: "after",
    runs: 0,
    fail: false,
    run(input) {
      after.runs++;
      if (after.fail) throw new TooleryError({ code: "step_failed", message: "after failed" });
      return { text: String(input.text).toUpperCase() };
    },
  };
  const coreSteps: CoreStepTable = { "core/first": first, "core/target": target, "core/after": after };
  let n = 0;
  const runtime = createRuntime({ host, ai, coreSteps, snapshotIntervalMs: intervalMs, createRunId: () => `r${++n}` });
  const tool = resolved({
    steps: [
      { id: "a", use: "core/first", with: { text: "$input.text" } },
      { id: "t", use: "core/target", with: { source: "$steps.a.text", limit: "$params.limit" } },
      { id: "c", use: "core/after", with: { text: "$steps.t.text" } },
    ],
    params: { limit: { type: "number", default: 3 } },
    view: { use: "core/markdown", with: { text: "$steps.c.text" } },
    followUp: { step: "t", placeholder: { en: "Ask or change", "zh-Hans": "提问或修改" } },
    ...overrides,
  });
  const view = new RecordingView();
  const run = runtime.start(tool, textInput, { view });
  view.send({ type: "ready" });
  return { host, changes, ai, first, target, after, run, view };
}

/** Settles the target step's waiting call with `output`, and lets the pipeline move on. */
async function settle(target: ControlledStep, output: JsonObject): Promise<void> {
  await flush();
  target.last.result.resolve(output);
  await flush();
}

/** The target step answers a follow-up with a revision, publishing one partial first. */
async function revise(target: ControlledStep, text: string, note: string | null = null): Promise<void> {
  await flush();
  target.last.context.progress({ kind: "revision", output: { text: text.slice(0, 1) } });
  target.last.result.resolve({ kind: "revision", output: { text }, note });
  await flush();
}

const state = (run: Run): FollowUpState => run.followUpState!;
const shown = (run: Run): unknown => run.current.state.steps.c?.output?.text;

describe("follow-up", () => {
  it("is refused for a tool without followUp, and changes nothing", async () => {
    const host = createFakeHost();
    const runtime = createRuntime({ host, ai: new FakeAi(), coreSteps: { "core/echo": { name: "echo", run: (i) => i } } });
    const view = new RecordingView();
    const run = runtime.start(resolved(), textInput, { view });
    view.send({ type: "ready" });
    await run.done;
    expect(() => run.followUp("shorter")).toThrow(/declares no followUp/);
    expect(() => run.undoFollowUp()).toThrow(/declares no followUp/);
    view.send({ type: "follow-up", instruction: "shorter" });
    expect(host.warnings().some((w) => w.includes("Ignoring follow-up"))).toBe(true);
    expect(run.current).toBe(run);
    expect(run.followUpState).toBeNull();
    expect(view.lastSnapshot().followUp).toBeUndefined();
  });

  it("is refused without a run that ended done, and for an empty instruction", async () => {
    const { run, target, view, changes } = setup();
    await flush();
    expect(view.lastSnapshot().followUp).toEqual({ placeholder: "Ask or change", available: false, turns: [], pending: null, undoable: 0 });
    expect(changes).toHaveLength(1);
    expect(() => run.followUp("shorter")).toThrow(/no finished result/);
    target.last.result.reject(new Error("boom"));
    await run.done;
    expect(() => run.followUp("shorter")).toThrow(/no finished result/);
    run.rerun({});
    await settle(target, { text: "v0" });
    expect(state(run).available).toBe(true);
    expect(() => run.followUp("   ")).toThrow(/empty/);
    expect(() => run.followUp("x")).not.toThrow();
  });

  it("answers on the version shown: no new run, the answer streams into pending, then joins the turns", async () => {
    const { run, target, view, first, after } = setup();
    await settle(target, { text: "v0" });
    const before = run.state;
    run.followUp("  Why?  ");
    expect(state(run).pending).toEqual({ instruction: "Why?", status: "running", kind: null });
    await flush();
    expect(target.calls).toHaveLength(2);
    expect(target.last.input).toEqual(target.calls[0]!.input);
    expect(target.last.context.followUp).toEqual({ instruction: "Why?", current: { text: "v0" }, original: { text: "v0" }, turns: [] });
    target.last.context.progress({ kind: "answer", text: "Bec" });
    expect(view.lastSnapshot().followUp?.pending).toEqual({ instruction: "Why?", status: "running", kind: "answer", text: "Bec" });
    expect(view.lastSnapshot().state).toEqual(before);
    target.last.result.resolve({ kind: "answer", text: "Because." });
    await flush();
    expect(run.current).toBe(run);
    expect(run.state).toEqual(before);
    expect(state(run)).toEqual({
      placeholder: "Ask or change",
      available: true,
      turns: [{ kind: "answer", instruction: "Why?", text: "Because." }],
      pending: null,
      undoable: 0,
    });
    expect([first.runs, after.runs]).toEqual([1, 1]);
    run.followUp("And?");
    await flush();
    expect(target.last.context.followUp?.turns).toEqual([{ kind: "answer", instruction: "Why?", text: "Because." }]);
  });

  it("shows a revision as a new run from its first partial: earlier steps carried, the step running, later steps run again", async () => {
    const { run, target, first, after, view, changes } = setup();
    await settle(target, { text: "v0" });
    const base = run.current;
    run.followUp("shorter");
    await flush();
    expect(run.current).toBe(base);
    target.last.context.progress({ kind: "revision", output: { text: "v" } });
    const turn = run.current;
    expect(turn).not.toBe(base);
    expect(turn.runId).toBe("r2");
    expect(turn.state.steps).toEqual({ a: base.state.steps.a, t: { status: "running", output: { text: "v" } }, c: { status: "pending" } });
    expect(turn.state.params).toEqual(base.state.params);
    expect(state(run).pending).toEqual({ instruction: "shorter", status: "running", kind: "revision" });
    expect(view.lastSnapshot().state.runId).toBe("r2");
    expect(base.state.status).toBe("done");
    target.last.result.resolve({ kind: "revision", output: { text: "v1" }, note: "Shorter now." });
    const final = await turn.done;
    expect(final.status).toBe("done");
    expect(final.steps.t).toEqual({ status: "done", output: { text: "v1" } });
    expect(final.steps.c).toEqual({ status: "done", output: { text: "V1" } });
    expect([first.runs, after.runs]).toEqual([1, 2]);
    expect(state(run)).toEqual({
      placeholder: "Ask or change",
      available: true,
      turns: [{ kind: "revision", instruction: "shorter", note: "Shorter now." }],
      pending: null,
      undoable: 1,
    });
    expect(view.lastSnapshot().props.text).toBe("V1");
    expect(changes.at(-1)?.undoable).toBe(1);

    // The next follow-up builds on the new version and sees the revision with its output.
    run.followUp("Why?");
    await flush();
    expect(target.last.context.followUp).toEqual({
      instruction: "Why?",
      current: { text: "v1" },
      original: { text: "v0" },
      turns: [{ kind: "revision", instruction: "shorter", output: { text: "v1" }, note: "Shorter now.", undone: false }],
    });
  });

  it("opens the revision's run when the step returns it without partials", async () => {
    const { run, target } = setup();
    await settle(target, { text: "v0" });
    run.followUp("shorter");
    await settle(target, { kind: "revision", output: { text: "v1" } });
    expect(run.current.runId).toBe("r2");
    expect(shown(run)).toBe("V1");
    expect(state(run).turns).toEqual([{ kind: "revision", instruction: "shorter", note: null }]);
  });

  it("keeps a mixed conversation in order", async () => {
    const { run, target } = setup();
    await settle(target, { text: "v0" });
    run.followUp("Why?");
    await settle(target, { kind: "answer", text: "Because." });
    run.followUp("shorter");
    await revise(target, "v1", "Done.");
    run.followUp("And now?");
    await settle(target, { kind: "answer", text: "Fine." });
    expect(state(run).turns).toEqual([
      { kind: "answer", instruction: "Why?", text: "Because." },
      { kind: "revision", instruction: "shorter", note: "Done." },
      { kind: "answer", instruction: "And now?", text: "Fine." },
    ]);
    expect(run.current.runId).toBe("r2");
  });

  it("leaves the versions alone when a revision fails, in its step or a later one, and builds the next follow-up on the last good version", async () => {
    const { run, target, after } = setup();
    await settle(target, { text: "v0" });
    run.followUp("shorter");
    await flush();
    target.last.context.progress({ kind: "revision", output: { text: "v" } });
    target.last.result.reject(new TooleryError({ code: "rate_limit", message: "slow down" }));
    const failed = await run.current.done;
    expect(failed.status).toBe("error");
    expect(failed.steps.t).toEqual({ status: "error", error: { code: "rate_limit", message: "slow down", step: "t" }, output: { text: "v" } });
    expect(state(run)).toMatchObject({
      turns: [],
      undoable: 1,
      pending: { instruction: "shorter", status: "error", kind: "revision", error: { code: "rate_limit", step: "t" } },
    });

    after.fail = true;
    run.followUp("in French");
    expect(run.current.runId).toBe("r1");
    await revise(target, "v1");
    expect((await run.current.done).status).toBe("error");
    expect(run.current.state.steps.c?.status).toBe("error");
    expect(state(run).turns).toEqual([]);

    after.fail = false;
    run.followUp("in German");
    await flush();
    expect(target.last.context.followUp?.current).toEqual({ text: "v0" });
    expect(target.last.context.followUp?.turns).toEqual([]);
  });

  it("refuses a result of the wrong shape with step_failed", async () => {
    const { run, target } = setup();
    await settle(target, { text: "v0" });
    run.followUp("x");
    await settle(target, { text: "plain output" });
    expect(state(run).pending).toMatchObject({ status: "error", error: { code: "step_failed", step: "t" } });
    run.followUp("y");
    await flush();
    target.last.context.progress({ kind: "revision", output: { text: "a" } });
    target.last.result.resolve({ kind: "answer", text: "b" });
    expect((await run.current.done).status).toBe("error");
    expect(state(run).pending?.error?.message).toMatch(/published a revision, then answered/);
  });

  it("stops a follow-up on cancel, whichever kind, and keeps the version's on handlers working", async () => {
    const { run, target, view } = setup({ on: { explain: [{ id: "x", use: "core/first", with: { text: "$event.q" } }] } });
    await settle(target, { text: "v0" });
    run.followUp("Why?");
    await flush();
    target.last.context.progress({ kind: "answer", text: "Bec" });
    view.send({ type: "cancel" });
    expect(target.last.context.cancel.cancelled).toBe(true);
    expect(state(run).pending).toEqual({ instruction: "Why?", status: "error", kind: "answer", text: "Bec", error: { code: "cancelled", message: "Cancelled" } });
    view.send({ type: "emit", requestId: "e1", event: "explain", payload: { q: "hi" } });
    await flush();
    expect(view.results("e1")).toEqual([{ type: "result", requestId: "e1", ok: true, value: { text: "hi", ran: "first" } }]);

    run.followUp("shorter");
    await flush();
    target.last.context.progress({ kind: "revision", output: { text: "v" } });
    const turn = run.current;
    run.current.cancel();
    expect((await turn.done).status).toBe("cancelled");
    expect(state(run)).toMatchObject({ turns: [], undoable: 1, pending: { instruction: "shorter", kind: "revision", error: { code: "cancelled" } } });

    // With no follow-up in flight, a cancel on the finished run still stops its handlers, as before.
    run.undoFollowUp();
    view.send({ type: "cancel" });
    view.send({ type: "emit", requestId: "e2", event: "explain", payload: { q: "again" } });
    await flush();
    expect(view.results("e2")).toMatchObject([{ ok: false, error: { code: "cancelled" } }]);
  });

  it("replaces a follow-up in flight with a new one, whichever kind", async () => {
    const { run, target } = setup();
    await settle(target, { text: "v0" });
    run.followUp("one");
    await flush();
    const one = target.last;
    run.followUp("two");
    expect(one.context.cancel.cancelled).toBe(true);
    await flush();
    target.last.context.progress({ kind: "revision", output: { text: "v" } });
    const revision = run.current;
    expect(revision.runId).toBe("r2");
    run.followUp("three?");
    expect((await revision.done).status).toBe("cancelled");
    expect(run.current.runId).toBe("r1");
    one.result.resolve({ kind: "answer", text: "late" });
    await settle(target, { kind: "answer", text: "three answered" });
    expect(state(run)).toMatchObject({ turns: [{ kind: "answer", instruction: "three?", text: "three answered" }], pending: null, undoable: 0 });
  });

  it("undoes one to five revisions, the restored version with its run id and state, and refuses beyond", async () => {
    const { run, target, view } = setup();
    await settle(target, { text: "v0" });
    const versions = [run.current];
    for (let i = 1; i <= 6; i++) {
      run.followUp(`change ${i}`);
      await revise(target, `v${i}`);
      versions.push(run.current);
    }
    expect(MAX_UNDO).toBe(5);
    expect(state(run).undoable).toBe(5);
    for (let back = 1; back <= 5; back++) {
      run.undoFollowUp();
      expect(run.current).toBe(versions[6 - back]);
      expect(view.lastSnapshot().state.runId).toBe(versions[6 - back]!.runId);
      expect(shown(run)).toBe(`V${6 - back}`);
      expect(state(run).undoable).toBe(5 - back);
    }
    // The first result was the sixth-oldest version: dropped.
    expect(() => run.undoFollowUp()).toThrow(/nothing to undo/);
    expect(run.current).toBe(versions[1]);
    expect(state(run).turns.map((turn) => (turn.kind === "revision" ? Boolean(turn.undone) : null))).toEqual([false, true, true, true, true, true]);
    expect(state(run).turns).toHaveLength(6);
  });

  it("refuses undo while a follow-up is in flight, and undoes a failed or stopped revision without using a step", async () => {
    const { run, target } = setup();
    await settle(target, { text: "v0" });
    expect(() => run.undoFollowUp()).toThrow(/nothing to undo/);
    run.followUp("shorter");
    await revise(target, "v1");
    run.followUp("Why?");
    await flush();
    expect(() => run.undoFollowUp()).toThrow(/in progress/);
    await settle(target, { kind: "answer", text: "Because." });

    run.followUp("longer");
    await flush();
    target.last.context.progress({ kind: "revision", output: { text: "v" } });
    target.last.result.reject(new Error("bad"));
    await flush();
    expect(run.current.runId).toBe("r3");
    expect(state(run).undoable).toBe(2);
    run.undoFollowUp();
    expect(run.current.runId).toBe("r2");
    expect(state(run)).toMatchObject({ undoable: 1, pending: null });
    run.undoFollowUp();
    expect(run.current.runId).toBe("r1");
    expect(state(run).undoable).toBe(0);
  });

  it("makes a restored version fully usable: its on handlers and further follow-ups work", async () => {
    const { run, target, view } = setup({ on: { explain: [{ id: "x", use: "core/first", with: { text: "$event.q" } }] } });
    await settle(target, { text: "v0" });
    run.followUp("shorter");
    await revise(target, "v1");
    run.undoFollowUp();
    expect(run.current.runId).toBe("r1");
    view.send({ type: "emit", requestId: "e1", event: "explain", payload: { q: "hi" } });
    await flush();
    expect(view.results("e1")).toEqual([{ type: "result", requestId: "e1", ok: true, value: { text: "hi", ran: "first" } }]);
    run.followUp("longer");
    await flush();
    expect(target.last.context.followUp).toEqual({
      instruction: "longer",
      current: { text: "v0" },
      original: { text: "v0" },
      turns: [{ kind: "revision", instruction: "shorter", output: { text: "v1" }, note: null, undone: true }],
    });
    target.last.context.progress({ kind: "revision", output: { text: "v" } });
    target.last.result.resolve({ kind: "revision", output: { text: "v2" } });
    await run.current.done;
    expect(shown(run)).toBe("V2");
    expect(state(run).undoable).toBe(1);
    run.undoFollowUp();
    expect(shown(run)).toBe("V0");
  });

  it("repeats a failed revision on rerun({}), and starts over on any other rerun", async () => {
    const { run, target } = setup();
    await settle(target, { text: "v0" });
    run.followUp("shorter");
    await flush();
    target.last.context.progress({ kind: "revision", output: { text: "v" } });
    target.last.result.reject(new Error("bad"));
    await flush();
    run.rerun({});
    await flush();
    expect(target.last.context.followUp?.instruction).toBe("shorter");
    await revise(target, "v1");
    expect(state(run).undoable).toBe(1);

    run.rerun({});
    expect(state(run)).toMatchObject({ available: false, turns: [], undoable: 0, pending: null });
    await flush();
    expect(target.last.context.followUp).toBeUndefined();
    await settle(target, { text: "w0" });
    run.followUp("Why?");
    await settle(target, { kind: "answer", text: "x" });
    run.rerun({ params: { limit: 5 } });
    expect(state(run)).toMatchObject({ available: false, turns: [] });
  });

  it("sends streamed parts of an answer through the throttle, and starts and ends at once", async () => {
    const { run, target, view, host } = setup({}, 40);
    await settle(target, { text: "v0" });
    host.timers.advance(100);
    run.followUp("q");
    const started = view.snapshots().length;
    expect(view.lastSnapshot().followUp?.pending?.status).toBe("running");
    await flush();
    target.last.context.progress({ kind: "answer", text: "a" });
    expect(view.snapshots().length).toBe(started + 1);
    target.last.context.progress({ kind: "answer", text: "ab" });
    target.last.context.progress({ kind: "answer", text: "abc" });
    expect(view.snapshots().length).toBe(started + 1);
    host.timers.advance(40);
    expect(view.lastSnapshot().followUp?.pending?.text).toBe("abc");
    target.last.result.resolve({ kind: "answer", text: "abcd" });
    await flush();
    expect(view.lastSnapshot().followUp?.turns).toEqual([{ kind: "answer", instruction: "q", text: "abcd" }]);
  });

  it("tells the host when the input field's state changes, not for streamed text", async () => {
    const { run, target, changes } = setup();
    await settle(target, { text: "v0" });
    run.followUp("Why?");
    await flush();
    target.last.context.progress({ kind: "answer", text: "a" });
    target.last.context.progress({ kind: "answer", text: "ab" });
    await settle(target, { kind: "answer", text: "abc" });
    run.followUp("shorter");
    await revise(target, "v1");
    run.undoFollowUp();
    expect(changes.map((c) => [c.available, c.turns.length, c.pending?.kind ?? null, c.pending?.status ?? null, c.undoable])).toEqual([
      [false, 0, null, null, 0],
      [true, 0, null, null, 0],
      [true, 0, null, "running", 0],
      [true, 0, "answer", "running", 0],
      [true, 1, null, null, 0],
      [true, 1, null, "running", 0],
      [true, 1, "revision", "running", 0],
      [true, 2, null, null, 1],
      [true, 2, null, null, 0],
    ]);
  });
});

describe("core/llm on a follow-up, through the runtime", () => {
  function llmTool(reply: (request: { messages: unknown[] }) => string) {
    const host = createFakeHost();
    const ai = new FakeAi();
    ai.handler = (request) => ({ text: reply(request), finishReason: "stop", provider: "p", model: "m" });
    const runtime = createRuntime({ host, ai, coreSteps: { "core/llm": llmStep }, snapshotIntervalMs: 0 });
    const tool = resolved({
      steps: [{ id: "answer", use: "core/llm", with: { system: "Be brief.", prompt: "$input.text", maxTokens: 50, temperature: 0.3 } }],
      view: { use: "core/markdown", with: { text: "$steps.answer.text" } },
      followUp: { step: "answer" },
    });
    return { ai, run: runtime.start(tool, textInput) };
  }

  it("answers a question and revises on request, with the follow-up request", async () => {
    const { ai, run } = llmTool((request) =>
      request.messages.length === 1 ? "Hi." : request.messages.length === 3 ? "A greeting." : "<revised_result>\nHello there.\n</revised_result>\nLonger.",
    );
    await run.done;
    run.followUp("What is it?");
    await flush();
    expect(run.followUpState?.turns).toEqual([{ kind: "answer", instruction: "What is it?", text: "A greeting." }]);
    expect(ai.requests[1]).toEqual({
      system: `Be brief.\n\n${FOLLOW_UP_NOTE}`,
      messages: [
        { role: "user", content: "hello" },
        { role: "assistant", content: "Hi." },
        { role: "user", content: "What is it?" },
      ],
      temperature: 0.3,
    });
    run.followUp("longer");
    await flush();
    const final = await run.current.done;
    expect(final.steps.answer?.output).toEqual({ text: "Hello there.", reasoning: null, finishReason: "stop" });
    expect(run.followUpState?.turns.at(-1)).toEqual({ kind: "revision", instruction: "longer", note: "Longer." });
    expect(ai.requests[2]?.messages.at(-1)).toEqual({ role: "user", content: "longer" });
  });
});
