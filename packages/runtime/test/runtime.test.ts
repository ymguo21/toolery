import { describe, expect, it } from "vitest";
import { TooleryError, type StepContext, type StepDefinition } from "@toolery/protocol";
import { createRuntime, providerFor, type CoreStepTable } from "../src/index.ts";
import {
  ControlledStep,
  FakeAi,
  createFakeHost,
  defaultSettings,
  echoStep,
  flush,
  resolved,
  textInput,
} from "./helpers.ts";

function setup(coreSteps: CoreStepTable = { "core/echo": echoStep("echo") }) {
  const host = createFakeHost();
  const ai = new FakeAi();
  const runtime = createRuntime({ host, ai, coreSteps, createRunId: (() => { let n = 0; return () => `r${++n}`; })() });
  return { host, ai, runtime };
}

describe("running a pipeline", () => {
  it("runs steps in order, passing outputs through references, without a view", async () => {
    const { runtime } = setup({ "core/echo": echoStep("echo"), "core/upper": { name: "upper", run: (input) => ({ text: String(input.text).toUpperCase() }) } });
    const tool = resolved({
      steps: [
        { id: "a", use: "core/echo", with: { text: "$input.text" } },
        { id: "b", use: "core/upper", with: { text: "$steps.a.text" } },
      ],
    });
    const run = runtime.start(tool, textInput);
    expect(run.runId).toBe("r1");
    expect(run.state.status).toBe("running");
    expect(run.state.steps).toEqual({ a: { status: "pending" }, b: { status: "pending" } });
    const final = await run.done;
    expect(final.status).toBe("done");
    expect(final.steps.a).toEqual({ status: "done", output: { text: "hello", ran: "echo" } });
    expect(final.steps.b).toEqual({ status: "done", output: { text: "HELLO" } });
    expect(run.current).toBe(run);
  });

  it("goes through pending → running → done for each step", async () => {
    const step = new ControlledStep();
    const { runtime } = setup({ "core/c": step });
    const run = runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }, { id: "b", use: "core/c" }] }), textInput);
    await flush();
    expect(run.state.steps).toEqual({ a: { status: "running" }, b: { status: "pending" } });
    step.last.result.resolve({ v: 1 });
    await flush();
    expect(run.state.steps).toEqual({ a: { status: "done", output: { v: 1 } }, b: { status: "running" } });
    step.last.result.resolve({ v: 2 });
    expect((await run.done).status).toBe("done");
  });

  it("publishes partial output from progress", async () => {
    const step = new ControlledStep();
    const { runtime } = setup({ "core/c": step });
    const run = runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }] }), textInput);
    await flush();
    step.last.context.progress({ text: "par" });
    expect(run.state.steps.a).toEqual({ status: "running", output: { text: "par" } });
    step.last.context.progress({ text: "partial" });
    expect(run.state.steps.a!.output).toEqual({ text: "partial" });
    step.last.result.resolve({ text: "done" });
    await run.done;
    // progress after the step finished is ignored
    step.last.context.progress({ text: "late" });
    expect(run.state.steps.a!.output).toEqual({ text: "done" });
  });

  it("fails the run when a step fails, leaving later steps pending", async () => {
    const { runtime, host } = setup({
      "core/echo": echoStep("echo"),
      "core/boom": { name: "boom", run: () => { throw new Error("kaput"); } },
    });
    const tool = resolved({
      steps: [
        { id: "a", use: "core/echo" },
        { id: "b", use: "core/boom" },
        { id: "c", use: "core/echo" },
      ],
    });
    const final = await runtime.start(tool, textInput).done;
    expect(final.status).toBe("error");
    expect(final.error).toMatchObject({ code: "step_failed", step: "b" });
    expect(final.error!.message).toContain("kaput");
    expect(final.steps.b).toMatchObject({ status: "error", error: { code: "step_failed", step: "b" } });
    expect(final.steps.c).toEqual({ status: "pending" });
    // No view: the host is told.
    expect(host.reported).toEqual([final.error]);
  });

  it("keeps the code of a TooleryError thrown by a step", async () => {
    const { runtime } = setup({ "core/q": { name: "q", run: async () => { throw new TooleryError({ code: "quota", message: "no money", provider: "p" }); } } });
    const final = await runtime.start(resolved({ steps: [{ id: "a", use: "core/q" }] }), textInput).done;
    expect(final.error).toMatchObject({ code: "quota", step: "a", provider: "p" });
  });

  it("fails with step_failed when a step returns something other than a plain JSON object", async () => {
    const outputs: unknown[] = ["text", null, [1], 5, new Map(), { f: () => 1 }, { n: Number.POSITIVE_INFINITY }];
    for (const output of outputs) {
      const { runtime } = setup({ "core/bad": { name: "bad", run: () => output as never } });
      const final = await runtime.start(resolved({ steps: [{ id: "a", use: "core/bad" }] }), textInput).done;
      expect(final.error, String(output)).toMatchObject({ code: "step_failed", step: "a" });
    }
  });

  it("drops undefined members of step outputs", async () => {
    const { runtime } = setup({ "core/u": { name: "u", run: () => ({ a: 1, b: undefined }) as never } });
    const final = await runtime.start(resolved({ steps: [{ id: "a", use: "core/u" }] }), textInput).done;
    expect(final.steps.a!.output).toEqual({ a: 1 });
  });

  it("fails with unresolved_reference when step input cannot be resolved", async () => {
    const { runtime } = setup();
    const final = await runtime.start(resolved({ steps: [{ id: "a", use: "core/echo", with: { x: "$input.ocr.text" } }] }), textInput).done;
    expect(final.error).toMatchObject({ code: "unresolved_reference", step: "a" });
    expect(final.error!.message).toContain("$input.ocr.text");
  });

  it("fails with step_not_found for unknown built-ins and unloadable step files", async () => {
    const { runtime, host } = setup();
    let final = await runtime.start(resolved({ steps: [{ id: "a", use: "core/nope" }] }), textInput).done;
    expect(final.error).toMatchObject({ code: "step_not_found", step: "a" });
    final = await runtime.start(resolved({ steps: [{ id: "a", use: "./missing.js" }] }), textInput).done;
    expect(final.error).toMatchObject({ code: "step_not_found", step: "a" });
    host.stepFiles.set("mod:./bad.js", () => ({ name: "no run" }));
    final = await runtime.start(resolved({ steps: [{ id: "a", use: "./bad.js" }] }), textInput).done;
    expect(final.error).toMatchObject({ code: "step_not_found", step: "a" });
  });

  it("loads ./ steps from the tool folder, and accepts short core names", async () => {
    const { runtime, host } = setup({ echo: echoStep("short") });
    host.stepFiles.set("mod:./mine.js", echoStep("mine"));
    const tool = resolved({ steps: [{ id: "a", use: "core/echo" }, { id: "b", use: "./mine.js" }] });
    const final = await runtime.start(tool, textInput).done;
    expect(final.steps.a!.output).toEqual({ ran: "short" });
    expect(final.steps.b!.output).toEqual({ ran: "mine" });
  });

  it("fails with unsupported_input when the input kind is not accepted", async () => {
    const { runtime } = setup();
    const run = runtime.start(resolved(), { kind: "image", image: { id: "i", mime: "image/png", width: 1, height: 1 }, source: "screenshot" });
    expect(run.state.status).toBe("error");
    expect((await run.done).error!.code).toBe("unsupported_input");
    const bad = await runtime.start(resolved(), { kind: "text" } as never).done;
    expect(bad.error!.code).toBe("unsupported_input");
  });

  it("gives steps a context: params, input, settings, readText, now, log", async () => {
    const seen: StepContext[] = [];
    const host = createFakeHost(defaultSettings({ locale: "zh-Hans", toolParams: { demo: { target: "de" } } }));
    host.files.set("mod:./p.md", "prompt text");
    const ai = new FakeAi();
    const runtime = createRuntime({
      host,
      ai,
      coreSteps: {
        "core/ctx": {
          name: "ctx",
          run: async (_input, context) => {
            seen.push(context);
            context.host.log("info", "hello");
            return { text: await context.readText("./p.md"), now: context.host.now() };
          },
        },
      },
    });
    const tool = resolved({
      params: { target: { type: "enum", default: "en", options: [{ value: "en" }, { value: "de" }] } },
      steps: [{ id: "a", use: "core/ctx" }],
    });
    const final = await runtime.start(tool, textInput).done;
    expect(final.steps.a!.output).toEqual({ text: "prompt text", now: 1000 });
    const context = seen[0]!;
    expect(context.params).toEqual({ target: "de" });
    expect(context.input).toEqual(textInput);
    expect(context.settings).toEqual({ languages: { primary: "zh-Hans", secondary: "en" }, locale: "zh-Hans" });
    expect(host.logs.some((entry) => entry.message === "[demo/a] hello")).toBe(true);
    await expect(context.readText("../escape.md")).rejects.toMatchObject({ info: { code: "permission_denied" } });
  });

  it("applies parameter layers: manifest, settings, start options", async () => {
    const host = createFakeHost(defaultSettings({ toolParams: { demo: { b: "settings", c: "settings", d: 42 } } }));
    const runtime = createRuntime({ host, ai: new FakeAi(), coreSteps: { "core/echo": echoStep("e") } });
    const str = (value: string) => ({ type: "string" as const, default: value });
    const tool = resolved({ params: { a: str("manifest"), b: str("manifest"), c: str("manifest"), d: str("manifest") } });
    const final = await runtime.start(tool, textInput, { params: { c: "caller" } }).done;
    expect(final.params).toEqual({ a: "manifest", b: "settings", c: "caller", d: "manifest" });
    expect(host.warnings().some((message) => message.includes('"d"'))).toBe(true);
  });
});

describe("AI provider", () => {
  const provider = (id: string) => ({ id, kind: "openai-compatible" as const, baseUrl: "https://x.example", model: `model-${id}` });
  const askStep: StepDefinition = {
    name: "ask",
    run: async (_input, context) => ({ text: (await context.host.ai.complete({ messages: [{ role: "user", content: "q" }] })).text }),
  };

  it("providerFor: the chosen provider, else the first, else null", () => {
    const settings = defaultSettings({ ai: { providers: [provider("a"), provider("b")] }, toolProviders: { demo: "b", other: "gone" } });
    expect(providerFor(settings, "demo")?.id).toBe("b");
    expect(providerFor(settings, "other")?.id).toBe("a");
    expect(providerFor(settings, "unlisted")?.id).toBe("a");
    expect(providerFor(settings, "constructor")?.id).toBe("a");
    expect(providerFor(defaultSettings(), "demo")).toBeNull();
  });

  it("sends every AI call of a run to the provider chosen for the tool when the run started", async () => {
    const host = createFakeHost(defaultSettings({ ai: { providers: [provider("a"), provider("b")] }, toolProviders: { demo: "b" } }));
    const ai = new FakeAi();
    const runtime = createRuntime({ host, ai, coreSteps: { "core/ask": askStep } });
    const tool = resolved({ steps: [{ id: "x", use: "core/ask" }, { id: "y", use: "core/ask" }] });
    expect((await runtime.start(tool, textInput).done).status).toBe("done");
    host.currentSettings = defaultSettings({ ai: { providers: [provider("a"), provider("b")] } });
    expect((await runtime.start(tool, textInput).done).status).toBe("done");
    expect(ai.providers).toEqual(["b", "b", "a", "a"]);
  });

  it("binds the client to no provider when none is set up", async () => {
    const host = createFakeHost();
    const ai = new FakeAi();
    const runtime = createRuntime({ host, ai, coreSteps: { "core/ask": askStep } });
    await runtime.start(resolved({ steps: [{ id: "x", use: "core/ask" }] }), textInput).done;
    expect(ai.providers).toEqual([null]);
  });
});

describe("cancellation", () => {
  it("cancels the running step through its token and discards late results and progress", async () => {
    const step = new ControlledStep();
    const { runtime } = setup({ "core/c": step });
    const run = runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }, { id: "b", use: "core/c" }] }), textInput);
    await flush();
    const { context, result } = step.last;
    let notified = false;
    context.cancel.onCancel(() => (notified = true));
    context.progress({ text: "part" });
    run.cancel();
    expect(notified).toBe(true);
    expect(context.cancel.cancelled).toBe(true);
    const final = await run.done;
    expect(final.status).toBe("cancelled");
    expect(final.error!.code).toBe("cancelled");
    expect(final.steps.a).toMatchObject({ status: "error", output: { text: "part" }, error: { code: "cancelled" } });
    context.progress({ text: "late progress" });
    result.resolve({ text: "late result" });
    await flush();
    expect(run.state.steps.a!.output).toEqual({ text: "part" });
    expect(run.state.steps.b).toEqual({ status: "pending" });
    expect(run.state.status).toBe("cancelled");
    expect(step.calls).toHaveLength(1);
  });

  it("treats a step that rejects after cancel as cancelled, not failed", async () => {
    const step = new ControlledStep();
    const { runtime, host } = setup({ "core/c": step });
    const run = runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }] }), textInput);
    await flush();
    run.cancel();
    step.last.result.reject(new TooleryError({ code: "cancelled", message: "stopped" }));
    expect((await run.done).status).toBe("cancelled");
    expect(host.reported).toEqual([]);
  });

  it("cancel after the run ended changes nothing", async () => {
    const { runtime } = setup();
    const run = runtime.start(resolved(), textInput);
    await run.done;
    run.cancel();
    expect(run.state.status).toBe("done");
  });

  it("cancel before the first step starts", async () => {
    const step = new ControlledStep();
    const { runtime } = setup({ "core/c": step });
    const run = runtime.start(resolved({ steps: [{ id: "a", use: "core/c" }] }), textInput);
    run.cancel();
    expect((await run.done).status).toBe("cancelled");
    await flush();
    expect(step.calls).toHaveLength(0);
  });
});

describe("settings", () => {
  it("reads settings once per run", async () => {
    const { runtime, host } = setup();
    await runtime.start(resolved(), textInput).done;
    expect(host.settingsCalls).toBe(1);
  });

  it("fails the run if settings cannot be read", async () => {
    const { runtime, host } = setup();
    host.settings = () => {
      throw new TooleryError({ code: "not_configured", message: "no settings" });
    };
    const final = await runtime.start(resolved(), textInput).done;
    expect(final.error!.code).toBe("not_configured");
  });
});

const _typecheck: StepDefinition = echoStep("x");
void _typecheck;
