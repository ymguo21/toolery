import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ActionName, Json, JsonObject, ToolManifest, StepContext, StepSpec } from "@toolery/protocol";
import { composeText, steps as diffSteps } from "@toolery/steps-diff";
import { checkTool } from "@toolery/cli";

const folder = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(folder, "tool.json"), "utf8")) as ToolManifest;
const read = (path: string): string => readFileSync(join(folder, path), "utf8");

const STEP_ID = /^[a-z0-9-]+$/;
const RESERVED = new Set(["input", "params", "steps", "event", "settings"]);
const ACTIONS: ActionName[] = ["copy", "replace-selection", "insert-after-selection", "open-url", "speak", "close"];
/** Fields the core/diff-review view sends with "explain" (see packages/view-kit/views/diff-review/app.ts). */
const EXPLAIN_PAYLOAD = new Set(["changeId", "before", "after", "context", "contextAfter", "locale"]);
/** Output fields of the steps this tool uses. */
const OUTPUTS: Record<string, Set<string>> = {
  "core/llm": new Set(["text", "reasoning", "finishReason"]),
  "core/clean-rewrite": new Set(["text", "cleaned"]),
  "core/diff": new Set(["segments", "changes", "identical", "changeRatio", "largeChange", "coarse"]),
};

function references(value: Json | undefined, out: string[] = []): string[] {
  if (typeof value === "string" && value.startsWith("$") && !value.startsWith("$$")) out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => references(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => references(v, out));
  return out;
}

function placeholders(text: string): Set<string> {
  return new Set([...text.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((m) => m[1] as string));
}

function checkReference(ref: string, known: Map<string, string>, inHandler: boolean): void {
  const [root, name, field, ...rest] = ref.slice(1).split(".");
  expect(rest, ref).toEqual([]);
  switch (root) {
    case "input":
      expect(name, ref).toBe("text");
      break;
    case "params":
      expect(Object.keys(manifest.params ?? {}), ref).toContain(name);
      break;
    case "steps": {
      const use = known.get(name ?? "");
      expect(use, `${ref} names an earlier step`).toBeDefined();
      if (field) expect([...(OUTPUTS[use ?? ""] ?? [])], ref).toContain(field);
      break;
    }
    case "event":
      expect(inHandler, `${ref} only inside "on"`).toBe(true);
      expect([...EXPLAIN_PAYLOAD], ref).toContain(name);
      break;
    case "settings":
      expect(["locale", "theme", "languages"], ref).toContain(name);
      break;
    default:
      throw new Error(`unknown reference root in ${ref}`);
  }
}

function checkStepList(list: StepSpec[], inHandler: boolean, known: Map<string, string>): void {
  const ids = new Set<string>();
  for (const step of list) {
    expect(step.id).toMatch(STEP_ID);
    expect(RESERVED.has(step.id)).toBe(false);
    expect(ids.has(step.id), `duplicate id ${step.id}`).toBe(false);
    ids.add(step.id);
    expect(step.use).toMatch(/^(core\/[a-z0-9-]+|\.\/.+)$/);
    for (const ref of references(step.with as Json)) checkReference(ref, known, inHandler);
    if (step.use === "core/llm") checkLlmStep(step);
    known.set(step.id, step.use);
  }
}

function checkLlmStep(step: StepSpec): void {
  const w = (step.with ?? {}) as JsonObject;
  expect(("system" in w ? 1 : 0) + ("systemFile" in w ? 1 : 0), `${step.id}: system xor systemFile`).toBeLessThanOrEqual(1);
  expect(("prompt" in w ? 1 : 0) + ("promptFile" in w ? 1 : 0), `${step.id}: prompt xor promptFile`).toBe(1);
  const texts: string[] = [];
  for (const key of ["systemFile", "promptFile"] as const) {
    const path = w[key];
    if (typeof path !== "string") continue;
    expect(existsSync(join(folder, path)), `${step.id}: ${path} exists`).toBe(true);
    texts.push(read(path));
  }
  for (const key of ["system", "prompt"] as const) if (typeof w[key] === "string") texts.push(w[key] as string);
  const used = new Set(texts.flatMap((t) => [...placeholders(t)]));
  const vars = Object.keys((w.vars ?? {}) as JsonObject);
  for (const name of used) expect(vars, `${step.id}: var for {{${name}}}`).toContain(name);
  for (const name of vars) expect(used.has(name), `${step.id}: var ${name} is used`).toBe(true);
}

describe("grammar-review manifest", () => {
  it("passes toolery check", () => {
    expect(checkTool(folder)).toEqual([]);
  });

  it("has the required top-level fields", () => {
    expect(manifest.api).toBe(0);
    expect(manifest.id).toBe("grammar-review");
    expect(manifest.id).toMatch(STEP_ID);
    expect(typeof manifest.version).toBe("string");
    expect(manifest.input).toEqual(["text"]);
    expect(manifest.name).toMatchObject({ en: expect.any(String), "zh-Hans": expect.any(String) });
  });

  it("runs core/llm, core/clean-rewrite and core/diff in order", () => {
    expect(manifest.steps.map((s) => s.use)).toEqual(["core/llm", "core/clean-rewrite", "core/diff"]);
    expect((manifest.steps[1]?.with as JsonObject).finishReason).toBe("$steps.fix.finishReason");
  });

  it("has valid step lists, references and prompt variables", () => {
    const known = new Map<string, string>();
    checkStepList(manifest.steps, false, known);
    for (const [event, list] of Object.entries(manifest.on ?? {})) {
      expect(event).toMatch(/^[a-z][a-z0-9-]*$/);
      checkStepList(list, true, new Map(known));
    }
    for (const ref of references(manifest.view.with as Json)) checkReference(ref, known, false);
  });

  it("corrects English, and treats text in another language as an error to fix", () => {
    const system = read("prompts/correct.system.md");
    expect(system).toContain("editor of English");
    expect(system).toContain("Anything that is not English is an error, at both levels");
    expect(system).not.toMatch(/nothing is translated|stays mixed/);
    expect(read("prompts/correct.user.md")).toContain("becomes English");
    expect(read("prompts/explain.system.md")).toContain("text that was not English");
  });

  it("handles explain with core/llm", () => {
    const handler = manifest.on?.explain;
    expect(handler).toHaveLength(1);
    expect(handler?.[0]?.use).toBe("core/llm");
  });

  it("declares the strength and explanation language parameters", () => {
    const params = manifest.params ?? {};
    for (const [name, spec] of Object.entries(params)) {
      expect(spec.type, name).toBe("enum");
      if (spec.type === "enum") expect(spec.options.map((o) => o.value), name).toContain(spec.default);
    }
    expect(Object.keys(params).sort()).toEqual(["explainLanguage", "strength"]);
    const strength = params.strength;
    if (strength?.type === "enum") {
      const system = read("prompts/correct.system.md");
      for (const option of strength.options) expect(system, `prompt explains ${option.value}`).toContain(`- ${option.value}:`);
    }
    expect(params.explainLanguage?.default).toBe("auto");
  });

  it("lets the user ask about the changes or ask for others, on the fix step", () => {
    expect(Object.keys(manifest.followUp ?? {}).sort()).toEqual(["placeholder", "step"]);
    expect(manifest.followUp?.step).toBe("fix");
    expect(manifest.steps.find((step) => step.id === "fix")?.use).toBe("core/llm");
    const placeholder = manifest.followUp?.placeholder;
    expect(typeof placeholder === "object" && Object.keys(placeholder).sort()).toEqual(["en", "zh-Hans"]);
  });

  it("uses the diff-review view and the allowed actions", () => {
    expect(manifest.view.use).toBe("core/diff-review");
    expect(Object.keys(manifest.view.with ?? {}).sort()).toEqual(["diff", "original", "params", "revised"]);
    expect(manifest.view.with?.params).toEqual(["strength"]);
    expect(manifest.actions).toEqual(["copy", "replace-selection", "close"]);
    for (const action of manifest.actions ?? []) expect(ACTIONS).toContain(action);
  });

  it("asks for the result in tags that clean-rewrite understands", () => {
    const system = read("prompts/correct.system.md");
    const user = read("prompts/correct.user.md");
    expect(system).toContain("<result>");
    expect(system).toContain("</result>");
    const tag = /<(\w+)>\{\{text\}\}<\/\1>/.exec(user)?.[1];
    expect(tag).toBe("proofread_source");
    expect(system).toContain(`<${tag}>`);
  });
});

describe("pipeline simulation with stand-in model replies", () => {
  const context = {} as StepContext;
  const run = async (original: string, reply: string, finishReason = "stop") => {
    const cleaned = await diffSteps["core/clean-rewrite"]!.run({ original, text: reply, finishReason }, context);
    return diffSteps["core/diff"]!.run({ before: original, after: cleaned.text as string }, context);
  };

  it("reviews a tagged reply and keeps the trailing newline", async () => {
    const original = "She go to school.\n";
    const diff = await run(original, "Sure.\n<result>She goes to school.</result>");
    const changes = diff.changes as Array<{ before: string; after: string }>;
    expect(changes.map((c) => [c.before, c.after])).toEqual([["go", "goes"]]);
    expect(composeText(original, diff.changes as never, {}, "accept")).toBe("She goes to school.\n");
  });

  it("reports no changes when the model returns the text unchanged", async () => {
    const diff = await run("Everything is fine.", "<result>Everything is fine.</result>");
    expect(diff.identical).toBe(true);
  });

  it("fails instead of diffing a truncated reply", async () => {
    await expect(run("A long text here.", "<result>A long", "length")).rejects.toMatchObject({ info: { code: "step_failed" } });
  });
});
