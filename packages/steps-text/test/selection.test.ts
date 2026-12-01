import { describe, expect, it } from "vitest";
import {
  cleanInvisible,
  decideBreak,
  isListItem,
  isVerseBlock,
  joinLines,
  keepsHyphen,
  looksLikeCode,
  normalizeSelection,
  prefersHanLatinSpace,
  removeCommonIndent,
  splitIdentifier,
  stripCommentMarkers,
  stripLineNumbers,
} from "../src/index.ts";

describe("cleanup", () => {
  it("unifies line endings and drops invisible characters", () => {
    expect(cleanInvisible("a\r\nb\rc d​e﻿")).toBe("a\nb\nc\nde");
  });

  it("joins words split by a soft hyphen at a line end", () => {
    expect(cleanInvisible("inter­\n  national")).toBe("international");
  });
});

describe("rules", () => {
  it("recognises list markers", () => {
    for (const line of ["- item", "* item", "• item", "1. item", "12) item", "3）事项", "(2) item", "（1）事项", "a. item", "iv. item", "① 事项", "二、事项", "[3] ref"]) {
      expect(isListItem(line), line).toBe(true);
    }
    for (const line of ["3.14 is pi", "-5 degrees", "Item one", "a.m. is early", "2024年"]) {
      expect(isListItem(line), line).toBe(false);
    }
  });

  it("recognises code", () => {
    expect(looksLikeCode(["if (x) {", "  y();", "}"])).toBe(true);
    expect(looksLikeCode(["const a = 1", "plain words"])).toBe(true);
    expect(looksLikeCode(["Plain prose that ends.", "More prose here"])).toBe(false);
  });

  it("strips each comment family only when every line has it", () => {
    expect(stripCommentMarkers(["-- select all", "-- rows"])).toEqual(["select all", "rows"]);
    expect(stripCommentMarkers(["; note one", "; note two"])).toEqual(["note one", "note two"]);
    expect(stripCommentMarkers(["// one", "two"])).toEqual(["// one", "two"]);
    expect(stripCommentMarkers(["// only one"])).toEqual(["only one"]);
    expect(stripCommentMarkers(["> only one"])).toEqual(["> only one"]);
    expect(stripCommentMarkers(["/* inline block */"])).toEqual(["inline block"]);
    expect(stripCommentMarkers([])).toEqual([]);
  });

  it("keeps the line count when stripping a block comment", () => {
    expect(stripCommentMarkers(["/**", " * text", " */"])).toEqual(["", "text", ""]);
  });

  it("strips only consecutive line numbers", () => {
    expect(stripLineNumbers(["7\tfirst", "8\tsecond"])).toEqual(["first", "second"]);
    expect(stripLineNumbers(["1  first", "3  second"])).toEqual(["1  first", "3  second"]);
    expect(stripLineNumbers(["1  only"])).toEqual(["1  only"]);
  });

  it("removes only shared indentation", () => {
    expect(removeCommonIndent(["    a", "      b", ""])).toEqual(["a", "  b", ""]);
  });

  it("detects verse and parallel CJK lines", () => {
    expect(isVerseBlock(["短句一，", "短句二。"])).toBe(true);
    expect(isVerseBlock(["one", "two"])).toBe(false);
    expect(isVerseBlock(["这一行明显比较长一些，", "短。"])).toBe(false);
  });

  it("decides breaks", () => {
    expect(decideBreak("A very long line of text that clearly wraps", "- list", 44)).toBe("keep");
    expect(decideBreak("Name\tScore", "Alice\t9", 10)).toBe("keep");
    expect(decideBreak("short and unfinished", "continues in lower case", 60)).toBe("join");
    expect(decideBreak("Short heading", "Next paragraph starts here with capital", 40)).toBe("keep");
    expect(decideBreak("Kind regards,", "Alex", 13)).toBe("keep");
    expect(decideBreak("短一点的中文行", "继续", 7)).toBe("join");
  });
});

describe("joining", () => {
  const latin = { hanLatinSpace: false };

  it("asks the dictionary first", () => {
    expect(keepsHyphen("a well-", "known fact", () => true)).toBe(false);
    expect(keepsHyphen("a recon-", "struction", () => false)).toBe(true);
    expect(joinLines("a recon-", "struction", { hanLatinSpace: false, isKnownWord: () => undefined })).toBe("a reconstruction");
  });

  it("keeps the hyphen before digits", () => {
    expect(joinLines("version COVID-", "19 data", latin)).toBe("version COVID-19 data");
  });

  it("joins an em dash without spaces and a spaced dash with spaces", () => {
    expect(joinLines("he paused—", "then spoke", latin)).toBe("he paused—then spoke");
    expect(joinLines("he paused —", "then spoke", latin)).toBe("he paused — then spoke");
  });

  it("does not add a space next to CJK punctuation", () => {
    expect(joinLines("例如：", "React", latin)).toBe("例如：React");
  });

  it("counts Han/Latin spacing habits", () => {
    expect(prefersHanLatinSpace("使用 React 和 Vue")).toBe(true);
    expect(prefersHanLatinSpace("使用React和Vue")).toBe(false);
    expect(prefersHanLatinSpace("纯中文")).toBe(false);
  });
});

describe("normalizeSelection", () => {
  it("keeps line breaks when asked, but still cleans up", () => {
    expect(normalizeSelection("one  two\r\nthree\n\n\nfour", { removeLineBreaks: false })).toEqual(["one two\nthree", "four"]);
  });

  it("keeps comment markers when asked", () => {
    expect(normalizeSelection("// the first part of a sentence that\n// continues here", { stripCommentMarkers: false })).toEqual([
      "// the first part of a sentence that // continues here",
    ]);
  });

  it("returns no paragraphs for blank input", () => {
    expect(normalizeSelection("  \n \n")).toEqual([]);
  });

  it("keeps commented-out code as code", () => {
    expect(normalizeSelection("// let a = 1;\n// let b = 2;")).toEqual(["// let a = 1;\n// let b = 2;"]);
  });

  it("joins a paragraph that starts mid-line in lower case", () => {
    expect(normalizeSelection("the results show that\nthe method outperforms every baseline by a wide margin.")).toEqual([
      "the results show that the method outperforms every baseline by a wide margin.",
    ]);
  });

  it("keeps display math on its own lines and still joins the prose around it", () => {
    const text = [
      "We minimize the loss $L$, where $x_i$ is the",
      "input and $y_i$ is the label. The update rule is",
      "$$",
      "\\theta_{t+1} = \\theta_t - \\eta \\nabla L",
      "$$",
      "where $\\eta$ is the learning rate and the step",
      "is indexed by $t$.",
    ].join("\n");
    expect(normalizeSelection(text)).toEqual([
      [
        "We minimize the loss $L$, where $x_i$ is the input and $y_i$ is the label. The update rule is",
        "$$",
        "\\theta_{t+1} = \\theta_t - \\eta \\nabla L",
        "$$",
        "where $\\eta$ is the learning rate and the step is indexed by $t$.",
      ].join("\n"),
    ]);
  });

  it("keeps the breaks around \\[ \\] and environments, but not around inline $$ in prose", () => {
    expect(normalizeSelection("so that\n\\[\na = b\n\\]\nholds.")).toEqual(["so that\n\\[\na = b\n\\]\nholds."]);
    expect(normalizeSelection("so that\n\\begin{aligned}\na &= b\n\\end{aligned}\nholds.")).toEqual([
      "so that\n\\begin{aligned}\na &= b\n\\end{aligned}\nholds.",
    ]);
    const prose = "Einstein wrote down a short formula in the paper that became the best known result of physics,\n$$E=mc^2$$ is the formula, and it relates the energy of a body to its mass at rest in a simple way.";
    expect(normalizeSelection(prose)).toEqual([prose.replace("\n", " ")]);
  });
});

describe("splitIdentifier", () => {
  it.each(["iPhone", "JavaScript", "macOS", "GitHub", "iPadOS", "hello", "two words", "well-known", "x1", "_"])(
    "leaves %j alone",
    (text) => {
      expect(splitIdentifier(text)).toBeNull();
    },
  );

  it("splits snake case, camel case and digits", () => {
    expect(splitIdentifier("user_ID")).toBe("user ID");
    expect(splitIdentifier("parseJSONResponse")).toBe("parse JSON response");
    expect(splitIdentifier("base64Encode")).toBe("base 64 encode");
    expect(splitIdentifier("__init_value__")).toBe("init value");
  });

  it("respects the dictionary", () => {
    expect(splitIdentifier("maxRetry", (word) => word === "maxRetry")).toBeNull();
  });
});
