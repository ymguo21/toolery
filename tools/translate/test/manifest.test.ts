import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ToolManifest, StepSpec } from "@toolery/protocol";
import { checkTool } from "@toolery/cli";
import { describe, expect, it } from "vitest";
import { PROMPT_FILES } from "../steps/build-prompt.ts";

const toolDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const raw = readFileSync(join(toolDir, "tool.json"), "utf8");
const manifest = JSON.parse(raw) as ToolManifest;

const CORE_STEPS = new Set(["core/normalize-text", "core/detect-language", "core/pick-target-language", "core/llm"]);
const RESERVED_IDS = new Set(["input", "params", "steps", "event"]);

/** Every "$…" reference in a JSON value. */
function references(value: unknown): string[] {
  if (typeof value === "string") return value.startsWith("$") && !value.startsWith("$$") ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(references);
  if (value && typeof value === "object") return Object.values(value).flatMap(references);
  return [];
}

describe("tool.json", () => {
  it("parses and has the required fields", () => {
    expect(manifest.api).toBe(0);
    expect(manifest.id).toBe("translate");
    expect(manifest.input).toEqual(["text"]);
    expect(manifest.view.use).toBe("./view/index.html");
    expect(manifest.actions).toEqual(["copy", "replace-selection", "speak", "close"]);
  });

  it("runs the steps in the agreed order", () => {
    expect(manifest.steps.map((s) => s.use)).toEqual([
      "core/normalize-text",
      "core/detect-language",
      "core/pick-target-language",
      "./steps/build-prompt.js",
      "core/llm",
    ]);
  });

  it("has unique, well-formed step ids", () => {
    const ids = manifest.steps.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9-]+$/);
      expect(RESERVED_IDS.has(id)).toBe(false);
    }
  });

  it("passes toolery check", () => {
    expect(checkTool(toolDir)).toEqual([]);
  });

  it("refers only to known core steps and files that exist", () => {
    for (const step of manifest.steps) {
      if (step.use.startsWith("./")) expect(existsSync(join(toolDir, step.use.replace(/\.js$/, ".ts"))), step.use).toBe(true);
      else expect(CORE_STEPS.has(step.use), step.use).toBe(true);
    }
    for (const files of Object.values(PROMPT_FILES)) {
      expect(existsSync(join(toolDir, files.system)), files.system).toBe(true);
      expect(existsSync(join(toolDir, files.user)), files.user).toBe(true);
    }
  });

  it("references only parameters that exist and steps that ran earlier", () => {
    const params = new Set(Object.keys(manifest.params ?? {}));
    const seen = new Set<string>();
    const check = (ref: string, earlier: Set<string>): void => {
      const [root, name] = ref.slice(1).split(".");
      if (root === "params") expect(params.has(name ?? ""), ref).toBe(true);
      else if (root === "steps") expect(earlier.has(name ?? ""), ref).toBe(true);
      else expect(root, ref).toBe("input");
    };
    for (const step of manifest.steps as StepSpec[]) {
      for (const ref of references(step.with)) check(ref, seen);
      seen.add(step.id);
    }
    for (const ref of references(manifest.view.with)) check(ref, seen);
  });

  it("gives the view exactly the agreed props", () => {
    expect(Object.keys(manifest.view.with ?? {}).sort()).toEqual(
      ["kind", "reasoning", "source", "sourceLanguage", "targetLanguage", "translation"].sort(),
    );
  });

  it("lets build-prompt pick the prompts and the image", () => {
    const llm = manifest.steps.find((s) => s.use === "core/llm");
    const input = llm?.with ?? {};
    expect(input.image).toBe("$steps.prompt.image");
    expect(["system" in input, "systemFile" in input].filter(Boolean)).toHaveLength(1);
    expect(["prompt" in input, "promptFile" in input].filter(Boolean)).toHaveLength(1);
  });

  it("lets the user ask about the translation or change it, on the translate step", () => {
    expect(Object.keys(manifest.followUp ?? {}).sort()).toEqual(["placeholder", "step"]);
    expect(manifest.followUp?.step).toBe("translate");
    const placeholder = manifest.followUp?.placeholder;
    expect(typeof placeholder === "object" && Object.keys(placeholder).sort()).toEqual(["en", "zh-Hans"]);
  });

  it("declares the parameters with valid defaults", () => {
    const target = manifest.params?.target;
    expect(target?.type).toBe("enum");
    if (target?.type === "enum") {
      expect(target.default).toBe("auto");
      const values = target.options.map((o) => o.value);
      expect(values).toContain("auto");
      expect(new Set(values).size).toBe(values.length);
      expect(values).toEqual(["auto", "zh-Hans", "en"]);
    }
    expect(manifest.params?.removeLineBreaks).toMatchObject({ type: "boolean", default: true });
  });

  it("has English prompt files that use only the variables the step provides", () => {
    const provided = new Set(["text", "sourceLanguage", "targetLanguage", "tag"]);
    for (const files of Object.values(PROMPT_FILES)) {
      for (const path of [files.system, files.user]) {
        const content = readFileSync(join(toolDir, path), "utf8");
        const used = [...content.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] ?? "");
        for (const name of used) expect(provided.has(name), `${path}: {{${name}}}`).toBe(true);
        expect(content).not.toMatch(/[一-鿿]/);
      }
      const user = readFileSync(join(toolDir, files.user), "utf8");
      // The screenshot prompt goes with the image, not the recognised text.
      if (files === PROMPT_FILES.screenshot) {
        expect(user).not.toContain("{{text}}");
        continue;
      }
      expect(user).toContain("{{text}}");
      expect(user).toContain("<{{tag}}>");
    }
  });
});
