import { describe, expect, it } from "vitest";
import fixtures from "./fixtures/math-delimiters.json" with { type: "json" };
import { normalizeMathDelimiters, scanMath } from "../src/index.ts";

interface Fixture {
  name: string;
  input: string;
  expected_math_spans: { display: boolean; tex: string }[];
  why: string;
  mode?: "streaming";
  expected_pending?: { display: boolean; tex: string } | null;
  single_dollar?: boolean;
}

describe("scanMath fixtures", () => {
  for (const fixture of fixtures as Fixture[]) {
    it(fixture.name, () => {
      const result = scanMath(fixture.input, {
        streaming: fixture.mode === "streaming",
        singleDollar: fixture.single_dollar ?? true,
      });
      expect(result.spans.map(({ display, tex }) => ({ display, tex })), fixture.why).toEqual(fixture.expected_math_spans);
      const pending = result.pending ? { display: result.pending.display, tex: result.pending.tex } : null;
      expect(pending, fixture.why).toEqual(fixture.expected_pending ?? null);
    });
  }

  it("has at least 30 cases", () => {
    expect((fixtures as Fixture[]).length).toBeGreaterThanOrEqual(30);
  });
});

describe("scanMath details", () => {
  it("reports raw slices and offsets", () => {
    const text = "a $x$ b \\[y\\]";
    const { spans } = scanMath(text);
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual(["$x$", "\\[y\\]"]);
    expect(spans.map((s) => s.raw)).toEqual(["$x$", "\\[y\\]"]);
  });

  it("records plain-text dollars but not dollars inside code", () => {
    const { literalDollars } = scanMath("Pay $5 `echo $HOME` now");
    expect(literalDollars).toEqual([4]);
  });

  it("reports an open fence at the end", () => {
    expect(scanMath("```js\nlet a = $1", { streaming: true }).openFence).toBe(true);
    expect(scanMath("```js\nlet a\n```").openFence).toBe(false);
  });

  it("can turn single dollars off", () => {
    expect(scanMath("$x$ and $$y$$", { singleDollar: false }).spans.map((s) => s.tex)).toEqual(["y"]);
  });

  it("does not hang or throw on pathological input", () => {
    const nasty = "$".repeat(5000) + "\\(".repeat(2000) + "`".repeat(3000) + "[".repeat(2000);
    expect(() => scanMath(nasty, { streaming: true })).not.toThrow();
    expect(() => scanMath(nasty)).not.toThrow();
  });
});

describe("normalizeMathDelimiters", () => {
  it("rewrites every delimiter style to dollars", () => {
    expect(normalizeMathDelimiters("a \\(x\\) b")).toBe("a $x$ b");
    expect(normalizeMathDelimiters("\\[\n\\sum i\n\\]")).toBe("$$\n\\sum i\n$$");
    expect(normalizeMathDelimiters("where \\[x=1\\] holds")).toBe("where $x=1$ holds");
    expect(normalizeMathDelimiters("Id: $$\\begin{pmatrix}1\\end{pmatrix}$$ ok")).toBe("Id: $$\\begin{pmatrix}1\\end{pmatrix}$$ ok");
    expect(normalizeMathDelimiters("\\begin{align}\na&=b\n\\end{align}")).toBe("$$\n\\begin{align}\na&=b\n\\end{align}\n$$");
  });

  it("escapes plain-text dollars and keeps code untouched", () => {
    expect(normalizeMathDelimiters("It costs $5, and $x^2$ is `echo $HOME`")).toBe("It costs \\$5, and $x^2$ is `echo $HOME`");
    expect(normalizeMathDelimiters("```bash\necho $$\n```")).toBe("```bash\necho $$\n```");
    expect(normalizeMathDelimiters("Cost \\$5")).toBe("Cost \\$5");
  });

  it("leaves math fences and link destinations alone", () => {
    expect(normalizeMathDelimiters("```math\nE=mc^2\n```")).toBe("```math\nE=mc^2\n```");
    expect(normalizeMathDelimiters("[p](https://e.com/?a=$x$)")).toBe("[p](https://e.com/?a=$x$)");
  });

  it("normalizes line endings", () => {
    expect(normalizeMathDelimiters("\\(a\\)\r\nb")).toBe("$a$\nb");
  });

  it("is idempotent on the fixtures", () => {
    for (const fixture of fixtures as Fixture[]) {
      if (fixture.mode === "streaming") continue;
      const once = normalizeMathDelimiters(fixture.input);
      expect(normalizeMathDelimiters(once), fixture.name).toBe(once);
    }
  });
});

describe("normalizeMathDelimiters edge cases", () => {
  it("joins lines inside inline formulas and keeps glued formulas in \\(…\\)", () => {
    expect(normalizeMathDelimiters("\\(a +\nb\\)")).toBe("$a + b$");
    expect(normalizeMathDelimiters("ab\\(x\\)")).toBe("ab\\(x\\)");
    expect(normalizeMathDelimiters("\\(x\\)5")).toBe("\\(x\\)5");
  });
});
