import { afterEach, describe, expect, it } from "vitest";
import { computeDiff, tokenize } from "../src/index.ts";

const texts = (s: string): string[] => tokenize(s).map((t) => t.text);

describe("tokenize", () => {
  it("keeps inner apostrophes and hyphens inside words", () => {
    expect(texts("I don't like e-mail, isn’t it?")).toEqual(["I", "don't", "like", "e-mail", ",", "isn’t", "it", "?"]);
  });

  it("keeps numbers with separators together", () => {
    expect(texts("1,000 3.14 10:30 v2")).toEqual(["1,000", "3.14", "10:30", "v2"]);
  });

  it("splits Chinese and Japanese per character and keeps Latin words in mixed text", () => {
    expect(texts("我用Python写API")).toEqual(["我", "用", "Python", "写", "API"]);
    expect(texts("東京へ行きました")).toEqual(["東", "京", "へ", "行", "き", "ま", "し", "た"]);
    expect(texts("コーヒー")).toEqual(["コ", "ー", "ヒ", "ー"]);
  });

  it("treats Korean as a spaced script", () => {
    expect(texts("저는 학생입니다.")).toEqual(["저는", "학생입니다", "."]);
  });

  it("keeps emoji sequences, flags and keycaps whole", () => {
    expect(texts("👨‍👩‍👧 🇯🇵 👍🏽 1️⃣")).toEqual(["👨‍👩‍👧", "🇯🇵", "👍🏽", "1️⃣"]);
  });

  it("gives each punctuation mark its own token and skips all whitespace", () => {
    expect(texts("**Note**:　a b\t\n")).toEqual(["*", "*", "Note", "*", "*", ":", "a", "b"]);
  });

  it("keeps combining marks with their base", () => {
    expect(texts("café ´x")).toEqual(["café", "´", "x"]);
  });

  it("records UTF-16 offsets", () => {
    const tokens = tokenize("😀 ab");
    expect(tokens.map((t) => [t.start, t.end])).toEqual([[0, 2], [3, 5]]);
  });
});

describe("independence from Intl", () => {
  const saved = globalThis.Intl;
  afterEach(() => {
    globalThis.Intl = saved;
  });

  it("diffs Chinese the same way when Intl is missing", () => {
    const withIntl = computeDiff("这个方法很有效。", "此方案非常有效。");
    // @ts-expect-error simulate an engine without Intl
    delete globalThis.Intl;
    expect(typeof globalThis.Intl).toBe("undefined");
    const withoutIntl = computeDiff("这个方法很有效。", "此方案非常有效。");
    expect(withoutIntl).toEqual(withIntl);
  });
});
