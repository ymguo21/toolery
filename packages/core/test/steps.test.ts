import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TooleryError, type StepContext, type StepDefinition } from "@toolery/protocol";
import { buildStep } from "@toolery/cli";
import { PACKAGE_DIR, REPO_ROOT } from "../scripts/build.ts";
import { StepLoader, evaluateStepScript } from "../src/steps.ts";

const run = (definition: StepDefinition, input: object): unknown => definition.run(input as never, {} as StepContext);

describe("evaluateStepScript", () => {
  it("accepts every CommonJS export shape", () => {
    const shapes = [
      'exports.default = { name: "a", run: () => ({ v: 1 }) };',
      'module.exports.default = { name: "a", run: () => ({ v: 1 }) };',
      'module.exports = { name: "a", run: () => ({ v: 1 }) };',
      'Object.defineProperty(exports, "__esModule", { value: true }); exports.default = { name: "a", run: () => ({ v: 1 }) };',
    ];
    for (const source of shapes) expect(run(evaluateStepScript(source, "s.js", "u"), {})).toEqual({ v: 1 });
  });

  it("gives steps the core's own protocol package and nothing else", () => {
    const definition = evaluateStepScript(
      `const p = require("@toolery/protocol");
       exports.default = p.defineStep({ name: "t", run() { throw new p.TooleryError({ code: "quota", message: "q" }); } });`,
      "t.js",
      "u",
    );
    expect(() => run(definition, {})).toThrow(TooleryError);
    expect(() => evaluateStepScript('require("node:fs"); exports.default = {};', "fs.js", "u")).toThrowError(
      expect.objectContaining({ info: expect.objectContaining({ code: "step_not_found", message: expect.stringContaining('may only require "@toolery/protocol"') }) }),
    );
  });

  it("runs in strict mode at global scope", () => {
    expect(() => evaluateStepScript("undeclared = 1; exports.default = { run() {} };", "s.js", "u")).toThrow(/failed while loading/);
    const definition = evaluateStepScript("exports.default = { run() { return { t: typeof evaluateStepScript } } };", "s.js", "u");
    expect(run(definition, {})).toEqual({ t: "undefined" });
  });

  it("reports syntax errors, throwing bodies and missing exports as step_not_found", () => {
    for (const source of ["exports.default = {", 'throw new Error("boom")', "exports.default = { name: 'x' };", "exports.default = 5;", ""]) {
      expect(() => evaluateStepScript(source, "bad.js", "u")).toThrowError(expect.objectContaining({ info: expect.objectContaining({ code: "step_not_found" }) }));
    }
  });

  it("uses the host's evaluator when given one, with a source URL", () => {
    const seen: string[] = [];
    const definition = evaluateStepScript("exports.default = { run: () => ({}) };", "s.js", "toolery-step://f/s.js", (source, url) => {
      seen.push(url);
      return (0, eval)(source);
    });
    expect(typeof definition.run).toBe("function");
    expect(seen).toEqual(["toolery-step://f/s.js"]);
    expect(() => evaluateStepScript("", "s.js", "u", () => 42)).toThrow(/did not evaluate to a function/);
  });
});

describe("StepLoader", () => {
  function loader(files: { [path: string]: string }, extra: Partial<ConstructorParameters<typeof StepLoader>[0]> = {}) {
    const reads: string[] = [];
    const instance = new StepLoader({
      readText: async (folder, path) => {
        reads.push(`${folder}|${path}`);
        const text = files[path];
        if (text === undefined) throw new TooleryError({ code: "step_failed", message: `no ${path}` });
        return text;
      },
      ...extra,
    });
    return { instance, reads };
  }

  it("reads a step script from the tool folder and evaluates it", async () => {
    const { instance, reads } = loader({ "./steps/a.js": "exports.default = { run: () => ({ a: 1 }) };" });
    expect(run(await instance.load("bundled/x", "./steps/a.js"), {})).toEqual({ a: 1 });
    expect(reads).toEqual(["bundled/x|./steps/a.js"]);
  });

  it("refuses TypeScript without reading it and says to run toolery build", async () => {
    const { instance, reads } = loader({ "./steps/a.ts": "exports.default = { run: () => ({}) }" });
    await expect(instance.load("user/x", "./steps/a.ts")).rejects.toMatchObject({
      info: { code: "step_not_found", message: expect.stringMatching(/TypeScript.*"\.\/steps\/a\.js".*toolery build/) },
    });
    expect(reads).toEqual([]);
  });

  it("caches by folder, path and source text", async () => {
    const files = { "./s.js": "exports.default = { run: () => ({ n: 1 }) };" };
    const { instance, reads } = loader(files);
    const first = await instance.load("user/x", "./s.js");
    expect(await instance.load("user/x", "./s.js")).toBe(first);
    files["./s.js"] = "exports.default = { run: () => ({ n: 2 }) };";
    const changed = await instance.load("user/x", "./s.js");
    expect(changed).not.toBe(first);
    expect(run(changed, {})).toEqual({ n: 2 });
    expect(reads).toHaveLength(3);
  });

  it("passes the read failure through", async () => {
    const { instance } = loader({});
    await expect(instance.load("user/x", "./missing.js")).rejects.toMatchObject({ info: { code: "step_failed" } });
  });
});

describe("step scripts from buildStep", () => {
  it("turns a TypeScript step into a step script the loader accepts", async () => {
    const script = await buildStep(join(REPO_ROOT, "tools", "formula-latex", "steps", "clean-latex.ts"));
    expect(script).toContain('require("@toolery/protocol")');
    expect(script).not.toMatch(/^\s*(import|export)\s/m);
    const definition = evaluateStepScript(script, "clean-latex.js", "u");
    expect(run(definition, { text: "```latex\nE = mc^2\n```" })).toMatchObject({ latex: "E = mc^2" });
    // The step throws the core's TooleryError class.
    expect(() => run(definition, { text: "" })).toThrow(TooleryError);
  });

  it("writes the output file and bundles relative imports", async () => {
    const dir = join(PACKAGE_DIR, "dist", "test-build", "step");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "helper.ts"), "export const twice = (s: string): string => s + s;\n");
    writeFileSync(
      join(dir, "step.ts"),
      'import { defineStep } from "@toolery/protocol";\nimport { twice } from "./helper.ts";\nexport default defineStep<{ s: string }, { out: string }>({ name: "twice", run: (input) => ({ out: twice(input.s) }) });\n',
    );
    const out = join(dir, "step.js");
    await buildStep(join(dir, "step.ts"), out);
    const { readFileSync } = await import("node:fs");
    expect(run(evaluateStepScript(readFileSync(out, "utf8"), "step.js", "u"), { s: "ab" })).toEqual({ out: "abab" });
  });
});
