import { describe, expect, it } from "vitest";
import type { ToolManifest } from "@toolery/protocol";
import { resolveTool } from "../src/index.ts";
import { manifest } from "./helpers.ts";

describe("resolveTool", () => {
  it("keeps the folder and fills in the defaults of optional fields", () => {
    const tool = resolveTool({ manifest: manifest(), folder: "mod" });
    expect(tool).toEqual({
      id: "demo",
      name: { en: "Demo", "zh-Hans": "演示" },
      version: "1.0.0",
      folder: "mod",
      input: ["text"],
      panel: "hotkey",
      params: {},
      steps: [{ id: "a", use: "core/echo", with: { text: "$input.text" } }],
      view: { use: "core/markdown", with: { text: "$steps.a.text" } },
      on: {},
      actions: [],
    });
  });

  it("carries the optional fields the manifest sets", () => {
    const tool = resolveTool({
      manifest: manifest({
        description: "Does things",
        icon: { symbol: "star", color: "teal" },
        panel: "screenshot",
        on: { explain: [{ id: "x", use: "core/llm" }] },
        actions: ["copy"],
      }),
      folder: "mod",
    });
    expect(tool).toMatchObject({ description: "Does things", icon: { symbol: "star", color: "teal" }, panel: "screenshot", actions: ["copy"] });
    expect(tool.on).toEqual({ explain: [{ id: "x", use: "core/llm", with: {} }] });
  });

  it("validates the manifest", () => {
    expect(() => resolveTool({ manifest: { ...manifest(), api: 3 } as unknown as ToolManifest, folder: "m" })).toThrow(/api/);
  });

  it("does not modify its argument and shares no objects with it", () => {
    const original = manifest({ params: { n: { type: "number", default: 1 } } });
    const snapshot = JSON.stringify(original);
    const tool = resolveTool({ manifest: original, folder: "mod" });
    expect(JSON.stringify(original)).toBe(snapshot);
    (tool.steps[0]!.with as Record<string, unknown>).text = "changed";
    (tool.params.n as { default: number }).default = 5;
    expect(original.steps[0]!.with!.text).toBe("$input.text");
    expect((original.params!.n as { default: number }).default).toBe(1);
  });
});
