import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { ToolManifest, StepSpec } from "@toolery/protocol";
import { checkTool } from "@toolery/cli";
import { describe, expect, it } from "vitest";
import cleanStep from "../steps/clean-latex.ts";

const toolDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(toolDir, "tool.json"), "utf8")) as ToolManifest;

const RESERVED_IDS = new Set(["input", "params", "steps", "event", "settings"]);

function references(value: unknown): string[] {
  if (typeof value === "string") return value.startsWith("$") && !value.startsWith("$$") ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(references);
  if (value && typeof value === "object") return Object.values(value).flatMap(references);
  return [];
}

/** A relative path inside the tool folder, resolved; null when it escapes. */
function insideTool(path: string): string | null {
  const resolved = normalize(join(toolDir, path));
  return resolved.startsWith(toolDir) ? resolved : null;
}

describe("tool.json", () => {
  it("has the required top-level fields", () => {
    expect(manifest.api).toBe(0);
    expect(manifest.id).toBe("formula-latex");
    expect(manifest.id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.name).toMatchObject({ en: expect.any(String), "zh-Hans": expect.any(String) });
    expect(manifest.input).toEqual(["image", "text"]);
    expect(manifest.actions).toEqual(["copy", "close"]);
    expect(manifest.view.use).toBe("./view/index.html");
  });

  it("passes toolery check", () => {
    expect(checkTool(toolDir)).toEqual([]);
  });

  it("recognizes the image and then cleans the reply", () => {
    expect(manifest.steps.map((s) => s.use)).toEqual(["./steps/recognize.js", "./steps/clean-latex.js"]);
    const [recognize, clean] = manifest.steps as [StepSpec, StepSpec];
    expect(recognize.with).toMatchObject({ systemFile: "prompts/system.md", promptFile: "prompts/user.md" });
    expect(clean.with).toEqual({ text: `$steps.${recognize.id}.text` });
  });

  it("lets the user ask about the formula or change it, on recognize", () => {
    expect(Object.keys(manifest.followUp ?? {}).sort()).toEqual(["placeholder", "step"]);
    expect(manifest.followUp?.step).toBe("recognize");
    const placeholder = manifest.followUp?.placeholder;
    expect(typeof placeholder === "object" && Object.keys(placeholder).sort()).toEqual(["en", "zh-Hans"]);
  });

  it("uses unique, well-formed step ids", () => {
    const ids = manifest.steps.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
      expect(RESERVED_IDS.has(id)).toBe(false);
    }
  });

  it("only refers to the input and to earlier steps", () => {
    const seen = new Set<string>();
    for (const step of manifest.steps) {
      for (const ref of references(step.with)) {
        const [root, name] = ref.slice(1).split(".");
        if (root === "steps") expect(seen.has(name!), `${step.id} → ${ref}`).toBe(true);
        else expect(root).toBe("input");
      }
      seen.add(step.id);
    }
    for (const ref of references(manifest.view.with)) {
      const [root, name] = ref.slice(1).split(".");
      expect(root === "input" || (root === "steps" && seen.has(name!)), ref).toBe(true);
    }
  });

  it("passes the props its view expects", () => {
    expect(manifest.view.with).toMatchObject({ latex: "$steps.clean.latex", image: "$input.image?" });
  });

  it("points at files that exist inside the tool", () => {
    const llm = manifest.steps[0]!.with!;
    for (const file of [llm.systemFile, llm.promptFile, manifest.steps[1]!.use.replace(/\.js$/, ".ts"), manifest.view.use]) {
      const path = insideTool(String(file));
      expect(path, String(file)).not.toBeNull();
      expect(existsSync(path!), String(file)).toBe(true);
    }
  });

  it("has English prompts that ask for bare LaTeX", () => {
    const llm = manifest.steps[0]!.with!;
    const system = readFileSync(insideTool(String(llm.systemFile))!, "utf8");
    expect(system).toMatch(/LaTeX source only/);
    expect(system).toMatch(/aligned/);
    expect(system).toMatch(/\\text\{/);
    expect(system).not.toMatch(/[一-鿿]/);
    expect(readFileSync(insideTool(String(llm.promptFile))!, "utf8").trim().length).toBeGreaterThan(0);
  });

  it("default-exports a step definition", () => {
    expect(cleanStep.name).toBe("formula-latex/clean-latex");
    expect(typeof cleanStep.run).toBe("function");
  });
});
