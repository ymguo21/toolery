import { TooleryError, type JsonObject } from "@toolery/protocol";
import { describe, expect, it } from "vitest";
import {
  detectLanguageStep,
  normalizeOcrPunctuation,
  normalizeTextStep,
  parseOcrResult,
  pickTargetLanguageStep,
  steps,
} from "../src/index.ts";
import { fakeContext, ocr } from "./helpers.ts";

describe("steps table", () => {
  it("exports the three built-in steps by full name", () => {
    expect(Object.keys(steps).sort()).toEqual(["core/detect-language", "core/normalize-text", "core/pick-target-language"]);
  });
});

describe("core/normalize-text", () => {
  it("returns text, paragraphs and changed", async () => {
    const out = await normalizeTextStep.run({ text: "one\ntwo goes on\n\nthree" }, fakeContext());
    expect(out).toEqual({ text: "one two goes on\n\nthree", paragraphs: ["one two goes on", "three"], changed: true });
  });

  it("reports unchanged text", async () => {
    const out = await normalizeTextStep.run({ text: "  Already clean.  " }, fakeContext());
    expect(out.changed).toBe(false);
    expect(out.text).toBe("Already clean.");
  });

  it("honours removeLineBreaks = false", async () => {
    const out = await normalizeTextStep.run({ text: "line one\nline two", removeLineBreaks: false }, fakeContext());
    expect(out.text).toBe("line one\nline two");
  });

  it("uses OCR lines passed in and ignores the text's line breaks", async () => {
    const lines = ocr([
      ["The service retries failed requests up to", 20, 20, 287],
      ["three times before reporting an error.", 20, 38, 266],
    ]);
    const out = await normalizeTextStep.run({ text: "ignored\ntext", ocr: JSON.parse(JSON.stringify(lines)) }, fakeContext());
    expect(out.text).toBe("The service retries failed requests up to three times before reporting an error.");
  });

  it("falls back to the pipeline input's OCR lines only for the same text", async () => {
    const lines = ocr([
      ["Steps:", 20, 20, 42],
      ["Open the settings panel and paste the key.", 20, 38, 294],
    ]);
    const context = fakeContext({ input: { kind: "text", text: lines.text, source: "screenshot", ocr: lines } });
    // OCR rules: a short row ending in ":" before a full row starts a paragraph.
    expect((await normalizeTextStep.run({ text: lines.text }, context)).text).toBe("Steps:\n\nOpen the settings panel and paste the key.");
    // Edited text: the OCR lines no longer describe it.
    expect((await normalizeTextStep.run({ text: "edited text\nnow continues" }, context)).text).toBe("edited text now continues");
    // Explicit null: no OCR.
    // Explicit null: selected-text rules, which keep the single line break.
    expect((await normalizeTextStep.run({ text: lines.text, ocr: null }, context)).text).toBe("Steps:\nOpen the settings panel and paste the key.");
  });

  it("splits a lone identifier only when asked", async () => {
    expect((await normalizeTextStep.run({ text: "maxRetryCount" }, fakeContext())).text).toBe("maxRetryCount");
    expect((await normalizeTextStep.run({ text: "maxRetryCount", splitIdentifiers: true }, fakeContext())).text).toBe("max retry count");
  });

  it("fixes OCR punctuation only when asked and only for OCR input", async () => {
    const lines = ocr([["请先保存文件,然后重新打开.", 20, 20, 182, 16]]);
    const context = fakeContext({ input: { kind: "text", text: lines.text, source: "screenshot", ocr: lines } });
    expect((await normalizeTextStep.run({ text: lines.text }, context)).text).toBe("请先保存文件,然后重新打开.");
    expect((await normalizeTextStep.run({ text: lines.text, fixOcrPunctuation: true }, context)).text).toBe("请先保存文件，然后重新打开。");
    expect((await normalizeTextStep.run({ text: "文件,然后.", fixOcrPunctuation: true }, fakeContext())).text).toBe("文件,然后.");
  });

  it("rejects input of the wrong type with step_failed", async () => {
    const bad: JsonObject[] = [{ text: 5 }, { text: "x", removeLineBreaks: "yes" }, { text: "x", ocr: "lines" }];
    for (const input of bad) {
      let error: unknown;
      try {
        await normalizeTextStep.run(input, fakeContext());
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(TooleryError);
      expect((error as TooleryError).info.code).toBe("step_failed");
    }
  });

  it("treats missing text as empty", async () => {
    expect(await normalizeTextStep.run({}, fakeContext())).toEqual({ text: "", paragraphs: [], changed: false });
  });
});

describe("parseOcrResult", () => {
  it("drops broken lines and rebuilds missing text", () => {
    const result = parseOcrResult({
      lines: [
        { text: "ok", box: { x: 0, y: 0, width: 0.1, height: 0.1 } },
        { text: "bad", box: { x: "0" } },
        "nonsense",
      ],
    });
    expect(result).toEqual({ text: "ok", lines: [{ text: "ok", box: { x: 0, y: 0, width: 0.1, height: 0.1 }, confidence: 1 }] });
    expect(parseOcrResult(null)).toBeNull();
    expect(parseOcrResult({ text: "no lines" })).toBeNull();
  });
});

describe("core/detect-language", () => {
  it("returns language, confidence, kind and script", async () => {
    expect(await detectLanguageStep.run({ text: "翻译" }, fakeContext())).toEqual({
      language: "zh-Hans",
      confidence: expect.any(Number),
      kind: "word",
      script: "Hani",
    });
  });
});

describe("core/pick-target-language", () => {
  it("uses the settings from the context", async () => {
    const context = fakeContext({ languages: { primary: "ja", secondary: "en" } });
    expect(await pickTargetLanguageStep.run({ source: "ja", target: "auto" }, context)).toEqual({ target: "en", reason: "secondary" });
    expect(await pickTargetLanguageStep.run({ source: "ko", target: "auto" }, context)).toEqual({ target: "ja", reason: "primary" });
  });

  it("takes the user's languages from its inputs; auto means the corresponding language of the settings", async () => {
    const context = fakeContext({ languages: { primary: "ja", secondary: "ko" } });
    const run = (input: object) => pickTargetLanguageStep.run({ target: "auto", ...input }, context);
    expect(await run({ source: "fr", primary: "de", secondary: "en" })).toEqual({ target: "de", reason: "primary" });
    expect(await run({ source: "de", primary: "de", secondary: "fr" })).toEqual({ target: "fr", reason: "secondary" });
    expect(await run({ source: "fr", primary: "auto", secondary: "auto" })).toEqual({ target: "ja", reason: "primary" });
    expect(await run({ source: "ja", primary: "auto", secondary: "auto" })).toEqual({ target: "ko", reason: "secondary" });
    expect(await run({ source: "en", primary: "en", secondary: "auto" })).toEqual({ target: "ko", reason: "secondary" });
    expect(await run({ source: "ko", primary: "ko", secondary: "auto" })).toEqual({ target: "en", reason: "secondary" });
    expect(await run({ source: "en", primary: "auto", secondary: "en" })).toEqual({ target: "ja", reason: "primary" });
    expect(await run({ source: "ja", primary: "auto", secondary: "en" })).toEqual({ target: "en", reason: "secondary" });
    expect(await run({ source: "en", primary: "en", secondary: "en" })).toEqual({ target: "zh-Hans", reason: "secondary" });
  });

  it("defaults missing inputs to und and auto", async () => {
    expect(await pickTargetLanguageStep.run({}, fakeContext())).toEqual({ target: "zh-Hans", reason: "primary" });
  });
});

describe("normalizeOcrPunctuation", () => {
  it("handles mixed paragraphs separately", () => {
    expect(normalizeOcrPunctuation("你好,世界.\n\nHello，world。")).toBe("你好，世界。\n\nHello, world.");
  });

  it("protects e-mail addresses, backticks and ellipses", () => {
    expect(normalizeOcrPunctuation("联系 a.b@example.com,谢谢.")).toBe("联系 a.b@example.com，谢谢。");
    expect(normalizeOcrPunctuation("运行 `a,b.c` 即可.")).toBe("运行 `a,b.c` 即可。");
    expect(normalizeOcrPunctuation("等等...然后")).toBe("等等...然后");
  });

  it("converts parentheses around CJK content", () => {
    expect(normalizeOcrPunctuation("见附录(第二部分)")).toBe("见附录（第二部分）");
    expect(normalizeOcrPunctuation("调用 f(x) 即可")).toBe("调用 f(x) 即可");
  });

  it("respects an explicit language", () => {
    expect(normalizeOcrPunctuation("文件,然后", "en")).toBe("文件,然后");
  });
});
