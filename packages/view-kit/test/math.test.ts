import { beforeEach, describe, expect, it } from "vitest";
import { adaptTex, clearMathCache, hydrateStyles, renderMath } from "../src/math.ts";
import { setHtml } from "../src/index.ts";

beforeEach(() => clearMathCache());

describe("renderMath", () => {
  it("renders inline and display math with MathML for copying", () => {
    const inline = renderMath("x^2");
    expect(inline.error).toBeNull();
    expect(inline.html).toContain('class="tb-math tb-math-inline"');
    expect(inline.html).toContain('<annotation encoding="application/x-tex">x^2</annotation>');
    const display = renderMath("\\frac{a}{b}", { display: true });
    expect(display.error).toBeNull();
    expect(display.html).toContain("katex-display");
  });

  it("never emits style attributes, only data-tb-style", () => {
    const { html } = renderMath("\\sqrt{\\frac{a}{b}} + \\left(\\sum_{i=1}^{n} x_i\\right)", { display: true });
    expect(html).not.toMatch(/\sstyle="/);
    expect(html).toContain("data-tb-style=");
  });

  it("returns a readable error instead of throwing", () => {
    const undefinedCommand = renderMath("\\notacommand{x}");
    expect(undefinedCommand.error).toMatch(/Undefined control sequence/);
    expect(undefinedCommand.error).not.toMatch(/^KaTeX parse error/);
    expect(undefinedCommand.html).toContain("tb-math-error");
    expect(undefinedCommand.html).toContain("\\notacommand{x}");

    const unbalanced = renderMath("\\frac{a}{");
    expect(unbalanced.error).toBeTruthy();

    expect(renderMath("   ").error).toBe("Empty formula");
    expect(renderMath("x".repeat(30_000)).error).toMatch(/too long/);
  });

  it("escapes the source in the error markup", () => {
    const { html, error } = renderMath('\\bad{<img src=x onerror="alert(1)">}');
    expect(error).toBeTruthy();
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("does not throw on very deep nesting", () => {
    const deep = "{".repeat(5000) + "x" + "}".repeat(5000);
    expect(() => renderMath(deep)).not.toThrow();
  });

  it("refuses untrusted commands", () => {
    const { html } = renderMath("\\href{javascript:alert(1)}{x}");
    expect(html).not.toMatch(/href=/);
    expect(html).not.toContain("<a ");
  });

  it("supports mhchem", () => {
    expect(renderMath("\\ce{H2O}").error).toBeNull();
  });

  it("does not let \\gdef leak between formulas", () => {
    expect(renderMath("\\gdef\\foo{1}\\foo").error).toBeNull();
    expect(renderMath("\\foo").error).toMatch(/Undefined control sequence/);
  });

  it("caches by mode and source", () => {
    expect(renderMath("y")).toBe(renderMath("y"));
    expect(renderMath("y")).not.toBe(renderMath("y", { display: true }));
  });
});

describe("adaptTex", () => {
  it("rewrites constructs KaTeX lacks", () => {
    expect(adaptTex("a \\label{eq1} = \\eqref{eq1}", true).tex).toBe("a  = \\text{(eq1)}");
    expect(adaptTex("\\mbox{if } x", false).tex).toBe("\\text{if } x");
    expect(adaptTex("\\begin{eqnarray}a&=&b\\end{eqnarray}", true).tex).toBe("\\begin{array}{rcl}a&=&b\\end{array}");
    expect(adaptTex("x \\tag{1}", false).display).toBe(true);
    expect(renderMath("a = b \\label{x}", { display: true }).error).toBeNull();
    expect(renderMath("\\begin{eqnarray}a&=&b\\\\c&=&d\\end{eqnarray}", { display: true }).error).toBeNull();
  });
});

describe("hydrateStyles", () => {
  it("moves data-tb-style into element.style inside math only", () => {
    const host = document.createElement("div");
    setHtml(host, `${renderMath("\\frac{1}{2}").html}<span class="other" data-tb-style="color:red">x</span>`);
    const styled = host.querySelector<HTMLElement>(".tb-math .vlist");
    expect(styled?.style.height).toMatch(/em$/);
    expect(host.querySelector(".tb-math [data-tb-style]")).toBeNull();
    expect(host.querySelector<HTMLElement>(".other")?.getAttribute("data-tb-style")).toBe("color:red");
    expect(host.querySelector<HTMLElement>(".other")?.style.color).toBe("");
    hydrateStyles(host);
  });
});
