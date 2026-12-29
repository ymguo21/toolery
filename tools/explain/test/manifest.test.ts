import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ToolManifest } from "@toolery/protocol";
import { checkTool } from "@toolery/cli";
import { describe, expect, it } from "vitest";

const toolDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(toolDir, "tool.json"), "utf8")) as ToolManifest;
const read = (path: string): string => readFileSync(join(toolDir, path), "utf8");
const placeholders = (text: string): string[] => [...text.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((m) => m[1] as string);
const BOTH = { en: expect.any(String), "zh-Hans": expect.any(String) };

describe("explain manifest", () => {
  it("passes toolery check", () => {
    expect(checkTool(toolDir)).toEqual([]);
  });

  it("names the tool in English and Simplified Chinese, with its icon", () => {
    expect(manifest).toMatchObject({ api: 0, id: "explain", version: "0.3.0", input: ["text"] });
    expect(manifest.name).toEqual({ en: "Explain", "zh-Hans": "解释" });
    expect(manifest.description).toEqual(BOTH);
    expect(manifest.icon).toEqual({ symbol: "lightbulb", color: "orange" });
    expect(manifest.panel).toBeUndefined();
  });

  it("declares the level, language and sendImage parameters", () => {
    const params = manifest.params ?? {};
    expect(Object.keys(params).sort()).toEqual(["language", "level", "sendImage"]);
    expect(params.level).toMatchObject({ type: "enum", default: "plain", label: BOTH });
    if (params.level?.type === "enum") {
      expect(params.level.options.map((o) => o.value)).toEqual(["plain", "expert"]);
      for (const option of params.level.options) expect(option.label).toEqual(BOTH);
    }
    expect(params.language).toMatchObject({ type: "enum", default: "auto" });
    if (params.language?.type === "enum") expect(params.language.options.map((o) => o.value)).toEqual(["auto", "zh-Hans", "en"]);
    expect(params.sendImage).toMatchObject({ type: "boolean", default: true, label: BOTH });
  });

  it("builds the prompt in a step, then asks core/llm with the prompt files", () => {
    expect(manifest.steps.map((s) => [s.id, s.use])).toEqual([
      ["prompt", "./steps/build-prompt.js"],
      ["explain", "core/llm"],
    ]);
    expect(existsSync(join(toolDir, "steps/build-prompt.ts"))).toBe(true);
    expect(manifest.steps[0]?.with).toEqual({ text: "$input.text", level: "$params.level", language: "$params.language", sendImage: "$params.sendImage" });
    expect(manifest.steps[1]?.with).toEqual({
      systemFile: "prompts/system.md",
      promptFile: "prompts/user.md",
      vars: "$steps.prompt.vars",
      image: "$steps.prompt.image",
      temperature: 0.3,
    });
  });

  it("uses exactly the variables the step provides in its prompts", () => {
    const used = new Set([...placeholders(read("prompts/system.md")), ...placeholders(read("prompts/user.md"))]);
    expect([...used].sort()).toEqual(["language", "level", "origin", "tag", "text"]);
    expect(read("prompts/user.md")).toContain("<{{tag}}>\n{{text}}\n</{{tag}}>");
    // Every level is explained to the model.
    for (const level of ["plain", "expert"]) expect(read("prompts/system.md")).toContain(`- ${level}:`);
  });

  it("shows the answer in core/markdown with the level in the toolbar, and asks only for the actions core/markdown uses", () => {
    expect(manifest.view).toEqual({
      use: "core/markdown",
      with: { text: "$steps.explain.text", reasoning: "$steps.explain.reasoning", speak: "$input.text", params: ["level"] },
    });
    expect(manifest.actions).toEqual(["copy", "open-url", "speak", "close"]);
  });

  it("takes follow-ups on the explain step", () => {
    expect(manifest.followUp).toEqual({ step: "explain", placeholder: BOTH });
  });
});
