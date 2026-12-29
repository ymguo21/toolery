import { describe, expect, it } from "vitest";
import { TooleryError } from "@toolery/protocol";
import { checkRelativePath, validateManifest } from "../src/index.ts";
import { manifest } from "./helpers.ts";

function manifestError(value: unknown): TooleryError {
  try {
    validateManifest(value);
  } catch (error) {
    expect(error).toBeInstanceOf(TooleryError);
    return error as TooleryError;
  }
  throw new Error("expected validation to fail");
}

function issuePaths(error: TooleryError): string[] {
  return ((error.info.detail as { issues: { path: string }[] }).issues ?? []).map((issue) => issue.path);
}

const withChange = (change: Record<string, unknown>): unknown => ({ ...manifest(), ...change });

describe("validateManifest", () => {
  it("accepts a well-formed manifest and returns it", () => {
    const value = manifest({
      params: {
        target: { type: "enum", default: "en", options: [{ value: "en" }, { value: "fr", label: { en: "French" } }] },
        level: { type: "number", default: 2, min: 1, max: 3 },
        verbose: { type: "boolean", default: false },
        note: { type: "string", default: "", multiline: true },
      },
      on: { explain: [{ id: "x", use: "./steps/x.js", with: { id: "$event.id", lit: "$$5" } }] },
      actions: ["copy", "replace-selection", "speak"],
      icon: { symbol: "character.bubble", color: "blue" },
      panel: "screenshot",
    });
    expect(validateManifest(value)).toBe(value);
  });

  it("rejects non-objects", () => {
    expect(manifestError(null).info.code).toBe("invalid_manifest");
    expect(manifestError([]).info.code).toBe("invalid_manifest");
  });

  it("requires the current api version", () => {
    const error = manifestError(withChange({ api: 1 }));
    expect(error.info.code).toBe("invalid_manifest");
    expect(issuePaths(error)).toContain("api");
    expect(error.message).toContain("api: must be 0");
  });

  it("checks the icon: a symbol name and an optional known color", () => {
    expect(() => validateManifest(withChange({ icon: { symbol: "function" } }))).not.toThrow();
    expect(issuePaths(manifestError(withChange({ icon: "icon.png" })))).toContain("icon");
    expect(issuePaths(manifestError(withChange({ icon: { color: "blue" } })))).toContain("icon.symbol");
    expect(issuePaths(manifestError(withChange({ icon: { symbol: "star", color: "magenta" } })))).toContain("icon.color");
    expect(issuePaths(manifestError(withChange({ icon: { symbol: "star", size: 2 } })))).toContain("icon.size");
  });

  it("checks identifier characters", () => {
    expect(issuePaths(manifestError(withChange({ id: "Demo" })))).toContain("id");
    expect(issuePaths(manifestError(withChange({ id: "-demo" })))).toContain("id");
    expect(issuePaths(manifestError(withChange({ steps: [{ id: "a_b", use: "core/x" }] })))).toContain("steps[0].id");
  });

  it("rejects duplicate step ids within one list, but allows the same id in different lists", () => {
    const error = manifestError(withChange({ steps: [{ id: "a", use: "core/x" }, { id: "a", use: "core/y" }] }));
    expect(issuePaths(error)).toContain("steps[1].id");
    expect(error.message).toContain('duplicate step id "a"');
    expect(() => validateManifest(withChange({ on: { e: [{ id: "a", use: "core/x" }] } }))).not.toThrow();
  });

  it("rejects reserved step ids", () => {
    for (const id of ["input", "params", "steps", "event"]) {
      const error = manifestError(withChange({ steps: [{ id, use: "core/x" }] }));
      expect(error.message).toContain("reserved");
    }
  });

  it("only allows core/ and ./ block references, and ./ paths must stay inside the folder", () => {
    const bad = ["https://x/y.js", "core/", "core/Upper", "steps/x.js", "/abs.js", "./../x.js", "./a/../../x.js", "./a\\b.js", "./", "./a//b.js"];
    for (const use of bad) {
      const error = manifestError(withChange({ steps: [{ id: "a", use }] }));
      expect(issuePaths(error), use).toContain("steps[0].use");
    }
    expect(() => validateManifest(withChange({ steps: [{ id: "a", use: "./a/../b/./c.js" }] }))).not.toThrow();
    expect(issuePaths(manifestError(withChange({ view: { use: "../v" } })))).toContain("view.use");
  });

  it("checks parameter defaults against their declared type", () => {
    const cases: [unknown, string][] = [
      [{ type: "string", default: 3 }, "expected a string"],
      [{ type: "boolean", default: "yes" }, "expected a boolean"],
      [{ type: "number", default: "1" }, "expected a number"],
      [{ type: "number", default: 5, max: 3 }, "above the maximum"],
      [{ type: "number", default: 0, min: 1 }, "below the minimum"],
      [{ type: "enum", default: "x", options: [{ value: "a" }] }, 'not one of "a"'],
      [{ type: "enum", default: "a", options: [] }, "non-empty array"],
      [{ type: "color", default: "red" }, 'expected "string"'],
      [{ type: "string" }, "missing"],
    ];
    for (const [spec, message] of cases) {
      const error = manifestError(withChange({ params: { p: spec } }));
      expect(error.message, JSON.stringify(spec)).toContain(message);
      expect(error.message).toContain("params.p");
    }
  });

  it("only accepts known actions", () => {
    const error = manifestError(withChange({ actions: ["copy", "delete-everything"] }));
    expect(issuePaths(error)).toEqual(["actions[1]"]);
  });

  it("rejects unknown keys, malformed references and $event outside handlers", () => {
    const error = manifestError(
      withChange({
        whith: {},
        steps: [{ id: "a", use: "core/x", with: { a: "$foo.bar", b: ["$event.x"], c: "$steps" } }],
      }),
    );
    expect(issuePaths(error)).toEqual(expect.arrayContaining(["whith", "steps[0].with.a", "steps[0].with.b[0]", "steps[0].with.c"]));
  });

  it("checks input kinds, name and localized strings", () => {
    expect(issuePaths(manifestError(withChange({ input: [] })))).toContain("input");
    expect(issuePaths(manifestError(withChange({ input: ["text", "text"] })))).toContain("input[1]");
    expect(issuePaths(manifestError(withChange({ input: ["audio"] })))).toContain("input[0]");
    expect(issuePaths(manifestError(withChange({ panel: "selection" })))).toContain("panel");
    expect(issuePaths(manifestError(withChange({ name: {} })))).toContain("name");
    expect(issuePaths(manifestError(withChange({ name: { en: 3 } })))).toContain("name.en");
  });

  it("collects several problems in one error, with the source name", () => {
    try {
      validateManifest({ api: 0 }, "tools/x/tool.json");
      throw new Error("should fail");
    } catch (error) {
      const info = (error as TooleryError).info;
      expect(info.message.startsWith("tools/x/tool.json is invalid")).toBe(true);
      expect(issuePaths(error as TooleryError)).toEqual(expect.arrayContaining(["id", "name", "version", "input", "steps", "view"]));
    }
  });

  it("rejects non-JSON values in with maps", () => {
    const error = manifestError(withChange({ steps: [{ id: "a", use: "core/x", with: { n: Number.NaN } }] }));
    expect(issuePaths(error)).toContain("steps[0].with.n");
  });
});

describe("checkRelativePath", () => {
  it("accepts paths inside the folder and rejects escapes", () => {
    expect(checkRelativePath("./a.md")).toBeNull();
    expect(checkRelativePath("./x/../a.md")).toBeNull();
    expect(checkRelativePath("./../a.md")).not.toBeNull();
    expect(checkRelativePath("a.md")).not.toBeNull();
    expect(checkRelativePath("./x/..")).not.toBeNull();
  });
});
