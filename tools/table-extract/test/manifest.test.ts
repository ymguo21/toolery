import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { ToolManifest } from "@toolery/protocol";
import { checkTool } from "@toolery/cli";
import { describe, expect, it } from "vitest";

const toolDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(toolDir, "tool.json"), "utf8")) as ToolManifest;

function references(value: unknown): string[] {
  if (typeof value === "string") return value.startsWith("$") && !value.startsWith("$$") ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(references);
  if (value && typeof value === "object") return Object.values(value).flatMap(references);
  return [];
}

describe("tool.json", () => {
  it("has the required fields, both languages and the icon", () => {
    expect(manifest).toMatchObject({
      api: 0,
      id: "table-extract",
      version: "0.1.0",
      name: { en: "Extract table", "zh-Hans": "提取表格" },
      icon: { symbol: "tablecells", color: "teal" },
      input: ["image", "text"],
      panel: "screenshot",
      actions: ["copy", "close"],
    });
    expect(Object.keys(manifest.description as object).sort()).toEqual(["en", "zh-Hans"]);
    expect(manifest.view.use).toBe("./view/index.html");
  });

  it("passes toolery check", () => {
    expect(checkTool(toolDir)).toEqual([]);
  });

  it("builds the prompt, asks the AI at temperature 0 without a token limit, then parses the answer", () => {
    expect(manifest.steps.map((s) => [s.id, s.use])).toEqual([
      ["prompt", "./steps/build-prompt.js"],
      ["extract", "core/llm"],
      ["parse", "./steps/parse.js"],
    ]);
    const [prompt, extract, parse] = manifest.steps;
    expect(prompt!.with).toMatchObject({ language: "$settings.languages.primary" });
    expect(extract!.with).toEqual({
      system: "$steps.prompt.system",
      prompt: "$steps.prompt.prompt",
      vars: "$steps.prompt.vars",
      image: "$steps.prompt.image",
      temperature: 0,
    });
    expect(parse!.with).toEqual({ text: "$steps.extract.text", finishReason: "$steps.extract.finishReason" });
  });

  it("only refers to the input, the settings and earlier steps", () => {
    const seen = new Set<string>();
    for (const step of manifest.steps) {
      for (const ref of references(step.with)) {
        const [root, name] = ref.slice(1).split(".");
        if (root === "steps") expect(seen.has(name!), `${step.id} → ${ref}`).toBe(true);
        else expect(["input", "settings"]).toContain(root);
      }
      seen.add(step.id);
    }
  });

  it("passes the props its view expects", () => {
    expect(manifest.view.with).toEqual({
      tables: "$steps.parse.tables",
      note: "$steps.parse.note",
      truncated: "$steps.parse.truncated",
      draft: "$steps.extract.text",
      image: "$input.image?",
    });
  });

  it("offers the copy format as a parameter, spreadsheet first", () => {
    const param = manifest.params?.copyFormat;
    expect(param?.type).toBe("enum");
    if (param?.type !== "enum") return;
    expect(param.default).toBe("tsv");
    expect(param.options.map((o) => o.value)).toEqual(["tsv", "markdown", "csv", "latex"]);
    expect(param.label).toEqual({ en: "Copy as", "zh-Hans": "默认复制格式" });
    expect(param.options[0]!.label).toEqual({ en: "Spreadsheet (Numbers, Excel)", "zh-Hans": "表格软件（Numbers、Excel）" });
  });

  it("takes follow-ups on the AI step", () => {
    expect(manifest.followUp?.step).toBe("extract");
    expect(Object.keys(manifest.followUp?.placeholder as object).sort()).toEqual(["en", "zh-Hans"]);
  });

  it("points at files that exist inside the tool", () => {
    const files = [
      ...Object.entries(manifest.steps[0]!.with!)
        .filter(([key]) => key.endsWith("File"))
        .map(([, path]) => String(path)),
      ...manifest.steps.filter((s) => s.use.startsWith("./")).map((s) => s.use.replace(/\.js$/, ".ts")),
      manifest.view.use,
    ];
    expect(files).toHaveLength(7);
    for (const file of files) {
      const path = normalize(join(toolDir, file));
      expect(path.startsWith(toolDir) && existsSync(path), file).toBe(true);
    }
  });
});
