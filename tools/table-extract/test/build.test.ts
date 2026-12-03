import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTool, type ToolBuildReport } from "@toolery/cli";

const toolDir = join(dirname(fileURLToPath(import.meta.url)), "..");
let out: string;
let report: ToolBuildReport;

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "table-extract-build-"));
  report = await buildTool(toolDir, { out });
}, 120_000);

afterAll(() => rmSync(out, { recursive: true, force: true }));

describe("toolery build", () => {
  it("writes the manifest unchanged, the step scripts, the prompts and the view", () => {
    expect(report.outDir).toBe(join(out, "table-extract"));
    expect(readFileSync(join(report.outDir, "tool.json"), "utf8")).toBe(readFileSync(join(toolDir, "tool.json"), "utf8"));
    expect(report.steps.sort()).toEqual(["steps/build-prompt.js", "steps/parse.js"]);
    expect(readFileSync(join(report.outDir, "prompts", "text.user.md"), "utf8")).toContain("{{text}}");
    const files = report.view!.files.map((f) => f.path);
    expect(files).toEqual(expect.arrayContaining(["index.html", "main.js", "style.css", "THIRD_PARTY_LICENSES.txt"]));
  });

  it("bundles the shared table module into the parse step", () => {
    const step = readFileSync(join(report.outDir, "steps", "parse.js"), "utf8");
    expect(step).toMatch(/require\("@toolery\/protocol"\)/);
    expect(step).toContain("<br");
  });

  it("keeps Markdown and math out of the view", () => {
    for (const name of ["markdown-it", "katex", "highlight.js"]) expect(Object.keys(report.view!.packages)).not.toContain(name);
  });
});
