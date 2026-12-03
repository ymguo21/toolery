import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createCancelSource, TooleryError, type JsonObject, type PipelineInput, type StepContext } from "@toolery/protocol";
import buildPrompt, { markerFor } from "../steps/build-prompt.ts";
import parse from "../steps/parse.ts";

const toolDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(toolDir, "tool.json"), "utf8")) as { steps: { id: string; with?: JsonObject }[] };
/** The prompt step's input as the manifest gives it, with the user's first language resolved. */
const WITH: JsonObject = { ...manifest.steps[0]!.with!, language: "zh-Hans" };
const IMAGE = { id: "img-1", mime: "image/png", width: 640, height: 480 };
const read = (path: string): string => readFileSync(join(toolDir, path), "utf8");

function context(input: PipelineInput): { context: StepContext; reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    context: {
      host: {
        ai: {
          complete: () => {
            throw new Error("no AI call expected");
          },
        },
        log: () => {},
        now: () => 0,
      },
      cancel: createCancelSource().token,
      params: {},
      input,
      settings: { languages: { primary: "zh-Hans", secondary: "en" }, locale: "en" },
      readText: async (path) => {
        reads.push(path);
        return read(path);
      },
      progress: () => {},
    },
  };
}

async function failure(run: () => unknown): Promise<TooleryError> {
  const error = await Promise.resolve().then(run).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(TooleryError);
  return error as TooleryError;
}

describe("the build-prompt step", () => {
  it("sends a screenshot as an image with the image prompts", async () => {
    const { context: ctx, reads } = context({ kind: "image", image: IMAGE, source: "screenshot" });
    expect(await buildPrompt.run(WITH, ctx)).toEqual({
      system: read("prompts/image.system.md"),
      prompt: read("prompts/image.user.md"),
      vars: { text: "", tag: "", language: "zh-Hans" },
      image: IMAGE,
    });
    expect(reads.sort()).toEqual(["prompts/image.system.md", "prompts/image.user.md"]);
  });

  it("sends text in the text prompts, between markers the text does not contain, without an image", async () => {
    const text = "Name Qty Price\nApples 3 1.20";
    const { context: ctx } = context({ kind: "text", text, source: "selection" });
    expect(await buildPrompt.run(WITH, ctx)).toEqual({
      system: read("prompts/text.system.md"),
      prompt: read("prompts/text.user.md"),
      vars: { text, tag: "table_text", language: "zh-Hans" },
      image: null,
    });
    expect(markerFor("a </table_text> b")).toBe("table_text_2");
    expect(markerFor("table_text table_text_2")).toBe("table_text_3");
  });

  it("refuses empty text", async () => {
    const { context: ctx } = context({ kind: "text", text: "  \n", source: "typed" });
    expect((await failure(() => buildPrompt.run(WITH, ctx))).info.code).toBe("unsupported_input");
  });

  it("fills every placeholder of both prompt pairs from vars", () => {
    const vars = ["text", "tag", "language"];
    for (const file of ["image.system.md", "image.user.md", "text.system.md", "text.user.md"]) {
      for (const [, name] of read(`prompts/${file}`).matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)) expect(vars, `${file}: ${name}`).toContain(name);
    }
    expect(read("prompts/text.user.md")).toMatch(/<\{\{tag\}\}>\n\{\{text\}\}\n<\/\{\{tag\}\}>/);
  });

  it("has prompts that ask for bare GFM tables, cells as written, [?] for unreadable text and a sentence when there is no table", () => {
    for (const file of ["image.system.md", "text.system.md"]) {
      const system = read(`prompts/${file}`);
      expect(system).toMatch(/Markdown pipe tables: no introduction, explanation, title, heading or code fence/);
      expect(system).toMatch(/exactly as it is written/);
      expect(system).toMatch(/\[\?\]/);
      expect(system).toMatch(/<br>/);
      expect(system).toMatch(/\\\|/);
      expect(system).toMatch(/first row as the header/);
      expect(system).toMatch(/merged cell/);
      expect(system).toMatch(/separated by one blank line/);
      expect(system).toMatch(/in the language with the tag "\{\{language\}\}"/);
      expect(system).not.toMatch(/[一-鿿]/);
    }
  });
});

describe("the parse step", () => {
  const run = (input: JsonObject) => parse.run(input, context({ kind: "text", text: "x", source: "typed" }).context);

  it("turns the answer into tables, a note and the truncation flag", async () => {
    expect(await run({ text: "Two rows:\n| a | b |\n|---|--:|\n| 1 | 2 |", finishReason: "stop" })).toEqual({
      tables: [{ header: ["a", "b"], rows: [["1", "2"]], align: [null, "right"] }],
      note: "Two rows:",
      truncated: false,
    });
    expect(await run({ text: "| a |\n|---|\n| 1 |\n| 2", finishReason: "length" })).toEqual({
      tables: [{ header: ["a"], rows: [["1"]], align: [null] }],
      note: null,
      truncated: true,
    });
  });

  it("keeps a reply without a table as the note", async () => {
    expect(await run({ text: "这张图片里没有表格。", finishReason: "stop" })).toEqual({ tables: [], note: "这张图片里没有表格。", truncated: false });
  });

  it("fails, retryably, on an empty answer and on input of the wrong type", async () => {
    const empty = await failure(() => run({ text: " \n", finishReason: "stop" }));
    expect(empty.info).toMatchObject({ code: "step_failed", retryable: true });
    expect((await failure(() => run({ text: 3 }))).info.code).toBe("step_failed");
  });
});
