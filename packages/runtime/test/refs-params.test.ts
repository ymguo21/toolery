import { describe, expect, it } from "vitest";
import { TooleryError, type JsonObject, type ParamSpec } from "@toolery/protocol";
import { classifyString, localize, resolveParams, resolveRefs, type RefScope } from "../src/index.ts";

const scope: RefScope = {
  input: { kind: "text", text: "hi", source: "typed", app: { name: "Editor" } },
  params: { target: "fr", flag: false, nothing: null },
  steps: { fix: { text: "fixed", list: [{ v: 1 }, { v: 2 }] }, running: undefined },
  event: { changeId: "c3" },
};

function unresolved(value: string, s: RefScope = scope): TooleryError {
  try {
    resolveRefs(value, s, "strict");
  } catch (error) {
    expect(error).toBeInstanceOf(TooleryError);
    expect((error as TooleryError).info.code).toBe("unresolved_reference");
    return error as TooleryError;
  }
  throw new Error(`expected ${value} to be unresolved`);
}

describe("resolveRefs", () => {
  it("resolves every root", () => {
    expect(resolveRefs("$input.text", scope, "strict")).toBe("hi");
    expect(resolveRefs("$input.app.name", scope, "strict")).toBe("Editor");
    expect(resolveRefs("$params.target", scope, "strict")).toBe("fr");
    expect(resolveRefs("$params.flag", scope, "strict")).toBe(false);
    expect(resolveRefs("$params.nothing", scope, "strict")).toBeNull();
    expect(resolveRefs("$steps.fix.text", scope, "strict")).toBe("fixed");
    expect(resolveRefs("$steps.fix.list.1.v", scope, "strict")).toBe(2);
    expect(resolveRefs("$event.changeId", scope, "strict")).toBe("c3");
  });

  it("resolves whole objects and copies them", () => {
    const value = resolveRefs("$steps.fix", scope, "strict") as JsonObject;
    expect(value).toEqual(scope.steps.fix);
    (value.list as JsonObject[])[0]!.v = 99;
    expect((scope.steps.fix!.list as JsonObject[])[0]!.v).toBe(1);
    expect(resolveRefs("$input", scope, "strict")).toEqual(scope.input);
  });

  it("unescapes $$ and leaves other strings alone", () => {
    expect(resolveRefs("$$input.text", scope, "strict")).toBe("$input.text");
    expect(resolveRefs("$$$", scope, "strict")).toBe("$$");
    expect(resolveRefs("costs $5", scope, "strict")).toBe("costs $5");
    expect(resolveRefs("a $input.text", scope, "strict")).toBe("a $input.text");
  });

  it("resolves inside nested objects and arrays but not in keys", () => {
    const value = resolveRefs({ a: ["$input.text", { b: "$params.target", "$input.text": 1 }], n: 3, t: true, z: null }, scope, "strict");
    expect(value).toEqual({ a: ["hi", { b: "fr", "$input.text": 1 }], n: 3, t: true, z: null });
  });

  it("fails in strict mode and names the reference", () => {
    expect(unresolved("$steps.fix.missing").message).toContain('"$steps.fix.missing"');
    unresolved("$steps.running.text");
    unresolved("$steps.nope");
    unresolved("$params.unknown");
    unresolved("$input.text.length");
    unresolved("$steps.fix.list.5");
    unresolved("$steps.fix.list.01");
    unresolved("$event.x", { ...scope, event: undefined });
    unresolved("$bogus.x");
    unresolved("$");
    unresolved("$steps.fix..text");
    unresolved("$steps.fix.constructor");
    expect(unresolved("$steps").message).toContain("needs a step id");
  });

  it("gives null in lenient mode", () => {
    expect(resolveRefs({ a: "$steps.running.text", b: "$event.x", c: "$bogus", d: "$input.text" }, { ...scope, event: undefined }, "lenient")).toEqual({
      a: null,
      b: null,
      c: null,
      d: "hi",
    });
  });

  it("classifies strings", () => {
    expect(classifyString("plain")).toEqual({ kind: "literal", value: "plain" });
    expect(classifyString("$params.x")).toEqual({ kind: "ref", ref: { root: "params", path: ["x"], optional: false } });
    expect(classifyString("$input.ocr?")).toEqual({ kind: "ref", ref: { root: "input", path: ["ocr"], optional: true } });
    expect(classifyString("$settings.languages.primary")).toEqual({
      kind: "ref",
      ref: { root: "settings", path: ["languages", "primary"], optional: false },
    });
    expect(classifyString("$what").kind).toBe("invalid");
  });

  it("an optional reference resolves to null in strict mode, a plain one still throws", () => {
    const scope = { input: { kind: "text" as const, text: "hi", source: "typed" as const }, params: {}, steps: {} };
    expect(resolveRefs({ ocr: "$input.ocr?", text: "$input.text" }, scope, "strict")).toEqual({ ocr: null, text: "hi" });
    expect(resolveRefs("$steps.missing.text?", scope, "strict")).toBeNull();
    expect(() => resolveRefs("$input.ocr", scope, "strict")).toThrow(/no value/);
  });

  it("resolves $settings when the scope has it and fails without it", () => {
    const base = { input: { kind: "text" as const, text: "hi", source: "typed" as const }, params: {}, steps: {} };
    const settings = { locale: "zh-Hans", theme: "dark", languages: { primary: "zh-Hans", secondary: "en" } };
    expect(resolveRefs(["$settings.locale", "$settings.languages.secondary"], { ...base, settings }, "strict")).toEqual(["zh-Hans", "en"]);
    expect(() => resolveRefs("$settings.locale", base, "strict")).toThrow(/no value/);
  });
});

describe("resolveParams", () => {
  const specs: { [name: string]: ParamSpec } = {
    target: { type: "enum", default: "en", options: [{ value: "en" }, { value: "fr" }, { value: "de" }] },
    level: { type: "number", default: 1, min: 0, max: 5 },
    on: { type: "boolean", default: true },
    note: { type: "string", default: "d" },
  };

  it("layers defaults, settings and view values in order", () => {
    const warnings: string[] = [];
    const values = resolveParams(
      specs,
      [
        { origin: "settings", values: { target: "fr", level: 2 } },
        { origin: "view", values: { target: "de" } },
      ],
      (message) => warnings.push(message),
    );
    expect(values).toEqual({ target: "de", level: 2, on: true, note: "d" });
    expect(warnings).toEqual([]);
  });

  it("ignores values of the wrong type, out of range, or for undeclared parameters, with a warning", () => {
    const warnings: string[] = [];
    const values = resolveParams(
      specs,
      [
        { origin: "settings", values: { target: "xx", level: 9, on: "yes", note: 3, ghost: 1 } },
        { origin: "view", values: { level: Number.NaN } as unknown as JsonObject },
        { origin: "view", values: undefined },
      ],
      (message) => warnings.push(message),
    );
    expect(values).toEqual({ target: "en", level: 1, on: true, note: "d" });
    expect(warnings).toHaveLength(6);
    expect(warnings.join("\n")).toContain('settings value for parameter "level"');
    expect(warnings.join("\n")).toContain('undeclared parameter "ghost"');
  });
});

describe("localize", () => {
  it("picks exact, shorter, en, then first", () => {
    const text = { en: "Translate", "zh-Hans": "翻译", fr: "Traduire" };
    expect(localize(text, "zh-Hans")).toBe("翻译");
    expect(localize(text, "zh-hans-CN")).toBe("翻译");
    expect(localize(text, "fr-CA")).toBe("Traduire");
    expect(localize(text, "ja")).toBe("Translate");
    expect(localize({ de: "Übersetzen", ja: "翻訳" }, "ko")).toBe("Übersetzen");
    expect(localize("Plain", "zh")).toBe("Plain");
    expect(localize({}, "en")).toBe("");
  });
});
