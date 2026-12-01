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
  out = mkdtempSync(join(tmpdir(), "formula-latex-build-"));
  report = await buildTool(toolDir, { out });
}, 120_000);

afterAll(() => rmSync(out, { recursive: true, force: true }));

describe("toolery build", () => {
  it("writes the manifest unchanged, the step scripts and the view", () => {
    expect(report.outDir).toBe(join(out, "formula-latex"));
    expect(readFileSync(join(report.outDir, "tool.json"), "utf8")).toBe(readFileSync(join(toolDir, "tool.json"), "utf8"));
    expect(report.steps.sort()).toEqual(["steps/clean-latex.js", "steps/recognize.js"]);
    const files = report.view!.files.map((f) => f.path);
    expect(files).toEqual(expect.arrayContaining(["index.html", "main.js", "style.css", "THIRD_PARTY_LICENSES.txt"]));
  });

  it("takes reviseRequest from the host's protocol package instead of bundling a copy", () => {
    const step = readFileSync(join(report.outDir, "steps", "recognize.js"), "utf8");
    expect(step).toMatch(/require\("@toolery\/protocol"\)/);
    expect(step).toContain("reviseRequest");
    expect(step).not.toContain("Revise your previous reply");
  });

  it("keeps Markdown out of the view: it renders formulas only", () => {
    expect(Object.keys(report.view!.packages)).toContain("katex");
    expect(Object.keys(report.view!.packages)).not.toContain("markdown-it");
    expect(Object.keys(report.view!.packages)).not.toContain("highlight.js");
  });
});
