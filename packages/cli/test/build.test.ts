import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as protocol from "@toolery/protocol";
import { buildStep, buildTool, buildView, checkNoNetwork } from "../src/build.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "toolery-cli-build-"));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function write(path: string, text: string | object): void {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof text === "string" ? text : JSON.stringify(text, null, 2));
}

function tree(root: string): string[] {
  const walk = (current: string): string[] =>
    readdirSync(current, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(current, entry.name)) : [relative(root, join(current, entry.name))],
    );
  return walk(root).sort();
}

/** Evaluates a step script the way a host does: a CommonJS body with only "@toolery/protocol" to require. */
function evaluate(script: string): protocol.StepDefinition {
  const module: { exports: { default?: unknown } } = { exports: {} };
  const require = (name: string): unknown => {
    if (name === "@toolery/protocol") return protocol;
    throw new Error(`cannot require ${name}`);
  };
  new Function("module", "exports", "require", script)(module, module.exports, require);
  return (module.exports.default ?? module.exports) as protocol.StepDefinition;
}

const STEP = `import { defineStep, TooleryError } from "@toolery/protocol";
import { twice } from "./lib/twice.ts";
export default defineStep<{ s: string }, { out: string }>({
  name: "twice",
  run(input) {
    if (input.s === "") throw new TooleryError({ code: "unsupported_input", message: "empty" });
    return { out: twice(input.s) };
  },
});
`;

const MANIFEST = {
  api: 0,
  id: "sample",
  name: "Sample",
  version: "1.0.0",
  input: ["text"],
  steps: [
    { id: "a", use: "./steps/twice.js", with: { s: "$input.text" } },
    { id: "b", use: "./steps/hand.js", with: { s: "$steps.a.out" } },
  ],
  view: { use: "./view/index.html", with: { text: "$steps.b.out" } },
  on: { again: [{ id: "c", use: "./steps/twice.js", with: { s: "$event.s" } }] },
};

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="style.css"><script src="main.js" defer></script></head><body></body></html>`;

/** A tool with a TypeScript step, a hand-written step, a view to bundle and files a build leaves out. */
function sampleTool(): string {
  write("sample/tool.json", MANIFEST);
  write("sample/README.md", "# Sample\n");
  write("sample/prompts/system.md", "Be brief.\n");
  write("sample/steps/twice.ts", STEP);
  write("sample/steps/lib/twice.ts", "export const twice = (s: string): string => s + s;\n");
  write("sample/steps/hand.js", 'exports.default = { name: "hand", run: (input) => ({ out: String(input.s).toUpperCase() }) };\n');
  write("sample/view/index.html", PAGE);
  write("sample/view/main.ts", 'import { label } from "./label.ts";\ndocument.title = label;\n');
  write("sample/view/label.ts", 'export const label: string = "sample";\n');
  write("sample/view/style.css", "body { color: red; }\n");
  write("sample/test/a.test.ts", "");
  write("sample/package.json", "{}");
  write("sample/tsconfig.json", "{}");
  write("sample/vitest.config.ts", "");
  write("sample/.hidden", "");
  return join(dir, "sample");
}

describe("buildStep", () => {
  it("bundles relative imports into a CommonJS body that requires only the protocol", async () => {
    write("s/lib/twice.ts", "export const twice = (s: string): string => s + s;\n");
    write("s/step.ts", STEP);
    const out = join(dir, "out", "step.js");
    const script = await buildStep(join(dir, "s", "step.ts"), out);
    expect(readFileSync(out, "utf8")).toBe(script);
    expect(script).toContain('require("@toolery/protocol")');
    expect(script).not.toMatch(/^\s*(import|export)\s/m);
    const step = evaluate(script);
    expect(step.run({ s: "ab" }, {} as protocol.StepContext)).toEqual({ out: "abab" });
    // The step throws the host's own TooleryError class.
    expect(() => step.run({ s: "" }, {} as protocol.StepContext)).toThrow(protocol.TooleryError);
  });

  it("fails with the file and the reason", async () => {
    write("bad.ts", "export default { run( };\n");
    await expect(buildStep(join(dir, "bad.ts"))).rejects.toThrow(/Could not build the step .*bad\.ts[\s\S]*bad\.ts:1:/);
    write("fs.ts", 'import { readFileSync } from "node:fs";\nexport default { name: "x", run: () => ({ t: String(readFileSync) }) };\n');
    await expect(buildStep(join(dir, "fs.ts"))).rejects.toThrow(/node:fs/);
  });
});

describe("buildView", () => {
  it("bundles main.ts and style.css next to the page", async () => {
    write("v/index.html", PAGE);
    write("v/main.ts", 'import { label } from "./label.ts";\ndocument.title = label;\n');
    write("v/label.ts", 'export const label: string = "hello";\n');
    write("v/style.css", '@import "./more.css";\nbody { color: red; }\n');
    write("v/more.css", "p { margin: 0; }\n");
    const report = await buildView(join(dir, "v"), join(dir, "out"));
    expect(tree(join(dir, "out"))).toEqual(["index.html", "main.js", "style.css"]);
    expect(readFileSync(join(dir, "out", "main.js"), "utf8")).toContain("hello");
    expect(readFileSync(join(dir, "out", "style.css"), "utf8")).toMatch(/margin:0/);
    expect(report.packages).toEqual({});
    expect(report.files.map((f) => f.path).sort()).toEqual(["index.html", "main.js", "style.css"]);
  });
});

describe("checkNoNetwork", () => {
  it("finds addresses in scripts, styles and pages, and ignores XML namespaces", () => {
    write("v/index.html", '<script src="https://cdn.example/x.js"></script>');
    write("v/style.css", "@import url(https://evil.example/x.css); a{background:url(//cdn.example/a.png)}");
    write("v/main.js", 'const ns = "http://www.w3.org/2000/svg"; fetch("wss://socket.example/");');
    const problems = checkNoNetwork(join(dir, "v"));
    expect(problems).toEqual(
      expect.arrayContaining([
        "index.html: https://cdn.example/x.js",
        "style.css: @import https://evil.example/x.css",
        "style.css: url(//cdn.example/a.png)",
        "main.js: wss://socket.example/",
      ]),
    );
    expect(problems.join("\n")).not.toContain("w3.org");
    rmSync(join(dir, "v"), { recursive: true });
    write("v/main.js", 'const ns = "http://www.w3.org/1998/Math/MathML";');
    expect(checkNoNetwork(join(dir, "v"))).toEqual([]);
  });
});

describe("buildTool", () => {
  it("writes the installable folder: manifest unchanged, data files, step scripts and the bundled view", async () => {
    const tool = sampleTool();
    const report = await buildTool(tool, { out: join(dir, "out") });
    expect(report.id).toBe("sample");
    expect(report.outDir).toBe(join(dir, "out", "sample"));
    expect(report.steps).toEqual(["steps/twice.js"]);
    expect(tree(report.outDir)).toEqual([
      "README.md",
      "prompts/system.md",
      "steps/hand.js",
      "steps/twice.js",
      "tool.json",
      "view/index.html",
      "view/main.js",
      "view/style.css",
    ]);
    expect(readFileSync(join(report.outDir, "tool.json"))).toEqual(readFileSync(join(tool, "tool.json")));
    const twice = evaluate(readFileSync(join(report.outDir, "steps", "twice.js"), "utf8"));
    expect(twice.run({ s: "x" }, {} as protocol.StepContext)).toEqual({ out: "xx" });
  });

  it("writes to the tool's dist folder by default and replaces an earlier build", async () => {
    const tool = sampleTool();
    write("sample/dist/sample/stale.txt", "old");
    const report = await buildTool(tool);
    expect(report.outDir).toBe(join(tool, "dist", "sample"));
    expect(existsSync(join(report.outDir, "stale.txt"))).toBe(false);
    expect(existsSync(join(report.outDir, "view", "main.js"))).toBe(true);
  });

  it("copies a tool that needs no build as it is", async () => {
    write("plain/tool.json", { ...MANIFEST, id: "plain", steps: [{ id: "b", use: "./steps/hand.js" }], view: { use: "core/markdown" }, on: {} });
    write("plain/steps/hand.js", "exports.default = { run: () => ({}) };\n");
    write("plain/prompts/user.md", "{{text}}\n");
    const report = await buildTool(join(dir, "plain"), { out: join(dir, "out") });
    expect(report.steps).toEqual([]);
    expect(report.view).toBeNull();
    expect(tree(report.outDir)).toEqual(["prompts/user.md", "steps/hand.js", "tool.json"]);
  });

  it("refuses manifests that name TypeScript, missing files or are invalid, and leaves no output", async () => {
    const tool = sampleTool();
    const out = join(dir, "out");
    write("sample/tool.json", { ...MANIFEST, steps: [{ id: "a", use: "./steps/twice.ts" }] });
    await expect(buildTool(tool, { out })).rejects.toThrow(/TypeScript file "\.\/steps\/twice\.ts".*"\.\/steps\/twice\.js"/);
    write("sample/tool.json", { ...MANIFEST, steps: [{ id: "a", use: "./steps/missing.js" }] });
    await expect(buildTool(tool, { out })).rejects.toThrow(/"\.\/steps\/missing\.js", which does not exist \(nor "\.\/steps\/missing\.ts"/);
    write("sample/tool.json", { ...MANIFEST, view: { use: "./view/other.html" } });
    await expect(buildTool(tool, { out })).rejects.toThrow(/view "\.\/view\/other\.html", which does not exist/);
    write("sample/tool.json", { ...MANIFEST, whith: {} });
    await expect(buildTool(tool, { out })).rejects.toMatchObject({ info: { code: "invalid_manifest" } });
    write("sample/tool.json", "{ nope");
    await expect(buildTool(tool, { out })).rejects.toMatchObject({ info: { code: "invalid_manifest", message: expect.stringContaining("not valid JSON") } });
    expect(existsSync(join(out, "sample"))).toBe(false);
  });

  it("fails when a step does not build or the view refers to the network", async () => {
    const tool = sampleTool();
    const out = join(dir, "out");
    write("sample/steps/twice.ts", "export default { run( };\n");
    await expect(buildTool(tool, { out })).rejects.toThrow(/Could not build the step/);
    expect(existsSync(join(out, "sample"))).toBe(false);
    write("sample/steps/twice.ts", STEP);
    write("sample/view/style.css", '@import url("https://fonts.example/f.css");\n');
    await expect(buildTool(tool, { out })).rejects.toThrow(/refers to the network[\s\S]*fonts\.example/);
    expect(existsSync(join(out, "sample"))).toBe(false);
  });

  it("writes no absolute path of the build machine into a built tool", async () => {
    const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
    const out = join(dir, "out");
    await buildTool(sampleTool(), { out });
    await buildTool(join(repo, "tools", "translate"), { out });
    const machinePaths = [dir, repo, homedir()];
    for (const file of [...tree(join(out, "sample")).map((f) => join("sample", f)), ...tree(join(out, "translate")).map((f) => join("translate", f))]) {
      const text = readFileSync(join(out, file), "utf8");
      for (const path of machinePaths) expect(text.includes(path), `${file} contains ${path}`).toBe(false);
    }
  });

  it("never writes over the tool's sources", async () => {
    const tool = sampleTool();
    await expect(buildTool(tool, { out: dir })).rejects.toThrow(/replace the tool's own folder/);
    await expect(buildTool(tool, { out: join(tool, "build") })).rejects.toThrow(/inside the tool folder/);
    expect(existsSync(join(tool, "steps", "twice.ts"))).toBe(true);
  });
});
