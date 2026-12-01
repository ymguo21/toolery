import { describe, expect, it } from "vitest";
import {
  REVISE_FRAME as PROTOCOL_REVISE_FRAME,
  TooleryError,
  createCancelSource,
  reviseRequest as protocolReviseRequest,
  type FollowUpState,
  type JsonObject,
  type StepContext,
  type StepDefinition,
  type ToolManifest,
} from "@toolery/protocol";
import { REVISE_FRAME, THREAD_NOTE, createRuntime, llmStep, reviseRequest, parseViewMessage, validateManifest, type CoreStepTable, type Run } from "../src/index.ts";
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

  it("accepts a step of the main list, both modes, with and without a placeholder", () => {
    expect(issues(manifest({ steps, followUp: { step: "t", mode: "revise", placeholder: { en: "Change it", "zh-Hans": "修改" } } }))).toEqual([]);
    expect(issues(manifest({ steps, followUp: { step: "a", mode: "thread" } }))).toEqual([]);
    expect(issues(manifest({ steps, followUp: { step: "t", mode: "thread", placeholder: "Ask" } }))).toEqual([]);
  });

  it("rejects unknown keys, a missing or foreign step, other modes and a bad placeholder", () => {
    const on = { explain: [{ id: "h", use: "core/echo" }] };
    expect(issues(manifest({ steps, followUp: { step: "t", mode: "revise", stepp: "t" } as never }))).toEqual([
      { path: "followUp.stepp", message: "unknown key (allowed: step, mode, placeholder)" },
    ]);
    expect(issues(manifest({ steps, on, followUp: { step: "h", mode: "thread" } })).map((i) => i.path)).toEqual(["followUp.step"]);
    expect(issues(manifest({ steps, followUp: { step: "nope", mode: "thread" } }))[0]!.message).toBe('"nope" is not the id of a step in "steps"');
    expect(issues(manifest({ steps, followUp: { mode: "thread" } as never })).map((i) => i.path)).toEqual(["followUp.step"]);
    expect(issues(manifest({ steps, followUp: { step: "t", mode: "chat" } as never }))).toEqual([
      { path: "followUp.mode", message: 'expected "revise" or "thread", got "chat"' },
    ]);
    expect(issues(manifest({ steps, followUp: { step: "t", mode: "thread", placeholder: "" } })).map((i) => i.path)).toEqual(["followUp.placeholder"]);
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

function setup(mode: "revise" | "thread", overrides: Partial<ToolManifest> = {}, intervalMs = 0) {
  const host = createFakeHost();
  const changes: FollowUpState[] = [];
  host.followUpChanged = (state) => changes.push(state);
  const ai = new FakeAi();
  const first = counting("first");
  const target = new ControlledStep();
  const after: StepDefinition & { runs: number } = {
    name: "after",
    runs: 0,
    run(input) {
      after.runs++;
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
      ...(mode === "revise" ? [{ id: "c", use: "core/after", with: { text: "$steps.t.text" } }] : []),
    ],
    params: { limit: { type: "number", default: 3 } },
    view: { use: "core/markdown", with: { text: mode === "revise" ? "$steps.c.text" : "$steps.t.text" } },
    followUp: { step: "t", mode, placeholder: { en: "Change it", "zh-Hans": "改一改" } },
    ...overrides,
  });
  const view = new RecordingView();
  const run = runtime.start(tool, textInput, { view });
  view.send({ type: "ready" });
  return { host, changes, ai, first, target, after, run, view };
}

/** Finishes the call of the target step that is waiting, and lets the pipeline move on. */
async function answer(target: ControlledStep, output: JsonObject): Promise<void> {
  await flush();
  target.last.result.resolve(output);
  await flush();
}

const followUp = (run: Run): FollowUpState => run.followUpState!;

describe("revise", () => {
  it("is refused for a tool without followUp, and changes nothing", async () => {
    const host = createFakeHost();
    const runtime = createRuntime({ host, ai: new FakeAi(), coreSteps: { "core/echo": { name: "echo", run: (i) => i } } });
    const view = new RecordingView();
    const run = runtime.start(resolved(), textInput, { view });
    view.send({ type: "ready" });
    await run.done;
    expect(() => run.followUp("shorter")).toThrow(TooleryError);
    expect(() => run.followUp("shorter")).toThrow(/declares no followUp/);
    view.send({ type: "follow-up", instruction: "shorter" });
    expect(host.warnings().some((w) => w.includes("Ignoring follow-up"))).toBe(true);
    expect(run.current).toBe(run);
    expect(run.followUpState).toBeNull();
    expect(view.lastSnapshot().followUp).toBeUndefined();
  });

  it("is refused without a run that ended done, and for an empty instruction", async () => {
    const { run, target, view, changes } = setup("revise");
    await flush();
    expect(view.lastSnapshot().followUp).toEqual({ mode: "revise", placeholder: "Change it", available: false, turns: [], pending: null });
    expect(changes).toHaveLength(1);
    expect(() => run.followUp("shorter")).toThrow(/no finished result/);
    target.last.result.reject(new Error("boom"));
    await run.done;
    expect(() => run.followUp("shorter")).toThrow(/no finished result/);
    try {
      run.followUp("x");
    } catch (error) {
      expect((error as TooleryError).info.code).toBe("bad_request");
    }
    run.rerun({});
    await answer(target, { text: "v0" });
    expect(followUp(run).available).toBe(true);
    expect(() => run.followUp("   ")).toThrow(/empty/);
    expect(run.current.state.status).toBe("done");
  });

  it("carries the steps before the target over, gives the target context.followUp and runs the later steps again", async () => {
    const { run, first, target, after, view, changes } = setup("revise");
    await answer(target, { text: "v0" });
    const base = run.current;
    expect(base.state.status).toBe("done");
    expect(changes.at(-1)).toMatchObject({ available: true, turns: [], pending: null });
    const baseInput = target.last.input;
    expect(target.last.context.followUp).toBeUndefined();

    run.followUp("  shorter  ");
    const turn = run.current;
    expect(turn).not.toBe(base);
    expect(turn.runId).toBe("r2");
    // At once, before any step runs: the earlier step is done with its old output.
    expect(turn.state.steps.a).toEqual(base.state.steps.a);
    expect(turn.state.steps.t).toEqual({ status: "pending" });
    expect(followUp(run)).toMatchObject({ available: true, turns: [], pending: { instruction: "shorter", status: "running" } });
    expect(view.lastSnapshot().state.runId).toBe("r2");
    expect(view.lastSnapshot().followUp?.pending).toEqual({ instruction: "shorter", status: "running" });
    await flush();
    expect(first.runs).toBe(1);
    expect(target.calls).toHaveLength(2);
    expect(target.last.input).toEqual(baseInput);
    expect(target.last.context.followUp).toEqual({ mode: "revise", instruction: "shorter", previous: { text: "v0" }, turns: [] });
    target.last.result.resolve({ text: "v1" });
    const final = await turn.done;
    expect(final.status).toBe("done");
    expect(after.runs).toBe(2);
    expect(final.steps.c).toEqual({ status: "done", output: { text: "V1" } });
    expect(followUp(run)).toEqual({ mode: "revise", placeholder: "Change it", available: true, turns: [{ instruction: "shorter", output: { text: "v1" } }], pending: null });
    expect(view.lastSnapshot().props.text).toBe("V1");

    // The next turn builds on the last version and sees the earlier turn.
    view.send({ type: "follow-up", instruction: "more formal" });
    await flush();
    expect(run.current.runId).toBe("r3");
    expect(target.last.context.followUp).toEqual({
      mode: "revise",
      instruction: "more formal",
      previous: { text: "v1" },
      turns: [{ instruction: "shorter", output: { text: "v1" } }],
    });
    target.last.result.resolve({ text: "v2" });
    await run.current.done;
    expect(followUp(run).turns.map((t) => t.instruction)).toEqual(["shorter", "more formal"]);
    expect(first.runs).toBe(1);
    // The host heard of each start and end, never of the same state twice.
    expect(changes.map((c) => [c.available, c.turns.length, c.pending?.status ?? null])).toEqual([
      [false, 0, null],
      [true, 0, null],
      [true, 0, "running"],
      [true, 1, null],
      [true, 1, "running"],
      [true, 2, null],
    ]);
  });

  it("runs a turn with the input and parameters of its base", async () => {
    const { run, target, host } = setup("revise");
    await answer(target, { text: "v0" });
    host.currentSettings = { ...host.currentSettings, toolParams: { demo: { limit: 9 } } };
    run.followUp("shorter");
    await flush();
    expect(run.current.state.params).toEqual({ limit: 3 });
    expect(target.last.input).toEqual({ source: "hello", limit: 3 });
  });

  it("repeats the turn on rerun({}), whether it finished, failed or was cancelled", async () => {
    const { run, target, view } = setup("revise");
    await answer(target, { text: "v0" });
    run.followUp("shorter");
    await answer(target, { text: "v1" });
    expect(followUp(run).turns).toHaveLength(1);

    // Finished: repeated from the same base, and taken out of the turns while it runs.
    run.rerun({});
    await flush();
    expect(target.last.context.followUp).toEqual({ mode: "revise", instruction: "shorter", previous: { text: "v0" }, turns: [] });
    expect(followUp(run)).toMatchObject({ turns: [], pending: { instruction: "shorter", status: "running" } });
    target.last.result.reject(new Error("bad"));
    await flush();
    expect(followUp(run)).toMatchObject({ turns: [], pending: { instruction: "shorter", status: "error", error: { code: "step_failed" } } });

    // Failed: the view's retry repeats it.
    view.send({ type: "rerun" });
    await flush();
    expect(target.last.context.followUp?.instruction).toBe("shorter");
    view.send({ type: "cancel" });
    await flush();
    expect(followUp(run).pending).toMatchObject({ status: "error", error: { code: "cancelled" } });

    // Cancelled: repeated too.
    run.rerun({});
    await answer(target, { text: "v1b" });
    expect(followUp(run)).toMatchObject({ turns: [{ instruction: "shorter", output: { text: "v1b" } }], pending: null });
  });

  it("starts over on rerun with text or params, and on rerun({}) of an ordinary run", async () => {
    const { run, target } = setup("revise");
    await answer(target, { text: "v0" });
    run.followUp("shorter");
    await answer(target, { text: "v1" });
    run.rerun({ params: { limit: 5 } });
    expect(followUp(run)).toMatchObject({ available: false, turns: [], pending: null });
    await flush();
    expect(target.last.context.followUp).toBeUndefined();
    target.last.result.resolve({ text: "w0" });
    await run.current.done;
    expect(followUp(run)).toMatchObject({ available: true, turns: [] });

    run.followUp("shorter");
    await answer(target, { text: "w1" });
    run.rerun({ text: "new text" });
    expect(followUp(run).turns).toEqual([]);
    await answer(target, { text: "x0" });
    run.rerun({});
    expect(followUp(run)).toMatchObject({ available: false, turns: [] });
    await flush();
    expect(target.last.context.followUp).toBeUndefined();
  });

  it("leaves the turns untouched when a turn fails, and builds the next one on the last good version", async () => {
    const { run, target } = setup("revise");
    await answer(target, { text: "v0" });
    run.followUp("shorter");
    await answer(target, { text: "v1" });
    run.followUp("in French");
    await flush();
    target.last.result.reject(new TooleryError({ code: "rate_limit", message: "slow down" }));
    const failed = await run.current.done;
    expect(failed.status).toBe("error");
    expect(followUp(run)).toEqual({
      mode: "revise",
      placeholder: "Change it",
      available: true,
      turns: [{ instruction: "shorter", output: { text: "v1" } }],
      pending: { instruction: "in French", status: "error", error: { code: "rate_limit", message: "slow down", step: "t" } },
    });
    run.followUp("in German");
    await flush();
    expect(target.last.context.followUp).toMatchObject({ previous: { text: "v1" }, turns: [{ instruction: "shorter" }] });
    expect(followUp(run).pending).toEqual({ instruction: "in German", status: "running" });
  });

  it("cancels a turn mid-way, and a new follow-up replaces one still running", async () => {
    const { run, target, view } = setup("revise");
    await answer(target, { text: "v0" });
    run.followUp("shorter");
    await flush();
    const first = target.last;
    first.context.progress({ text: "sho" });
    expect(run.current.state.steps.t).toEqual({ status: "running", output: { text: "sho" } });
    run.followUp("longer");
    expect(first.context.cancel.cancelled).toBe(true);
    await flush();
    expect(target.last.context.followUp?.instruction).toBe("longer");
    expect(target.last.context.followUp?.previous).toEqual({ text: "v0" });
    view.send({ type: "cancel" });
    const state = await run.current.done;
    expect(state.status).toBe("cancelled");
    expect(followUp(run)).toMatchObject({ available: true, turns: [], pending: { instruction: "longer", status: "error", error: { code: "cancelled" } } });
  });
});

describe("thread", () => {
  it("answers on the finished run: state and run id stay, the answer streams into pending, then into turns", async () => {
    const { run, target, view, changes, first } = setup("thread");
    await answer(target, { text: "Result" });
    const before = run.state;
    const mainInput = target.last.input;
    const snapshotsBefore = view.snapshots().length;

    run.followUp("Why?");
    expect(run.current).toBe(run);
    expect(followUp(run).pending).toEqual({ instruction: "Why?", status: "running" });
    await flush();
    expect(target.calls).toHaveLength(2);
    expect(first.runs).toBe(1);
    expect(target.last.input).toEqual(mainInput);
    expect(target.last.context.followUp).toEqual({ mode: "thread", instruction: "Why?", previous: { text: "Result" }, turns: [] });
    target.last.context.progress({ text: "Bec" });
    expect(view.lastSnapshot().followUp?.pending).toEqual({ instruction: "Why?", status: "running", output: { text: "Bec" } });
    expect(view.lastSnapshot().state).toEqual(before);
    target.last.result.resolve({ text: "Because." });
    await flush();
    expect(run.state).toEqual(before);
    expect(run.state.runId).toBe("r1");
    expect(followUp(run)).toEqual({ mode: "thread", placeholder: "Change it", available: true, turns: [{ instruction: "Why?", output: { text: "Because." } }], pending: null });
    expect(view.snapshots().length).toBeGreaterThan(snapshotsBefore);
    // The streamed part did not reach the host's callback.
    expect(changes.map((c) => c.pending?.output ?? null)).toEqual([null, null, null, null]);

    run.followUp("And then?");
    await flush();
    expect(target.last.context.followUp?.turns).toEqual([{ instruction: "Why?", output: { text: "Because." } }]);
  });

  it("cancels the answer in flight when a second question comes", async () => {
    const { run, target } = setup("thread");
    await answer(target, { text: "Result" });
    run.followUp("one");
    await flush();
    const one = target.last;
    run.followUp("two");
    expect(one.context.cancel.cancelled).toBe(true);
    await flush();
    const two = target.last;
    expect(two).not.toBe(one);
    one.result.resolve({ text: "late" });
    await flush();
    expect(followUp(run)).toMatchObject({ turns: [], pending: { instruction: "two", status: "running" } });
    two.result.resolve({ text: "answer two" });
    await flush();
    expect(followUp(run)).toMatchObject({ turns: [{ instruction: "two", output: { text: "answer two" } }], pending: null });
  });

  it("keeps a failed answer as pending with its error, until the next follow-up or a rerun", async () => {
    const { run, target } = setup("thread");
    await answer(target, { text: "Result" });
    run.followUp("one");
    await flush();
    target.last.context.progress({ text: "par" });
    target.last.result.reject(new TooleryError({ code: "network", message: "offline" }));
    await flush();
    expect(followUp(run)).toMatchObject({
      available: true,
      turns: [],
      pending: { instruction: "one", status: "error", output: { text: "par" }, error: { code: "network", step: "t" } },
    });
    expect(run.state.status).toBe("done");
    run.followUp("two");
    expect(followUp(run).pending).toEqual({ instruction: "two", status: "running" });
    await answer(target, { text: "ok" });
    run.followUp("three");
    await flush();
    target.last.result.reject(new Error("x"));
    await flush();
    expect(followUp(run).pending?.status).toBe("error");
    run.rerun({});
    expect(followUp(run)).toMatchObject({ available: false, turns: [], pending: null });
  });

  it("stops an answer on the view's cancel and on the host's cancel, and answers again afterwards", async () => {
    const { run, target, view } = setup("thread");
    await answer(target, { text: "Result" });
    run.followUp("one");
    await flush();
    const one = target.last;
    view.send({ type: "cancel" });
    expect(one.context.cancel.cancelled).toBe(true);
    expect(followUp(run).pending).toMatchObject({ instruction: "one", status: "error", error: { code: "cancelled" } });
    expect(run.state.status).toBe("done");
    one.result.resolve({ text: "late" });
    await flush();
    expect(followUp(run).turns).toEqual([]);

    run.followUp("two");
    await flush();
    expect(target.last.context.cancel.cancelled).toBe(false);
    run.current.cancel();
    expect(followUp(run).pending).toMatchObject({ instruction: "two", error: { code: "cancelled" } });
    run.followUp("three");
    await answer(target, { text: "three answered" });
    expect(followUp(run).turns).toEqual([{ instruction: "three", output: { text: "three answered" } }]);
  });

  it("stops only the answer: the run's on handlers and later questions keep working", async () => {
    const { run, target, view } = setup("thread", { on: { explain: [{ id: "x", use: "core/first", with: { text: "$event.q" } }] } });
    await answer(target, { text: "Result" });
    run.followUp("one");
    await flush();
    target.last.context.progress({ text: "par" });
    view.send({ type: "cancel" });
    expect(followUp(run).pending).toMatchObject({ instruction: "one", status: "error", error: { code: "cancelled" } });

    view.send({ type: "emit", requestId: "e1", event: "explain", payload: { q: "hi" } });
    await flush();
    expect(view.results("e1")).toEqual([{ type: "result", requestId: "e1", ok: true, value: { text: "hi", ran: "first" } }]);

    run.followUp("two");
    await flush();
    expect(target.last.context.cancel.cancelled).toBe(false);
    target.last.result.resolve({ text: "answer two" });
    await flush();
    expect(followUp(run)).toMatchObject({ turns: [{ instruction: "two", output: { text: "answer two" } }], pending: null });

    // With no answer in flight, a cancel on the finished run still stops its handlers, as before.
    view.send({ type: "cancel" });
    view.send({ type: "emit", requestId: "e2", event: "explain", payload: { q: "again" } });
    await flush();
    expect(view.results("e2")).toMatchObject([{ ok: false, error: { code: "cancelled" } }]);
  });

  it("clears the conversation on any rerun and cancels the answer in flight", async () => {
    const { run, target } = setup("thread");
    await answer(target, { text: "Result" });
    run.followUp("one");
    await answer(target, { text: "a1" });
    run.followUp("two");
    await flush();
    const two = target.last;
    run.rerun({ params: { limit: 1 } });
    expect(two.context.cancel.cancelled).toBe(true);
    expect(followUp(run)).toMatchObject({ available: false, turns: [], pending: null });
    await answer(target, { text: "Result 2" });
    expect(followUp(run)).toMatchObject({ available: true, turns: [] });
  });

  it("sends streamed parts of an answer through the throttle, and its start and end at once", async () => {
    const { run, target, view, host } = setup("thread", {}, 40);
    await answer(target, { text: "Result" });
    host.timers.advance(100);
    run.followUp("q");
    const started = view.snapshots().length;
    expect(view.lastSnapshot().followUp?.pending?.status).toBe("running");
    await flush();
    target.last.context.progress({ text: "a" });
    target.last.context.progress({ text: "ab" });
    expect(view.snapshots().length).toBe(started);
    host.timers.advance(40);
    expect(view.snapshots().length).toBe(started + 1);
    expect(view.lastSnapshot().followUp?.pending?.output).toEqual({ text: "ab" });
    target.last.result.resolve({ text: "abc" });
    await flush();
    expect(view.lastSnapshot().followUp?.turns).toEqual([{ instruction: "q", output: { text: "abc" } }]);
  });

  it("keeps the error of a step that refuses to answer, without touching the run", async () => {
    const { run, target } = setup("thread");
    await answer(target, { text: "Result" });
    run.followUp("q");
    await flush();
    target.last.result.reject(new TooleryError({ code: "unsupported_input", message: "no follow-ups here" }));
    await flush();
    expect(followUp(run).pending?.error).toEqual({ code: "unsupported_input", message: "no follow-ups here", step: "t" });
    expect(run.state.status).toBe("done");
  });
});

// ───────────── core/llm ─────────────

function llmContext(ai: FakeAi, followUp?: StepContext["followUp"]): StepContext {
  return {
    host: { ai, log: () => {}, now: () => 0 },
    cancel: createCancelSource().token,
    params: {},
    input: textInput,
    settings: { languages: { primary: "en", secondary: "fr" }, locale: "en" },
    readText: async () => "",
    progress: () => {},
    ...(followUp ? { followUp } : {}),
  };
}

const image = { id: "i1", mime: "image/png", width: 3, height: 4 };
const options = { system: "Translate.", prompt: "Translate {{text}}", vars: { text: "Hallo" }, image, temperature: 0.2, maxTokens: 100, responseFormat: "json" };
const prompt = { role: "user", content: [{ type: "image", image }, { type: "text", text: "Translate Hallo" }] };

describe("core/llm on a follow-up", () => {
  it("revise: the prompt, the current version and one request, whatever the number of turns", async () => {
    const ai = new FakeAi();
    ai.handler = () => ({ text: "Hi.", finishReason: "stop", provider: "p", model: "m" });
    const output = await llmStep.run(options, llmContext(ai, { mode: "revise", instruction: "shorter", previous: { text: "Hello there." }, turns: [] }));
    expect(output).toEqual({ text: "Hi.", reasoning: null, finishReason: "stop" });
    expect(ai.requests[0]).toEqual({
      system: "Translate.",
      messages: [
        prompt,
        { role: "assistant", content: "Hello there." },
        { role: "user", content: `${REVISE_FRAME}\n\nRequest: shorter` },
      ],
      temperature: 0.2,
      maxTokens: 100,
      responseFormat: "json",
    });

    const turns = [
      { instruction: "shorter", output: { text: "Hi." } },
      { instruction: "informal", output: { text: "Hey." } },
    ];
    await llmStep.run(options, llmContext(ai, { mode: "revise", instruction: "add a name", previous: { text: "Hey." }, turns }));
    expect(ai.requests[1]!.messages).toEqual([
      prompt,
      { role: "assistant", content: "Hey." },
      {
        role: "user",
        content:
          `${REVISE_FRAME}\n\n` +
          "Earlier requests, oldest first. They still apply, but where requests conflict the later one wins, and the new request below wins over all of them:\n" +
          "1. shorter\n2. informal\n\nRequest: add a name",
      },
    ]);
    expect(REVISE_FRAME).toBe(
      "Revise your previous reply as requested below. Change only what the request calls for and keep everything else as it is. Reply with the complete revised result, in exactly the same format as your previous reply, with no explanation or commentary.",
    );
  });

  it("takes the revise request from the protocol package, where a tool's own step can reach it", () => {
    expect(reviseRequest).toBe(protocolReviseRequest);
    expect(REVISE_FRAME).toBe(PROTOCOL_REVISE_FRAME);
    expect(reviseRequest({ instruction: "shorter", turns: [] })).toBe(`${REVISE_FRAME}\n\nRequest: shorter`);
  });

  it("thread: the whole conversation, the note after the tool's system prompt, without maxTokens and responseFormat", async () => {
    const ai = new FakeAi();
    ai.handler = () => ({ text: "Because.", finishReason: "stop", provider: "p", model: "m" });
    const turns = [{ instruction: "Why?", output: { text: "Grammar." } }];
    await llmStep.run(options, llmContext(ai, { mode: "thread", instruction: "Sure?", previous: { text: "Hello." }, turns }));
    expect(ai.requests[0]).toEqual({
      system: `Translate.\n\n${THREAD_NOTE}`,
      messages: [
        prompt,
        { role: "assistant", content: "Hello." },
        { role: "user", content: "Why?" },
        { role: "assistant", content: "Grammar." },
        { role: "user", content: "Sure?" },
      ],
      temperature: 0.2,
    });
    await llmStep.run({ prompt: "Q" }, llmContext(ai, { mode: "thread", instruction: "Why?", previous: { text: "A" }, turns: [] }));
    expect(ai.requests[1]).toEqual({
      system: THREAD_NOTE,
      messages: [
        { role: "user", content: "Q" },
        { role: "assistant", content: "A" },
        { role: "user", content: "Why?" },
      ],
    });
    expect(THREAD_NOTE).toBe(
      "You completed the task above for the user; your result is the first reply in this conversation. The user now asks follow-up questions about it. Answer them directly and concisely, using Markdown where it helps. Formatting rules given for the task's result do not apply to these answers.",
    );
  });

  it("fails with step_failed when the previous result or an earlier answer has no text", async () => {
    const ai = new FakeAi();
    const fail = async (followUp: StepContext["followUp"]): Promise<TooleryError> => {
      try {
        await llmStep.run({ prompt: "Q" }, llmContext(ai, followUp));
      } catch (error) {
        return error as TooleryError;
      }
      throw new Error("expected a failure");
    };
    const empty = await fail({ mode: "revise", instruction: "x", previous: { text: " " }, turns: [] });
    expect(empty.info.code).toBe("step_failed");
    expect(empty.info.message).toBe('core/llm: a follow-up needs the text of the previous result, but its "text" is empty');
    const missing = await fail({ mode: "thread", instruction: "x", previous: { other: 1 }, turns: [] });
    expect(missing.info.message).toContain('its "text" is undefined');
    const turn = await fail({ mode: "thread", instruction: "x", previous: { text: "A" }, turns: [{ instruction: "q", output: { text: 5 } }] });
    expect(turn.info.message).toContain("answer 1");
    expect(ai.requests).toEqual([]);
  });

  it("runs as the follow-up step of a pipeline, through the runtime", async () => {
    const host = createFakeHost();
    const ai = new FakeAi();
    ai.handler = (request) => ({ text: `reply ${request.messages.length}`, finishReason: "stop", provider: "p", model: "m" });
    const runtime = createRuntime({ host, ai, coreSteps: { "core/llm": llmStep }, snapshotIntervalMs: 0 });
    const tool = resolved({
      steps: [{ id: "answer", use: "core/llm", with: { prompt: "$input.text", maxTokens: 50 } }],
      view: { use: "core/markdown", with: { text: "$steps.answer.text" } },
      followUp: { step: "answer", mode: "thread" },
    });
    const run = runtime.start(tool, textInput);
    await run.done;
    run.followUp("Why?");
    await flush();
    expect(run.followUpState?.turns).toEqual([{ instruction: "Why?", output: { text: "reply 3", reasoning: null, finishReason: "stop" } }]);
    expect(ai.requests[1]).toEqual({
      system: THREAD_NOTE,
      messages: [
        { role: "user", content: "hello" },
        { role: "assistant", content: "reply 1" },
        { role: "user", content: "Why?" },
      ],
    });
  });
});
