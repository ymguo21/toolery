import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  FOLLOW_UP_NOTE,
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
const output = (text: string): JsonObject => ({ text, reasoning: null, finishReason: "stop" });
/** The follow-up's system prompt: the tool's, the follow-up note, the step's own note. */
const FOLLOW_UP_SYSTEM = `${SYSTEM}\n\n${FOLLOW_UP_NOTE}\n\n${EDIT_NOTE}`;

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
      "A requested change may alter the formula itself (its notation, layout, symbols or content): make it inside the tags even where the instructions above say to reproduce what is written. The other rules for the LaTeX still apply: LaTeX only, as KaTeX supports it.",
    );
    expect(SYSTEM).toMatch(/Reproduce what is written/);
    expect(SYSTEM).not.toContain(EDIT_NOTE);
  });

  it("changes a screenshot's LaTeX on request: the same first message, the conversation, the follow-up note with its own", async () => {
    const followUp: StepFollowUp = {
      instruction: "align at the equals signs",
      current: output("x_n + 1"),
      original: output("x_m + 1"),
      turns: [{ kind: "revision", instruction: "the subscript is n, not m", output: output("x_n + 1"), note: "Fixed.", undone: false }],
    };
    const { context, requests, partials } = setup(screenshot, followUp, "<revised_result>\n\\begin{aligned}x_n &= 1\\end{aligned}\n</revised_result>\nAligned.");
    expect(await step.run(WITH, context)).toEqual({
      kind: "revision",
      output: { text: "\\begin{aligned}x_n &= 1\\end{aligned}", reasoning: null, finishReason: "stop" },
      note: "Aligned.",
    });
    expect(requests).toEqual([
      {
        system: FOLLOW_UP_SYSTEM,
        messages: [
          { role: "user", content: [{ type: "image", image: IMAGE }, { type: "text", text: PROMPT }] },
          { role: "assistant", content: "x_m + 1" },
          { role: "user", content: "the subscript is n, not m" },
          { role: "assistant", content: "<revised_result>\nx_n + 1\n</revised_result>\nFixed." },
          { role: "user", content: "align at the equals signs" },
        ],
        temperature: 0,
      },
    ]);
    expect(partials.at(-1)).toMatchObject({ kind: "revision", note: "Aligned." });
  });

  it("answers a question about typed LaTeX: the user's LaTeX as the first message, without the image prompt", async () => {
    const followUp: StepFollowUp = { instruction: "What is m here?", current: output("x_m + 1"), original: output("x_m + 1"), turns: [] };
    const { context, requests, reads } = setup(typed, followUp, "An index.");
    expect(await step.run(WITH, context)).toEqual({ kind: "answer", text: "An index." });
    expect(requests).toEqual([
      {
        system: FOLLOW_UP_SYSTEM,
        messages: [
          { role: "user", content: "x_m + 1" },
          { role: "assistant", content: "x_m + 1" },
          { role: "user", content: "What is m here?" },
        ],
        temperature: 0,
      },
    ]);
    expect(reads).toEqual(["prompts/system.md"]);
  });

  it("edits typed LaTeX on request", async () => {
    const followUp: StepFollowUp = { instruction: "rename x to t", current: output("x_m + 1"), original: output("x_m + 1"), turns: [] };
    const { context } = setup(typed, followUp, "<revised_result>\nt_m + 1\n</revised_result>");
    expect(await step.run(WITH, context)).toEqual({ kind: "revision", output: output("t_m + 1"), note: null });
  });

  it("fails with step_failed when the version to revise has no text", async () => {
    for (const current of [{}, { text: "  " }, { text: 3 }] as JsonObject[]) {
      const { context, requests } = setup(screenshot, { instruction: "x", current, original: output("a"), turns: [] });
      const error = await Promise.resolve()
        .then(() => step.run(WITH, context))
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TooleryError);
      expect((error as TooleryError).info.code).toBe("step_failed");
      expect(requests).toEqual([]);
    }
  });
});
