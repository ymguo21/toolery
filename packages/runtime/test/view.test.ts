import { describe, expect, it } from "vitest";
import { TooleryError, type HostSettings, type ToolManifest } from "@toolery/protocol";
import { createRuntime, type CoreStepTable } from "../src/index.ts";
import {
  ControlledStep,
  FakeAi,
  RecordingView,
  createFakeHost,
  defaultSettings,
  echoStep,
  flush,
  resolved,
  textInput,
} from "./helpers.ts";

function setup(options: { steps?: CoreStepTable; manifest?: Partial<ToolManifest>; settings?: HostSettings; interval?: number } = {}) {
  const host = createFakeHost(options.settings ?? defaultSettings());
  const ai = new FakeAi();
  let n = 0;
  const step = new ControlledStep();
  const runtime = createRuntime({
    host,
    ai,
    coreSteps: { "core/c": step, "core/echo": echoStep("echo"), ...options.steps },
    createRunId: () => `r${++n}`,
    ...(options.interval === undefined ? {} : { snapshotIntervalMs: options.interval }),
  });
  const view = new RecordingView();
  const tool = resolved(options.manifest ?? { steps: [{ id: "a", use: "core/c" }] });
  return { host, ai, runtime, view, step, tool };
}

describe("snapshots", () => {
  it("sends nothing before ready, then a snapshot at once on ready", async () => {
    const { runtime, view, tool } = setup();
    runtime.start(tool, textInput, { view });
    await flush();
    expect(view.posted).toEqual([]);
    view.send({ type: "ready" });
    expect(view.snapshots()).toHaveLength(1);
    expect(view.lastSnapshot().state.steps.a!.status).toBe("running");
  });

  it("fills the snapshot: props, localized name, declared params, theme, locale", async () => {
    const { runtime, view } = setup({ settings: defaultSettings({ locale: "zh-Hans-CN", theme: "dark" }) });
    const tool = resolved({
      params: { target: { type: "enum", default: "fr", options: [{ value: "fr" }, { value: "en" }] } },
      steps: [{ id: "a", use: "core/echo", with: { text: "$input.text" } }],
      view: { use: "core/markdown", with: { text: "$steps.a.text", missing: "$steps.zz.x", lit: "$$x", target: "$params.target" } },
      actions: ["copy"],
    });
    runtime.start(tool, textInput, { view });
    view.send({ type: "ready" });
    await flush();
    const snapshot = view.lastSnapshot();
    expect(snapshot.props).toEqual({ text: "hello", missing: null, lit: "$x", target: "fr" });
    expect(snapshot.tool).toEqual({ id: "demo", name: "演示", actions: ["copy"], params: tool.params });
    expect(snapshot.theme).toBe("dark");
    expect(snapshot.locale).toBe("zh-Hans-CN");
    expect(snapshot.state.status).toBe("done");
  });

  it("view props see partial output of a running step", async () => {
    const { runtime, view, step } = setup({
      manifest: { steps: [{ id: "a", use: "core/c" }], view: { use: "core/markdown", with: { text: "$steps.a.text" } } },
      interval: 0,
    });
    runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }], view: { use: "core/markdown", with: { text: "$steps.a.text" } } }), textInput, { view });
    view.send({ type: "ready" });
    await flush();
    expect(view.lastSnapshot().props.text).toBeNull();
    step.last.context.progress({ text: "Hel" });
    expect(view.lastSnapshot().props.text).toBe("Hel");
  });

  it("sends key changes at once and folds dense progress into one snapshot per interval", async () => {
    const { runtime, view, step, host } = setup({ manifest: { steps: [{ id: "a", use: "core/c" }, { id: "b", use: "core/c" }] } });
    runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }, { id: "b", use: "core/c" }] }), textInput, { view });
    view.send({ type: "ready" });
    await flush();
    const before = view.snapshots().length;
    // First progress after a quiet interval goes out at once …
    host.timers.advance(100);
    step.last.context.progress({ text: "1" });
    expect(view.snapshots().length).toBe(before + 1);
    // … then the next ones within 40 ms are folded.
    for (let i = 2; i <= 10; i++) {
      host.timers.advance(3);
      step.last.context.progress({ text: String(i) });
    }
    expect(view.snapshots().length).toBe(before + 1);
    expect(host.timers.pendingCount).toBe(1);
    host.timers.advance(40);
    expect(view.snapshots().length).toBe(before + 2);
    expect(view.lastSnapshot().state.steps.a!.output).toEqual({ text: "10" });
    // A step finishing is sent immediately, without waiting for the throttle.
    step.last.context.progress({ text: "11" });
    const count = view.snapshots().length;
    step.last.result.resolve({ text: "final" });
    await flush();
    const after = view.snapshots();
    expect(after.length).toBeGreaterThan(count);
    // "a done" and "b running" both arrived without any timer moving.
    expect(after[after.length - 1]!.state.steps).toMatchObject({ a: { status: "done", output: { text: "final" } }, b: { status: "running" } });
    expect(after.some((s) => s.state.steps.a!.status === "done" && s.state.steps.b!.status === "pending")).toBe(true);
    // The pending throttled send was replaced by the immediate one.
    expect(host.timers.pendingCount).toBe(0);
  });

  it("sends the end of the run and errors immediately", async () => {
    const { runtime, view, step } = setup();
    runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }] }), textInput, { view });
    view.send({ type: "ready" });
    await flush();
    step.last.result.reject(new Error("bad"));
    await flush();
    expect(view.lastSnapshot().state).toMatchObject({ status: "error", error: { code: "step_failed", step: "a" } });
  });

  it("uses a configurable interval", async () => {
    const { runtime, view, step, host } = setup({ interval: 200 });
    runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }] }), textInput, { view });
    view.send({ type: "ready" });
    await flush();
    step.last.context.progress({ text: "1" });
    const count = view.snapshots().length;
    host.timers.advance(150);
    expect(view.snapshots().length).toBe(count);
    host.timers.advance(50);
    expect(view.snapshots().length).toBe(count + 1);
  });

  it("does not report errors to the host when a view is showing them", async () => {
    const { runtime, view, step, host } = setup();
    const run = runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }] }), textInput, { view });
    await flush();
    step.last.result.reject(new Error("bad"));
    await run.done;
    expect(host.reported).toEqual([]);
  });
});

describe("view messages", () => {
  const handlerManifest: Partial<ToolManifest> = {
    steps: [{ id: "fix", use: "core/echo", with: { text: "$input.text" } }],
    on: {
      explain: [
        { id: "fix", use: "core/c", with: { main: "$steps.fix.text", id: "$event.id" } },
        { id: "second", use: "core/echo", with: { first: "$steps.fix.v" } },
      ],
      broken: [{ id: "x", use: "core/echo", with: { v: "$event.missing" } }],
    },
    actions: ["copy"],
  };

  it("emit runs the handler, streams progress of the running step and answers with the last output", async () => {
    const { runtime, view, step, host } = setup({ manifest: handlerManifest });
    const tool = resolved(handlerManifest);
    const run = runtime.start(tool, textInput, { view });
    await run.done;
    view.send({ type: "emit", requestId: "q1", event: "explain", payload: { id: "c1" } });
    await flush();
    // Handler steps see the main output and the event payload.
    expect(step.last.input).toEqual({ main: "hello", id: "c1" });
    step.last.context.progress({ text: "a" });
    host.timers.advance(5);
    step.last.context.progress({ text: "ab" });
    expect(view.progress("q1")).toEqual([{ text: "a" }]);
    host.timers.advance(40);
    expect(view.progress("q1")).toEqual([{ text: "a" }, { text: "ab" }]);
    step.last.result.resolve({ v: 7 });
    await flush();
    // The later step saw the earlier handler step (same id "fix" wins over the main step).
    expect(view.results("q1")).toEqual([{ type: "result", requestId: "q1", ok: true, value: { first: 7, ran: "echo" } }]);
    // Handler outputs do not enter the pipeline state.
    expect(run.state.steps).toEqual({ fix: { status: "done", output: { text: "hello", ran: "echo" } } });
  });

  it("runs several handlers at once", async () => {
    const { runtime, view, step } = setup({ manifest: handlerManifest });
    const run = runtime.start(resolved(handlerManifest), textInput, { view });
    await run.done;
    view.send({ type: "emit", requestId: "q1", event: "explain", payload: { id: "1" } });
    view.send({ type: "emit", requestId: "q2", event: "explain", payload: { id: "2" } });
    await flush();
    expect(step.calls.map((call) => call.input.id)).toEqual(["1", "2"]);
    step.calls[1]!.result.resolve({ v: 2 });
    await flush();
    expect(view.results("q2")).toHaveLength(1);
    expect(view.results("q1")).toHaveLength(0);
    step.calls[0]!.result.resolve({ v: 1 });
    await flush();
    expect(view.results("q1")).toMatchObject([{ ok: true, value: { first: 1 } }]);
  });

  it("emit failures come back as error results", async () => {
    const { runtime, view, step } = setup({ manifest: handlerManifest });
    const run = runtime.start(resolved(handlerManifest), textInput, { view });
    await run.done;
    view.send({ type: "emit", requestId: "nope", event: "unknown", payload: {} });
    view.send({ type: "emit", requestId: "broken", event: "broken", payload: {} });
    view.send({ type: "emit", requestId: "fails", event: "explain", payload: { id: "x" } });
    await flush();
    step.last.result.reject(new Error("oops"));
    await flush();
    expect(view.results("nope")).toMatchObject([{ ok: false, error: { code: "step_not_found" } }]);
    expect((view.results("nope")[0] as { error: { message: string } }).error.message).toContain("available: explain, broken");
    expect(view.results("broken")).toMatchObject([{ ok: false, error: { code: "unresolved_reference", step: "x" } }]);
    expect(view.results("fails")).toMatchObject([{ ok: false, error: { code: "step_failed", step: "fix" } }]);
  });

  it("cancel stops the run and its handlers; late handler results are discarded", async () => {
    const { runtime, view, step } = setup({ manifest: handlerManifest });
    const run = runtime.start(resolved(handlerManifest), textInput, { view });
    await run.done;
    view.send({ type: "emit", requestId: "q", event: "explain", payload: { id: "x" } });
    await flush();
    view.send({ type: "cancel" });
    await flush();
    expect(view.results("q")).toMatchObject([{ ok: false, error: { code: "cancelled" } }]);
    step.last.context.progress({ text: "late" });
    step.last.result.resolve({ v: 1 });
    await flush();
    expect(view.results("q")).toHaveLength(1);
    expect(view.progress("q")).toEqual([]);
  });

  it("cancel during the main pipeline marks the run cancelled", async () => {
    const { runtime, view } = setup();
    const run = runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }] }), textInput, { view });
    view.send({ type: "ready" });
    await flush();
    view.send({ type: "cancel" });
    expect((await run.done).status).toBe("cancelled");
    expect(view.lastSnapshot().state.status).toBe("cancelled");
  });

  it("action is checked against the manifest, then performed by the host", async () => {
    const { runtime, view, host } = setup({ manifest: handlerManifest });
    host.actionResult = async (action) => ({ did: action });
    const run = runtime.start(resolved(handlerManifest), textInput, { view });
    view.send({ type: "action", requestId: "a1", action: "copy", payload: { text: "x" } });
    view.send({ type: "action", requestId: "a2", action: "replace-selection", payload: { text: "x" } });
    view.send({ type: "action", requestId: "a3", action: "open-everything", payload: {} });
    await flush();
    expect(view.results("a1")).toEqual([{ type: "result", requestId: "a1", ok: true, value: { did: "copy" } }]);
    expect(view.results("a2")).toMatchObject([{ ok: false, error: { code: "permission_denied" } }]);
    expect(view.results("a3")).toMatchObject([{ ok: false, error: { code: "permission_denied" } }]);
    expect(host.actions).toEqual([{ action: "copy", payload: { text: "x" }, context: { runId: run.runId, toolId: "demo" } }]);
  });

  it("action errors from the host come back as error results", async () => {
    const { runtime, view, host } = setup({ manifest: handlerManifest });
    host.actionResult = async () => {
      throw new TooleryError({ code: "permission_denied", message: "user said no" });
    };
    runtime.start(resolved(handlerManifest), textInput, { view });
    view.send({ type: "action", requestId: "a1", action: "copy", payload: { text: "x" } });
    await flush();
    expect(view.results("a1")).toMatchObject([{ ok: false, error: { code: "permission_denied", message: "user said no" } }]);
  });

  it("rerun cancels the current run and starts a new one on the same view with new text and params", async () => {
    const manifestWithParams: Partial<ToolManifest> = {
      params: { target: { type: "string", default: "en" } },
      steps: [{ id: "a", use: "core/echo", with: { text: "$input.text", target: "$params.target" } }],
      view: { use: "core/markdown", with: { text: "$steps.a.text" } },
    };
    const { runtime, view, host } = setup({ manifest: manifestWithParams });
    const ocrInput = { ...textInput, ocr: { text: "hello", lines: [] } };
    const first = runtime.start(resolved(manifestWithParams), ocrInput, { view });
    view.send({ type: "ready" });
    await first.done;
    view.send({ type: "rerun", text: "changed", params: { target: "fr" } });
    const second = first.current;
    expect(second).not.toBe(first);
    expect(second.runId).toBe("r2");
    expect(second.current).toBe(second);
    const final = await second.done;
    expect(final.steps.a!.output).toEqual({ text: "changed", target: "fr", ran: "echo" });
    expect(final.input).toEqual({ kind: "text", text: "changed", source: "selection" });
    expect(view.lastSnapshot().state.runId).toBe("r2");
    expect(view.lastSnapshot().props.text).toBe("changed");
    // Params stick for a later rerun that changes only the text.
    view.send({ type: "rerun", text: "again" });
    expect((await first.current.done).steps.a!.output).toMatchObject({ text: "again", target: "fr" });
    expect(host.settingsCalls).toBe(3);
  });

  it("rerun of a running pipeline cancels it; the old run's late results go nowhere", async () => {
    const { runtime, view, step } = setup();
    const first = runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }] }), textInput, { view });
    view.send({ type: "ready" });
    await flush();
    const firstCall = step.last;
    view.send({ type: "rerun" });
    expect((await first.done).status).toBe("cancelled");
    expect(firstCall.context.cancel.cancelled).toBe(true);
    await flush();
    firstCall.result.resolve({ text: "old" });
    await flush();
    expect(view.lastSnapshot().state.runId).toBe("r2");
    expect(view.snapshots().every((s) => s.state.runId === "r1" || s.state.steps.a!.output?.text !== "old")).toBe(true);
    expect(view.snapshots().some((s) => s.state.runId === "r1" && s.state.status === "cancelled")).toBe(false);
  });

  it("rerun text is ignored for image input", async () => {
    const { runtime, view, host } = setup({ manifest: { input: ["image"], steps: [{ id: "a", use: "core/echo" }] } });
    const image = { kind: "image" as const, image: { id: "i", mime: "image/png", width: 2, height: 2 }, source: "screenshot" as const };
    const first = runtime.start(resolved({ input: ["image"], steps: [{ id: "a", use: "core/echo" }] }), image, { view });
    await first.done;
    view.send({ type: "rerun", text: "nope" });
    expect((await first.current.done).input).toEqual(image);
    expect(host.warnings().some((message) => message.includes("rerun text"))).toBe(true);
  });

  it("resize goes to the host", async () => {
    const { runtime, view, host } = setup();
    runtime.start(resolved({ steps: [] }), textInput, { view });
    view.send({ type: "resize", height: 321 });
    expect(host.resized).toEqual([321]);
  });

  it("image answers with a data URL", async () => {
    const { runtime, view } = setup();
    runtime.start(resolved({ steps: [] }), textInput, { view });
    const image = { id: "img", mime: "image/png", width: 10, height: 10 };
    view.send({ type: "image", requestId: "i1", image, maxEdge: 64 });
    view.send({ type: "image", requestId: "i2", image });
    await flush();
    expect(view.results("i1")).toEqual([{ type: "result", requestId: "i1", ok: true, value: { url: "data:image/png;base64,QUJD-img-64" } }]);
    expect(view.results("i2")).toMatchObject([{ ok: true, value: { url: "data:image/png;base64,QUJD-img-full" } }]);
  });

  it("image errors come back as error results", async () => {
    const { runtime, view, host } = setup();
    host.images.getData = async () => {
      throw new Error("gone");
    };
    runtime.start(resolved({ steps: [] }), textInput, { view });
    view.send({ type: "image", requestId: "i1", image: { id: "x", mime: "image/png", width: 1, height: 1 } });
    await flush();
    expect(view.results("i1")).toMatchObject([{ ok: false, error: { code: "unknown", message: "gone" } }]);
  });

  it("malformed messages are logged and ignored", async () => {
    const { runtime, view, host } = setup();
    const run = runtime.start(resolved({ steps: [{ id: "a", use: "core/echo" }] }), textInput, { view });
    const junk: unknown[] = [
      null,
      "ready",
      [],
      { type: "explode" },
      { type: "emit", event: "x", payload: {} },
      { type: "emit", requestId: "q", event: "x", payload: [] },
      { type: "action", requestId: "q", payload: {} },
      { type: "rerun", text: 5 },
      { type: "rerun", params: "x" },
      { type: "resize", height: -1 },
      { type: "resize", height: "10" },
      { type: "image", requestId: "q", image: { id: 1 } },
      { type: "image", requestId: "q", image: { id: "1", mime: "a", width: 1, height: 1 }, maxEdge: 0 },
    ];
    for (const message of junk) view.send(message);
    await flush();
    expect(host.warnings().filter((message) => message.includes("malformed view message"))).toHaveLength(junk.length);
    // Nothing is sent for junk without a request id; junk with one is answered so the view's promise settles.
    const withRequestId = junk.filter((message) => typeof (message as { requestId?: unknown } | null)?.requestId === "string");
    expect(view.posted).toHaveLength(withRequestId.length);
    for (const message of view.posted) {
      expect(message).toMatchObject({ type: "result", requestId: "q", ok: false, error: { code: "bad_request" } });
    }
    expect((await run.done).status).toBe("done");
    expect(run.current).toBe(run);
  });

  it("a view whose post throws does not break the run", async () => {
    const { runtime, view, host } = setup();
    view.post = () => {
      throw new Error("panel closed");
    };
    const run = runtime.start(resolved({ steps: [{ id: "a", use: "core/echo" }] }), textInput, { view });
    view.send({ type: "ready" });
    expect((await run.done).status).toBe("done");
    expect(host.warnings().some((message) => message.includes("panel closed"))).toBe(true);
  });
});
