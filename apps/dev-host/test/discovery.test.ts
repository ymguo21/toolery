import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main as toolery } from "@toolery/cli";
import { FAKE_GENERIC } from "../src/fake-ai.ts";
import { makeHost, runTool, textInput, type TestHost } from "./helpers.ts";

const USER_TOOL = {
  api: 0,
  id: "shout",
  name: "Shout",
  version: "0.0.1",
  input: ["text"],
  steps: [{ id: "upper", use: "./steps/upper.js", with: { text: "$input.text" } }],
  view: { use: "core/markdown", with: { text: "$steps.upper.text" } },
  actions: ["copy", "close"],
};

const quiet = { out: () => {}, err: () => {} };

describe("building and loading tools", () => {
  let t: TestHost;
  afterEach(() => t.cleanup());

  it("builds the bundled tools and loads the built folders", async () => {
    t = makeHost();
    const found = await t.host.discover();
    expect(found.problems).toEqual([]);
    expect(found.tools.map((m) => [m.id, m.source])).toEqual([
      ["explain", "bundled"],
      ["formula-latex", "bundled"],
      ["grammar-review", "bundled"],
      ["table-extract", "bundled"],
      ["translate", "bundled"],
    ]);
    const translate = found.tools.find((m) => m.id === "translate")!;
    expect(translate.builtDir).toBe(join(t.dataDir, "build", "bundled", "translate", "translate"));
    expect(readFileSync(join(translate.builtDir, "tool.json"), "utf8")).toBe(readFileSync(join(translate.dir, "tool.json"), "utf8"));
    for (const file of ["steps/build-prompt.js", "view/index.html", "view/main.js", "view/style.css"]) {
      expect(existsSync(join(translate.builtDir, file)), file).toBe(true);
    }
    expect(existsSync(join(translate.builtDir, "steps", "build-prompt.ts"))).toBe(false);
  });

  it("runs a tool made with toolery new, check and build, with the fake AI", async () => {
    t = makeHost();
    const tools = join(t.dataDir, "tools");
    expect(await toolery(["new", "demo-tool", "--dir", tools], quiet)).toBe(0);
    expect(await toolery(["check", join(tools, "demo-tool")], quiet)).toBe(0);
    expect(await toolery(["build", join(tools, "demo-tool"), "--out", join(t.dataDir, "installed")], quiet)).toBe(0);
    expect(await toolery(["check", join(t.dataDir, "installed", "demo-tool")], quiet)).toBe(0);
    const found = await t.host.discover();
    expect(found.tools.find((m) => m.id === "demo-tool")).toMatchObject({ source: "user" });
    const { final, view } = await runTool(t.host, "demo-tool", textInput("hello"));
    expect(final.status).toBe("done");
    expect(view.lastSnapshot()!.props.text).toBe(FAKE_GENERIC);
    expect(t.host.aiRecords()[0]!.request.messages[0]!.content).toContain("hello");
  });

  it("runs a user tool with its own TypeScript step and rebuilds it when a source file changes", async () => {
    t = makeHost();
    t.write("tools/shout/tool.json", USER_TOOL);
    t.write(
      "tools/shout/steps/upper.ts",
      `import { defineStep } from "@toolery/protocol";
       import { exclaim } from "./lib/exclaim.ts";
       export default defineStep({ name: "shout/upper", run: (input: { text?: unknown }) => ({ text: exclaim(String(input.text).toUpperCase()) }) });`,
    );
    t.write("tools/shout/steps/lib/exclaim.ts", `export const exclaim = (s: string): string => s + "!";`);
    const first = await runTool(t.host, "shout", textInput("hello"));
    expect(first.final.status).toBe("done");
    expect(first.view.lastSnapshot()!.props.text).toBe("HELLO!");

    t.write("tools/shout/steps/lib/exclaim.ts", `export const exclaim = (s: string): string => s + "!!!";`);
    const second = await runTool(t.host, "shout", textInput("hello"));
    expect(second.view.lastSnapshot()!.props.text).toBe("HELLO!!!");
  });

  it("keeps a step's TooleryError code", async () => {
    t = makeHost();
    t.write("tools/shout/tool.json", USER_TOOL);
    t.write(
      "tools/shout/steps/upper.ts",
      `import { defineStep, TooleryError } from "@toolery/protocol";
       export default defineStep({ name: "x", run: () => { throw new TooleryError({ code: "unsupported_input", message: "nope" }); } });`,
    );
    const { final } = await runTool(t.host, "shout", textInput("hello"));
    expect(final.error).toMatchObject({ code: "unsupported_input", message: "nope", step: "upper" });
  });

  it("hides platform globals from steps, as JavaScriptCore would", async () => {
    t = makeHost();
    t.write("tools/shout/tool.json", USER_TOOL);
    t.write("tools/shout/steps/upper.js", `exports.default = { name: "x", run: () => ({ text: typeof process + typeof fetch + typeof setTimeout }) };`);
    const { view } = await runTool(t.host, "shout", textInput("hello"));
    expect(view.lastSnapshot()!.props.text).toBe("undefinedundefinedundefined");
  });

  it("reports a tool that does not build, and keeps the others", async () => {
    t = makeHost();
    t.write("tools/shout/tool.json", USER_TOOL);
    t.write("tools/shout/steps/upper.ts", `import fs from "node:fs"; export default { name: "x", run: () => ({ text: String(fs) }) };`);
    const found = await t.host.discover();
    expect(found.tools.map((m) => m.id)).toEqual(["explain", "formula-latex", "grammar-review", "table-extract", "translate"]);
    expect(found.problems).toEqual([expect.objectContaining({ file: expect.stringContaining("shout/tool.json"), code: "build_failed", toolId: "shout" })]);
    expect(found.problems[0]!.message).toContain("node:fs");
    await expect(t.host.findTool("shout")).rejects.toThrow(/node:fs/);

    t.write("tools/shout/tool.json", { ...USER_TOOL, steps: [{ id: "upper", use: "./steps/upper.ts" }] });
    const typed = await t.host.discover();
    expect(typed.problems[0]!.message).toMatch(/TypeScript file "\.\/steps\/upper\.ts".*"\.\/steps\/upper\.js"/);
  });

  it("refuses manifest paths that leave the folder", async () => {
    t = makeHost();
    t.write("tools/shout/tool.json", { ...USER_TOOL, steps: [{ id: "upper", use: "./steps/../../../escape.js" }] });
    const found = await t.host.discover();
    expect(found.tools.some((m) => m.id === "shout")).toBe(false);
    expect(found.problems).toEqual([expect.objectContaining({ code: "invalid_manifest", message: expect.stringContaining("must not leave the folder") })]);
  });

  it("reports a broken user manifest without losing the others", async () => {
    t = makeHost();
    t.write("tools/broken/tool.json", { api: 0, id: "broken", name: "Broken", version: "1", input: ["text"], steps: [], view: {} });
    t.write("tools/garbage/tool.json", "not json at all");
    t.write("tools/translate-copy/tool.json", { ...USER_TOOL, id: "translate" });
    t.write("tools/translate-copy/steps/upper.js", "exports.default = { run: () => ({}) };");
    const found = await t.host.discover();
    expect(found.tools.map((m) => m.id)).toEqual(["explain", "formula-latex", "grammar-review", "table-extract", "translate"]);
    expect(found.tools.find((m) => m.id === "translate")!.source).toBe("bundled");
    expect(found.problems).toHaveLength(3);
    await expect(t.host.findTool("broken")).rejects.toThrow(/invalid|view/i);
  });
});
