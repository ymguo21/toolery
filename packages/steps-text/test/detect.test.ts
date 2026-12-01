import { describe, expect, it } from "vitest";
import { classifyKind, countScripts, detectLanguage, latinLanguage } from "../src/index.ts";

describe("detectLanguage", () => {
  it.each([
    ["今天下午三点开会", "zh-Hans", "Hani"],
    ["請在下班前把報告寄給我", "zh-Hant", "Hani"],
    ["電腦", "zh-Hant", "Hani"],
    ["电脑", "zh-Hans", "Hani"],
    ["明日の会議は十時からです", "ja", "Jpan"],
    ["カタカナ", "ja", "Jpan"],
    ["駅前の喫茶店", "ja", "Jpan"],
    ["오늘 회의는 열 시에 시작합니다", "ko", "Kore"],
    ["The meeting starts at ten.", "en", "Latn"],
    ["Привет, как дела?", "ru", "Cyrl"],
    ["مرحبا بالعالم", "ar", "Arab"],
    ["Καλημέρα σας", "el", "Grek"],
    ["สวัสดีครับ", "th", "Thai"],
  ])("%s → %s", (text, language, script) => {
    const result = detectLanguage(text);
    expect(result.language).toBe(language);
    expect(result.script).toBe(script);
  });

  it("keeps Chinese with English terms as Chinese", () => {
    expect(detectLanguage("在 iOS 和 macOS 上都能用").language).toBe("zh-Hans");
  });

  it("keeps English with a Chinese name as English", () => {
    expect(detectLanguage("Meeting with 李华 at noon tomorrow").language).toBe("en");
  });

  it("lets a single kana beat many kanji", () => {
    expect(detectLanguage("東京大学大学院情報理工学系研究科の").language).toBe("ja");
  });

  it("does not treat the katakana middle dot as kana", () => {
    expect(detectLanguage("玛丽・居里").language).toBe("zh-Hans");
  });

  it.each([
    ["Le chat est sur la table et nous sommes dans le jardin", "fr"],
    ["Der Hund ist nicht im Haus und die Katze schläft", "de"],
    ["¿Dónde está la estación? Por favor, con el mapa", "es"],
    ["Questo non è il libro che cercavo per la scuola", "it"],
    ["Você não sabe isso, mas eu sei muito bem", "pt"],
    ["Het is niet mijn fiets maar ook niet van hem", "nl"],
  ])("tells Latin languages apart: %s → %s", (text, language) => {
    expect(detectLanguage(text).language).toBe(language);
  });

  it("keeps English with loanwords and names as English", () => {
    expect(detectLanguage("We had a café au lait in São Paulo with José").language).toBe("en");
    expect(detectLanguage("The EU and DES standards").language).toBe("en");
  });

  it("returns und with zero confidence for text without letters", () => {
    for (const text of ["", "   ", "12345", "😀👍", "+-*/"]) {
      const result = detectLanguage(text);
      expect(result.language).toBe("und");
      expect(result.confidence).toBe(0);
      expect(result.script).toBe("Zyyy");
    }
  });

  it("gives confidence between 0 and 1", () => {
    for (const text of ["a", "中", "hello world", "Le chat est là et nous aussi"]) {
      const { confidence } = detectLanguage(text);
      expect(confidence).toBeGreaterThan(0);
      expect(confidence).toBeLessThanOrEqual(1);
    }
  });

  it("only looks at the first 1000 characters", () => {
    const text = "这是中文。".repeat(250) + " english words ".repeat(500);
    expect(detectLanguage(text).language).toBe("zh-Hans");
  });
});

describe("latinLanguage", () => {
  it("needs two clues and a margin over English", () => {
    expect(latinLanguage("le").tag).toBe("en");
    expect(latinLanguage("le chat").tag).toBe("en");
    expect(latinLanguage("le chat est").tag).toBe("fr");
  });

  it("ignores all-capital words as stopwords", () => {
    expect(latinLanguage("DIE DAS UND").tag).toBe("en");
  });
});

describe("countScripts", () => {
  it("counts Latin words, not letters, for comparison with CJK", () => {
    const counts = countScripts("我用 React 写代码");
    expect(counts.han).toBe(5);
    expect(counts.latinWords).toBe(1);
    expect(counts.latinLetters).toBe(5);
  });

  it("treats an apostrophe inside a word as part of it", () => {
    expect(countScripts("don't stop").latinWords).toBe(2);
  });
});

describe("classifyKind", () => {
  it.each([
    ["apple", "word"],
    ["  serendipity  ", "word"],
    ["etc.", "word"],
    ["take off", "phrase"],
    ["max retry count", "phrase"],
    ["state of the art", "sentence"],
    ["The cat sat.", "sentence"],
    ["Why?", "sentence"],
    ["翻译", "word"],
    ["机器学习", "word"],
    ["自然语言处理", "phrase"],
    ["我们需要在下周之前完成这个项目", "sentence"],
    ["本を読む", "sentence"],
    ["機械学習の基礎", "phrase"],
    ["iPhone 很棒", "phrase"],
    ["사과", "word"],
    ["", "sentence"],
    ["a".repeat(41), "sentence"],
    ["line one\nline two", "sentence"],
  ])("%j is a %s", (text, kind) => {
    expect(classifyKind(text)).toBe(kind);
  });
});
