import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { validateManifest } from "@toolery/runtime";
import { checkTool } from "../src/check.ts";
import { main, USAGE } from "../src/cli.ts";
import { newTool } from "../src/new.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "toolery-cli-commands-"));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function write(path: string, text: string | object): void {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof text === "string" ? text : JSON.stringify(text, null, 2));
}

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const TOOL = {
  api: 0,
  id: "echo",
  name: "Echo",
  version: "1.0.0",
  input: ["text"],
  steps: [{ id: "e", use: "./steps/echo.js" }],
  view: { use: "./view/index.html" },
};

describe("newTool", () => {
  it("scaffolds a valid tool that needs no build", () => {
    const tool = newTool("demo-tool", dir);
    expect(tool).toBe(join(dir, "demo-tool"));
    const manifest = validateManifest(JSON.parse(readFileSync(join(tool, "tool.json"), "utf8")));
    expect(manifest).toMatchObject({
      id: "demo-tool",
      name: "Demo tool",
      icon: { symbol: expect.any(String) },
      steps: [{ use: "core/llm" }],
      view: { use: "core/markdown" },
      actions: ["copy", "open-url", "close"],
    });
    for (const file of ["prompts/system.md", "prompts/user.md", "README.md"]) expect(existsSync(join(tool, file)), file).toBe(true);
    expect(readFileSync(join(tool, "prompts", "user.md"), "utf8")).toContain("{{text}}");
    expect(checkTool(tool)).toEqual([]);
  });

  it("lets the user ask follow-up questions about the answer", () => {
    const tool = newTool("asker", dir);
    const manifest = validateManifest(JSON.parse(readFileSync(join(tool, "tool.json"), "utf8")));
    expect(manifest.followUp).toEqual({ step: "answer", mode: "thread" });
    expect(manifest.steps.map((step) => step.id)).toContain("answer");
    expect(readFileSync(join(tool, "README.md"), "utf8")).toContain("followUp");
  });

  it("refuses an invalid id and an existing folder", () => {
    expect(() => newTool("Demo Tool", dir)).toThrow(/not a valid tool id/);
    newTool("demo", dir);
    expect(() => newTool("demo", dir)).toThrow(/already exists/);
  });
});

describe("checkTool", () => {
  it("accepts a step as .js or as the .ts it is built from", () => {
    write("echo/tool.json", TOOL);
    write("echo/steps/echo.ts", "export default { run: () => ({}) };");
    write("echo/view/index.html", "<!doctype html>");
    expect(checkTool(join(dir, "echo"))).toEqual([]);
    rmSync(join(dir, "echo", "steps", "echo.ts"));
    write("echo/steps/echo.js", "exports.default = { run: () => ({}) };");
    expect(checkTool(join(dir, "echo"))).toEqual([]);
  });

  it("lists missing files and TypeScript names", () => {
    write("echo/tool.json", { ...TOOL, steps: [{ id: "e", use: "./steps/echo.js" }, { id: "t", use: "./steps/typed.ts" }] });
    write("echo/steps/typed.ts", "");
    expect(checkTool(join(dir, "echo"))).toEqual([
      './steps/echo.js: no such file, and no "./steps/echo.ts" to build it from',
      './steps/typed.ts: name the file the app loads, "./steps/typed.js"; toolery build makes it from "./steps/typed.ts"',
      "./view/index.html: no such file",
    ]);
  });

  it("lists every problem of an invalid manifest with its path", () => {
    write("bad/tool.json", { ...TOOL, id: "Bad", whith: {} });
    expect(checkTool(join(dir, "bad"))).toEqual([
      expect.stringMatching(/^tool\.json: whith: unknown key/),
      expect.stringMatching(/^tool\.json: id: /),
    ]);
    write("broken/tool.json", "{");
    expect(checkTool(join(dir, "broken"))).toEqual([expect.stringContaining("not valid JSON")]);
    expect(checkTool(join(dir, "none"))).toEqual([expect.stringContaining("has no tool.json")]);
  });
});

describe("toolery", () => {
  it("new, check and build a tool", async () => {
    const created = await run("new", "demo-tool", "--dir", dir);
    expect(created.code).toBe(0);
    expect(created.out).toContain(`Created ${join(dir, "demo-tool")}`);
    expect(created.out).toContain(`npm run toolery -- check ${join(dir, "demo-tool")}`);
    expect(created.out).not.toMatch(/^\s*toolery /m);
    const checked = await run("check", join(dir, "demo-tool"));
    expect(checked).toMatchObject({ code: 0, err: "" });
    expect(checked.out).toContain("no problems");
    const built = await run("build", join(dir, "demo-tool"), "--out", join(dir, "out"));
    expect(built.code).toBe(0);
    expect(built.out).toContain("Built demo-tool");
    expect(readFileSync(join(dir, "out", "demo-tool", "tool.json"), "utf8")).toBe(readFileSync(join(dir, "demo-tool", "tool.json"), "utf8"));
    expect((await run("check", join(dir, "out", "demo-tool"))).code).toBe(0);
  });

  it("builds several tools in one call", async () => {
    newTool("one", dir);
    newTool("two", dir);
    const built = await run("build", join(dir, "one"), join(dir, "two"), "--out", join(dir, "out"));
    expect(built.code).toBe(0);
    for (const id of ["one", "two"]) expect(existsSync(join(dir, "out", id, "tool.json"))).toBe(true);
  });

  it("exits 1 with the problems when a check or a build fails", async () => {
    write("echo/tool.json", TOOL);
    const checked = await run("check", join(dir, "echo"));
    expect(checked.code).toBe(1);
    expect(checked.err).toContain("./steps/echo.js: no such file");
    const built = await run("build", join(dir, "echo"));
    expect(built.code).toBe(1);
    expect(built.err).toContain("does not exist");
  });

  it("exits 2 with the usage for wrong arguments", async () => {
    for (const argv of [[], ["frobnicate"], ["new"], ["check"], ["check", "a", "b"], ["build"], ["build", "x", "--dir", "y"], ["new", "x", "--bogus", "1"], ["build", "x", "--out"]]) {
      const result = await run(...argv);
      expect(result.code, argv.join(" ")).toBe(2);
      expect(`${result.out}${result.err}`).toContain(USAGE);
    }
    expect(await run("help")).toMatchObject({ code: 0, out: USAGE });
  });
});
