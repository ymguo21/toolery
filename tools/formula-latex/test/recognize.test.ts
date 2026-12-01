import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  REVISE_FRAME,
  TooleryError,
  createCancelSource,
  type AiRequest,
  type JsonObject,
  type PipelineInput,
  type StepContext,
  type StepFollowUp,
} from "@toolery/protocol";
import step, { EDIT_NOTE } from "../steps/recognize.ts";

const toolDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const SYSTEM = readFileSync(join(toolDir, "prompts/system.md"), "utf8");
const PROMPT = readFileSync(join(toolDir, "prompts/user.md"), "utf8");
const WITH = { systemFile: "prompts/system.md", promptFile: "prompts/user.md", temperature: 0, maxTokens: 2048 };
const IMAGE = { id: "img-1", mime: "image/png", width: 640, height: 480 };

/** A context whose AI answers `reply` in two pieces and records each request. */
function setup(input: PipelineInput, followUp?: StepFollowUp, reply = "x_n") {
  const requests: AiRequest[] = [];
  const reads: string[] = [];
  const partials: JsonObject[] = [];
  const context: StepContext = {
    host: {
      ai: {
        async complete(request, options) {
          requests.push(request);
          options?.onEvent?.({ type: "text", delta: reply.slice(0, 1) });
          options?.onEvent?.({ type: "text", delta: reply.slice(1) });
          return { text: reply, finishReason: "stop", provider: "p", model: "m" };
        },
      },
      log: () => {},
      now: () => 0,
    },
    cancel: createCancelSource().token,
    params: {},
    input,
    settings: { languages: { primary: "en", secondary: "zh-Hans" }, locale: "en" },
    readText: async (path) => {
      reads.push(path);
      return readFileSync(join(toolDir, path), "utf8");
    },
    progress: (partial) => partials.push(partial),
    ...(followUp ? { followUp } : {}),
  };
  return { context, requests, reads, partials };
}

const screenshot: PipelineInput = { kind: "image", image: IMAGE, source: "screenshot" };
const typed: PipelineInput = { kind: "text", text: "x_m + 1", source: "selection" };
const turns = [{ instruction: "the subscript is n, not m", output: { text: "x_n + 1" } }];
const request = (instruction: string, earlier: string[] = []): string =>
  [
    REVISE_FRAME,
    EDIT_NOTE,
    ...(earlier.length
      ? [
          `Earlier requests, oldest first. They still apply, but where requests conflict the later one wins, and the new request below wins over all of them:\n${earlier
            .map((text, index) => `${index + 1}. ${text}`)
            .join("\n")}`,
        ]
      : []),
    `Request: ${instruction}`,
  ].join("\n\n");

describe("the recognize step", () => {
  it("passes text through without an AI call on a first run", async () => {
    const { context, requests, reads } = setup(typed);
    expect(await step.run(WITH, context)).toEqual({ text: "x_m + 1", reasoning: null, finishReason: "stop" });
    expect(requests).toEqual([]);
    expect(reads).toEqual([]);
  });

  it("sends a screenshot with the prompts and streams the reply", async () => {
    const { context, requests, partials } = setup(screenshot, undefined, "x_m");
    expect(await step.run(WITH, context)).toEqual({ text: "x_m", reasoning: null, finishReason: "stop" });
    expect(requests).toEqual([
      {
        system: SYSTEM,
        messages: [{ role: "user", content: [{ type: "image", image: IMAGE }, { type: "text", text: PROMPT }] }],
        temperature: 0,
        maxTokens: 2048,
      },
    ]);
    expect(partials.map((p) => p.text)).toEqual(["x", "x_m"]);
  });

  it("says on a follow-up, and only then, that the requested change wins over 'reproduce what is written'", () => {
    expect(EDIT_NOTE).toBe(
      "The request may change the formula itself (its notation, layout, symbols or content): carry it out even where the instructions above say to reproduce what is written. The output rules above still apply: LaTeX only, as KaTeX supports it.",
    );
    expect(SYSTEM).toMatch(/Reproduce what is written/);
    expect(SYSTEM).not.toContain(EDIT_NOTE);
  });

  it("changes a screenshot's LaTeX on request: the same first message, the current version, then the request", async () => {
    const followUp: StepFollowUp = { mode: "revise", instruction: "align at the equals signs", previous: { text: "x_n + 1" }, turns };
    const { context, requests, partials } = setup(screenshot, followUp, "x_n - 1");
    expect(await step.run(WITH, context)).toEqual({ text: "x_n - 1", reasoning: null, finishReason: "stop" });
    expect(requests).toEqual([
      {
        system: SYSTEM,
        messages: [
          { role: "user", content: [{ type: "image", image: IMAGE }, { type: "text", text: PROMPT }] },
          { role: "assistant", content: "x_n + 1" },
          { role: "user", content: request("align at the equals signs", ["the subscript is n, not m"]) },
        ],
        temperature: 0,
        maxTokens: 2048,
      },
    ]);
    expect(partials.at(-1)?.text).toBe("x_n - 1");
  });

  it("edits typed LaTeX on request: the user's LaTeX as the first message, without the image prompt", async () => {
    const followUp: StepFollowUp = { mode: "revise", instruction: "rename x to t", previous: { text: "x_m + 1" }, turns: [] };
    const { context, requests, reads } = setup(typed, followUp, "t_m + 1");
    expect(await step.run(WITH, context)).toEqual({ text: "t_m + 1", reasoning: null, finishReason: "stop" });
    expect(requests).toEqual([
      {
        system: SYSTEM,
        messages: [
          { role: "user", content: "x_m + 1" },
          { role: "assistant", content: "x_m + 1" },
          { role: "user", content: request("rename x to t") },
        ],
        temperature: 0,
        maxTokens: 2048,
      },
    ]);
    expect(reads).toEqual(["prompts/system.md"]);
  });

  it("fails with step_failed when the version to revise has no text", async () => {
    for (const previous of [{}, { text: "  " }, { text: 3 }] as JsonObject[]) {
      const { context, requests } = setup(screenshot, { mode: "revise", instruction: "x", previous, turns: [] });
      const error = await Promise.resolve()
        .then(() => step.run(WITH, context))
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TooleryError);
      expect((error as TooleryError).info.code).toBe("step_failed");
      expect(requests).toEqual([]);
    }
  });
});
