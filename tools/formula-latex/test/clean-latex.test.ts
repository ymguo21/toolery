import { describe, expect, it } from "vitest";
import type { StepContext } from "@toolery/protocol";
import step, { cleanLatex, isProse } from "../steps/clean-latex.ts";

const clean = (text: string): string => cleanLatex(text).latex;

describe("already clean", () => {
  it.each([
    ["\\frac{a}{b}", "\\frac{a}{b}"],
    ["  E = mc^2  \n", "E = mc^2"],
    ["\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}", "\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}"],
    ["\\text{Hello world}", "\\text{Hello world}"],
    ["x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a} \\tag{1}", "x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a} \\tag{1}"],
    ["\\ce{2H2 + O2 -> 2H2O}", "\\ce{2H2 + O2 -> 2H2O}"],
  ])("%j stays %j", (input, expected) => expect(clean(input)).toBe(expected));
});

describe("code fences", () => {
  it.each([
    ["```latex\n\\frac{a}{b}\n```", "\\frac{a}{b}"],
    ["```tex\n\\alpha\n```", "\\alpha"],
    ["```\n\\beta\n```", "\\beta"],
    ["~~~math\n\\gamma\n~~~", "\\gamma"],
    ["````latex\n\\delta\n````", "\\delta"],
    ["Here is the LaTeX code:\n\n```latex\n\\int_0^1 x\\,dx\n```\n\nThis is the integral of x from 0 to 1.", "\\int_0^1 x\\,dx"],
    ["```latex\n$$\n\\sum_{i=1}^n i\n$$\n```", "\\sum_{i=1}^n i"],
    ["```latex\n\\[ a+b \\]\n```", "a+b"],
    ["```latex\n\\frac{1}{2}", "\\frac{1}{2}"],
    ["```python\nprint(1)\n```\n```latex\nx^2\n```", "x^2"],
    ["```LaTeX\n  y^2  \n```", "y^2"],
  ])("%j → %j", (input, expected) => expect(clean(input)).toBe(expected));

  it("stacks several fenced formulas", () => {
    expect(clean("```latex\na = 1\n```\nand\n```latex\nb = 2\n```")).toBe("\\begin{gathered}\na = 1 \\\\\nb = 2\n\\end{gathered}");
  });
});

describe("math delimiters", () => {
  it.each([
    ["$$x^2 + y^2 = z^2$$", "x^2 + y^2 = z^2"],
    ["$$\n\\frac{a}{b}\n$$", "\\frac{a}{b}"],
    ["\\[\\sqrt{2}\\]", "\\sqrt{2}"],
    ["\\(\\pi\\)", "\\pi"],
    ["$e^{i\\pi} + 1 = 0$", "e^{i\\pi} + 1 = 0"],
    ["The formula is $$E = mc^2$$", "E = mc^2"],
    ["The answer is $x^2$, where x is a real number.", "x^2"],
    ["公式如下：\n\n$$\n\\lim_{x\\to 0} \\frac{\\sin x}{x} = 1\n$$\n\n这是一个重要极限。", "\\lim_{x\\to 0} \\frac{\\sin x}{x} = 1"],
    ["$$ \\text{cost} = \\$5 $$", "\\text{cost} = \\$5"],
  ])("%j → %j", (input, expected) => expect(clean(input)).toBe(expected));

  it("stacks several delimited formulas and leaves environments alone", () => {
    expect(clean("First $a$ then $b$.")).toBe("\\begin{gathered}\na \\\\\nb\n\\end{gathered}");
    expect(clean("$$\\begin{aligned}a&=1\\end{aligned}$$ and $$c$$")).toBe("\\begin{aligned}a&=1\\end{aligned}\n\nc");
    expect(cleanLatex("First $a$ then $b$.").formulas).toEqual(["a", "b"]);
  });

  it("does not take prices for delimiters", () => {
    // No formula here: nothing between the two prices is taken as math, and the prose is dropped.
    expect(cleanLatex("It costs $5 and $10").formulas).toEqual([]);
    expect(clean("Price $5, formula $x^2$")).toBe("x^2");
  });
});

describe("preambles and explanations without delimiters", () => {
  it.each([
    ["Here is the LaTeX:\n\\frac{a}{b}", "\\frac{a}{b}"],
    ["LaTeX:\n\\alpha + \\beta", "\\alpha + \\beta"],
    ["**Answer:**\n\\sqrt{x}", "\\sqrt{x}"],
    ["以下是转换结果：\n\\sum_{k=1}^{n} k", "\\sum_{k=1}^{n} k"],
    ["\\frac{a}{b}\n\nThis represents a fraction of a over b.", "\\frac{a}{b}"],
    ["Sure! The formula in the image is:\n\n\\int f(x)\\,dx\n\nLet me know if you need anything else.", "\\int f(x)\\,dx"],
    ["a + b = c", "a + b = c"],
    ["\\begin{cases}\nx & \\text{if } x > 0 \\\\\n0 & \\text{otherwise}\n\\end{cases}", "\\begin{cases}\nx & \\text{if } x > 0 \\\\\n0 & \\text{otherwise}\n\\end{cases}"],
  ])("%j → %j", (input, expected) => expect(clean(input)).toBe(expected));
});

describe("documents, reasoning and line endings", () => {
  it("keeps only the document body", () => {
    const doc = "\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n\\[ x = 1 \\]\n\\end{document}";
    expect(clean(doc)).toBe("x = 1");
  });

  it("drops a leading reasoning block", () => {
    expect(clean("<think>The image shows a fraction.</think>\n\\frac{1}{2}")).toBe("\\frac{1}{2}");
    expect(clean("<THINK>hm</THINK>x")).toBe("x");
    expect(clean("<think>still thinking")).toBe("");
    expect(clean("a <think>b</think>")).toBe("a <think>b</think>");
  });

  it("normalizes CRLF and collapses blank lines", () => {
    expect(clean("\\begin{aligned}\r\na &= b\r\n\r\n\r\n\r\nc &= d\r\n\\end{aligned}")).toBe("\\begin{aligned}\na &= b\n\nc &= d\n\\end{aligned}");
  });

  it("returns empty for empty replies", () => {
    expect(clean("")).toBe("");
    expect(clean("```latex\n```")).toBe("");
    expect(clean("$$  $$")).toBe("");
  });
});

describe("isProse", () => {
  it.each([
    ["Here is the formula", true],
    ["Note: the image is blurry", true],
    ["公式如下", true],
    ["x = 1, y = 2", false],
    ["\\frac{a}{b}", false],
    ["f(x) = sin x", false],
    ["a_1 + a_2", false],
    ["", false],
  ])("%j → %s", (line, expected) => expect(isProse(line)).toBe(expected));
});

describe("the step", () => {
  const context = {} as StepContext;

  it("returns latex and formulas", async () => {
    expect(await step.run({ text: "```latex\nx^2\n```" }, context)).toEqual({ latex: "x^2", formulas: ["x^2"] });
  });

  it("fails with step_failed on empty output or bad input", async () => {
    await expect(Promise.resolve().then(() => step.run({ text: "   " }, context))).rejects.toMatchObject({ info: { code: "step_failed" } });
    await expect(Promise.resolve().then(() => step.run({ text: 3 }, context))).rejects.toMatchObject({ info: { code: "step_failed" } });
  });
});
