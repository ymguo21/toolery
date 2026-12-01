/**
 * Data-driven tests from the text normalization fixtures.
 * Each category is routed to the function that implements it.
 */

import { describe, expect, it } from "vitest";
import cases from "./fixtures/text-normalization.json" with { type: "json" };
import {
  detectLanguage,
  normalizeOcrPunctuation,
  normalizeTextStep,
  pickTargetLanguage,
  splitIdentifier,
} from "../src/index.ts";
import { fakeContext, ocrFromFixture } from "./helpers.ts";

interface FixtureCase {
  name: string;
  category: string;
  input: string;
  expected: string;
  why: string;
}

const SELECTION_CATEGORIES = new Set([
  "selection-unwrap",
  "dehyphen",
  "structure-keep",
  "cjk-join",
  "mixed-join",
  "comment-strip",
]);

async function runCase(c: FixtureCase): Promise<string> {
  if (SELECTION_CATEGORIES.has(c.category)) {
    const out = await normalizeTextStep.run({ text: c.input }, fakeContext());
    return out.text;
  }
  switch (c.category) {
    case "punctuation":
      return normalizeOcrPunctuation(c.input);
    case "ocr-merge": {
      const ocr = ocrFromFixture(c.input);
      const context = fakeContext({ input: { kind: "text", text: ocr.text, source: "screenshot", ocr } });
      const out = await normalizeTextStep.run({ text: ocr.text }, context);
      return out.text;
    }
    case "identifier-split":
      return splitIdentifier(c.input) ?? c.input;
    case "lang-detect":
      return detectLanguage(c.input).language;
    case "target-lang": {
      const fields = Object.fromEntries(
        c.input.split(";").map((part) => part.trim().split("=") as [string, string]),
      ) as { [key: string]: string };
      return pickTargetLanguage(fields.source ?? "und", fields.explicit ?? "auto", {
        primary: fields.first ?? "en",
        secondary: fields.second ?? "en",
      }).target;
    }
    default:
      throw new Error(`unknown category ${c.category}`);
  }
}

describe("text normalization fixtures", () => {
  const all = cases as FixtureCase[];

  it("has at least 40 cases with unique names", () => {
    expect(all.length).toBeGreaterThanOrEqual(40);
    expect(new Set(all.map((c) => c.name)).size).toBe(all.length);
  });

  for (const c of all) {
    it(`${c.category}: ${c.name}`, async () => {
      expect(await runCase(c)).toBe(c.expected);
    });
  }
});
