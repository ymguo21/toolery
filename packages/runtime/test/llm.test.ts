import { describe, expect, it } from "vitest";
import { TooleryError, createCancelSource, type JsonObject, type StepContext } from "@toolery/protocol";
import { createRuntime, fillTemplate, llmStep, steps } from "../src/index.ts";
import { FakeAi, RecordingView, createFakeHost, deferred, flush, resolved, textInput } from "./helpers.ts";

function context(ai: FakeAi, files: Record<string, string> = {}): StepContext & { partials: JsonObject[] } {
  const partials: JsonObject[] = [];
  return {
    partials,
    host: { ai, log: () => {}, now: () => 0 },
    cancel: createCancelSource().token,
    params: {},
    input: textInput,
    settings: { languages: { primary: "en", secondary: "fr" }, locale: "en" },
    readText: async (path) => {
      const text = files[path];
      if (text === undefined) throw new TooleryError({ code: "not_configured", message: `missing ${path}` });
      return text;
    },
    progress: (partial) => partials.push(partial),
  };
}

async function failure(input: JsonObject, files: Record<string, string> = {}): Promise<TooleryError> {
  try {
    await llmStep.run(input, context(new FakeAi(), files));
  } catch (error) {
    expect(error).toBeInstanceOf(TooleryError);
    return error as TooleryError;
  }
  throw new Error("expected core/llm to fail");
}

describe("core/llm", () => {
  it("is exported under its full name", () => {
    expect(steps["core/llm"]).toBe(llmStep);
  });

  it("sends a minimal request", async () => {
    const ai = new FakeAi();
    ai.handler = () => ({ text: "answer", finishReason: "stop", provider: "p", model: "m" });
    const output = await llmStep.run({ prompt: "Hi" }, context(ai));
    expect(ai.requests).toEqual([{ messages: [{ role: "user", content: "Hi" }] }]);
    expect(output).toEqual({ text: "answer", reasoning: null, finishReason: "stop" });
  });

  it("passes system, image and request options through", async () => {
    const ai = new FakeAi();
    ai.handler = () => ({ text: "x", reasoning: "thought", finishReason: "length", provider: "p", model: "m" });
    const image = { id: "i1", mime: "image/png", width: 3, height: 4 };
    const output = await llmStep.run(
      { system: "Be brief", prompt: "Read this", image, temperature: 0.2, maxTokens: 100, responseFormat: "json" },
      context(ai),
    );
    expect(ai.requests[0]).toEqual({
      system: "Be brief",
      messages: [{ role: "user", content: [{ type: "image", image }, { type: "text", text: "Read this" }] }],
      temperature: 0.2,
      maxTokens: 100,
      responseFormat: "json",
    });
    expect(output).toEqual({ text: "x", reasoning: "thought", finishReason: "length" });
  });

  it("treats image: null as no image", async () => {
    const ai = new FakeAi();
    await llmStep.run({ prompt: "p", image: null }, context(ai));
    expect(ai.requests[0]!.messages[0]!.content).toBe("p");
  });

  it("fills {{vars}} once, converting non-strings to JSON", async () => {
    const ai = new FakeAi();
    await llmStep.run(
      {
        system: "Target: {{ target }}",
        prompt: "Text: {{text}} / {{n}} / {{obj}} / {{flag}} / {{nothing}} / {{text}}",
        vars: { text: "say {{target}}", target: "fr", n: 3, obj: { a: [1] }, flag: true, nothing: null },
      },
      context(ai),
    );
    expect(ai.requests[0]!.system).toBe("Target: fr");
    expect(ai.requests[0]!.messages[0]!.content).toBe('Text: say {{target}} / 3 / {"a":[1]} / true / null / say {{target}}');
  });

  it("rejects placeholders missing from vars", async () => {
    const error = await failure({ prompt: "{{a}} and {{b}} and {{a}}", vars: { b: 1 } });
    expect(error.message).toContain("{{a}}");
    expect(error.message).not.toContain("{{b}}");
    expect((await failure({ system: "{{x}}", prompt: "fine" })).message).toContain("system prompt");
    expect(() => fillTemplate("{{constructor}}", {}, "t")).toThrow(/constructor/);
  });

  it("reads systemFile and promptFile through readText", async () => {
    const ai = new FakeAi();
    await llmStep.run(
      { systemFile: "./prompts/system.md", promptFile: "./prompts/user.md", vars: { word: "cat" } },
      context(ai, { "./prompts/system.md": "You define {{word}}.", "./prompts/user.md": "Define: {{word}}" }),
    );
    expect(ai.requests[0]).toMatchObject({ system: "You define cat.", messages: [{ role: "user", content: "Define: cat" }] });
  });

  it("propagates readText failures", async () => {
    expect((await failure({ promptFile: "./missing.md" })).info.code).toBe("not_configured");
  });

  it("streams partial output with the same shape and finishReason null", async () => {
    const ai = new FakeAi();
    ai.handler = (_request, options) => {
      options?.onEvent?.({ type: "reasoning", delta: "Think" });
      options?.onEvent?.({ type: "text", delta: "Hel" });
      options?.onEvent?.({ type: "text", delta: "lo" });
      return { text: "Hello", reasoning: "Think", finishReason: "stop", provider: "p", model: "m" };
    };
    const ctx = context(ai);
    await llmStep.run({ prompt: "x" }, ctx);
    expect(ctx.partials).toEqual([
      { text: "", reasoning: "Think", finishReason: null },
      { text: "Hel", reasoning: "Think", finishReason: null },
      { text: "Hello", reasoning: "Think", finishReason: null },
    ]);
  });

  it("passes the cancel token to the AI client", async () => {
    const ai = new FakeAi();
    const ctx = context(ai);
    let seen: unknown;
    ai.handler = (_request, options) => {
      seen = options?.cancel;
      return { text: "", finishReason: "stop", provider: "p", model: "m" };
    };
    await llmStep.run({ prompt: "x" }, ctx);
    expect(seen).toBe(ctx.cancel);
  });

  it("rejects invalid input", async () => {
    const cases: [JsonObject, string][] = [
      [{}, "exactly one"],
      [{ prompt: "a", promptFile: "./b.md" }, "exactly one"],
      [{ prompt: "a", system: "s", systemFile: "./s.md" }, "not both"],
      [{ prompt: 3 }, '"prompt" must be a string'],
      [{ prompt: "a", vars: [] }, '"vars" must be an object'],
      [{ prompt: "a", image: "img" }, '"image" must be an ImageRef'],
      [{ prompt: "a", image: { id: "x" } }, '"image" must be an ImageRef'],
      [{ prompt: "a", temperature: "hot" }, "temperature"],
      [{ prompt: "a", temperature: -1 }, "temperature"],
      [{ prompt: "a", maxTokens: 1.5 }, "maxTokens"],
      [{ prompt: "a", maxTokens: 0 }, "maxTokens"],
      [{ prompt: "a", responseFormat: "xml" }, "responseFormat"],
      [{ prompt: "a", promt: "typo" }, 'unknown input "promt"'],
    ];
    for (const [input, message] of cases) {
      const error = await failure(input);
      expect(error.info.code, JSON.stringify(input)).toBe("step_failed");
      expect(error.message, JSON.stringify(input)).toContain(message);
    }
  });

  it("inside the runtime: reads prompt files from the tool folder and streams into the view", async () => {
    const host = createFakeHost();
    host.files.set("mod:./prompts/user.md", "Translate: {{text}}");
    host.files.set("mod:./prompts/system.md", "My system");
    const ai = new FakeAi();
    const gate = deferred<void>();
    ai.handler = async (_request, options) => {
      options?.onEvent?.({ type: "text", delta: "Bon" });
      await gate.promise;
      return { text: "Bonjour", finishReason: "stop", provider: "p", model: "m" };
    };
    const runtime = createRuntime({ host, ai, coreSteps: steps, snapshotIntervalMs: 0 });
    const tool = resolved({
      steps: [{ id: "llm", use: "core/llm", with: { systemFile: "./prompts/system.md", promptFile: "./prompts/user.md", vars: { text: "$input.text" } } }],
      view: { use: "core/markdown", with: { text: "$steps.llm.text", done: "$steps.llm.finishReason" } },
    });
    const view = new RecordingView();
    const run = runtime.start(tool, textInput, { view });
    view.send({ type: "ready" });
    await flush();
    expect(view.lastSnapshot().props).toEqual({ text: "Bon", done: null });
    gate.resolve();
    const final = await run.done;
    expect(final.status).toBe("done");
    expect(ai.requests[0]).toMatchObject({ system: "My system", messages: [{ role: "user", content: "Translate: hello" }] });
    expect(view.lastSnapshot().props).toEqual({ text: "Bonjour", done: "stop" });
  });
});
