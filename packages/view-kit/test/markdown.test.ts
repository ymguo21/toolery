import { describe, expect, it } from "vitest";
import { renderMarkdown, renderMarkdownBlocks } from "../src/index.ts";
import { sanitizeToFragment, serializeFragment } from "../src/sanitize.ts";
import { assertSafe, toElement } from "./helpers.ts";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("renderMarkdown basics", () => {
  it("renders common Markdown", () => {
    const root = toElement(renderMarkdown("# Title\n\n- one\n- **two**\n\n> quote\n\n1. a\n2. b\n\n---\n\n~~gone~~"));
    expect(root.querySelector("h1")?.textContent).toBe("Title");
    expect(root.querySelectorAll("ul li")).toHaveLength(2);
    expect(root.querySelector("strong")?.textContent).toBe("two");
    expect(root.querySelector("blockquote")).not.toBeNull();
    expect(root.querySelectorAll("ol li")).toHaveLength(2);
    expect(root.querySelector("hr")).not.toBeNull();
    expect(root.querySelector("s, del")?.textContent).toBe("gone");
  });

  it("renders math inline, in tables and as display", () => {
    const root = toElement(renderMarkdown("Area $\\pi r^2$.\n\n| f | v |\n|---|--:|\n| $|x|$ | 1 |\n\n$$\n\\int_0^1 x\\,dx\n$$"));
    expect(root.querySelectorAll(".tb-math-inline")).toHaveLength(2);
    expect(root.querySelector("td .tb-math")).not.toBeNull();
    expect(root.querySelector("td.tb-align-right")).not.toBeNull();
    expect(root.querySelectorAll("tr")).toHaveLength(2);
    expect(root.querySelector(".tb-math-display annotation")?.textContent).toBe("\\int_0^1 x\\,dx");
  });

  it("keeps Markdown from touching formula contents", () => {
    const root = toElement(renderMarkdown("$a_1 * b_2 * c$ and $$\n\\begin{aligned}a&=1\\\\\nb&=2\n\\end{aligned}\n$$"));
    expect(root.querySelector("em")).toBeNull();
    const annotations = Array.from(root.querySelectorAll("annotation")).map((a) => a.textContent);
    expect(annotations[0]).toBe("a_1 * b_2 * c");
    expect(annotations[1]).toContain("a&=1\\\\");
  });

  it("shows broken formulas as their source with the error as a tooltip", () => {
    const root = toElement(renderMarkdown("bad $\\nope{x}$ here"));
    const error = root.querySelector(".tb-math-error");
    expect(error?.textContent).toBe("$\\nope{x}$");
    expect(error?.getAttribute("title")).toMatch(/Undefined control sequence/);
  });

  it("highlights closed code blocks and leaves prices alone", () => {
    const root = toElement(renderMarkdown("Costs $5 and $10.\n\n```python\nprint('$x$')\n```"));
    expect(root.querySelector(".tb-math")).toBeNull();
    expect(root.textContent).toContain("Costs $5 and $10.");
    const code = root.querySelector("pre.tb-code code");
    expect(code?.className).toContain("language-python");
    expect(code?.querySelector("[class^=hljs-]")).not.toBeNull();
    expect(code?.textContent).toBe("print('$x$')");
  });

  it("shows unknown languages as plain escaped code", () => {
    const root = toElement(renderMarkdown("```nolang\n<b>x</b>\n```"));
    expect(root.querySelector("code b")).toBeNull();
    expect(root.querySelector("code")?.textContent).toBe("<b>x</b>");
  });

  it("renders math in image alt text and puts formula source into attributes", () => {
    const html = renderMarkdown('![area $\\pi r^2$](https://example.com/a.png) [l](https://example.com "t $x$")');
    const root = toElement(html);
    expect(root.querySelector("a.tb-image-link .tb-math")).not.toBeNull();
    expect(root.querySelector("a[title]:not(.tb-image-link)")?.getAttribute("title")).toBe("t $x$");
    expect(html).not.toContain("\uE000");
  });

  it("replaces private-use characters from the input instead of confusing them with placeholders", () => {
    const html = renderMarkdown("odd \uE000 0 \uE001 text $x$");
    expect(html).not.toContain("\uE000");
    expect(toElement(html).querySelectorAll(".tb-math")).toHaveLength(1);
  });
});

describe("renderMarkdown security", () => {
  const attacks = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    '<a href="javascript:alert(1)">x</a>',
    "<iframe src=https://evil.example></iframe>",
    "<form action=https://evil.example><input name=a><button>go</button></form>",
    "<svg onload=alert(1)><circle/></svg>",
    "<p style=\"background:url(https://evil.example/t)\" onclick=x>styled</p>",
    "[click](javascript:alert(1))",
    "[click](JavaScript:alert(1))",
    "[click](  javascript:alert(1))",
    "[click](vbscript:msgbox(1))",
    "[click](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
    "[click](file:///etc/passwd)",
    "[rel](relative/page.html)",
    "<javascript:alert(1)>",
    "![t](https://evil.example/pixel.png?d=secret)",
    "![t](//evil.example/pixel.png)",
    "![t](data:image/svg+xml;base64,PHN2Zy8+)",
    '[x](https://ok.example "title" onclick="alert(1)")',
    "$\\href{javascript:alert(1)}{x}$",
    "$\\includegraphics{https://evil.example/a.png}$",
    "<style>body{background:url(https://evil.example)}</style>",
    "<math><mtext><img src=x onerror=alert(1)></mtext></math>",
  ];

  for (const attack of attacks) {
    it(`neutralises ${attack.slice(0, 50)}`, () => {
      assertSafe(renderMarkdown(attack));
      assertSafe(renderMarkdown(attack, { streaming: true }));
      assertSafe(renderMarkdown(`Intro\n\n${attack.slice(0, Math.ceil(attack.length / 2))}`, { streaming: true }));
    });
  }

  it("turns remote images into links and keeps small data images", () => {
    const root = toElement(renderMarkdown(`![remote](https://example.com/a.png) ![inline](${PNG})`));
    expect(root.querySelector("a.tb-image-link")?.getAttribute("href")).toBe("https://example.com/a.png");
    expect(root.querySelectorAll("img")).toHaveLength(1);
    assertSafe(root.innerHTML, true);
  });

  it("keeps http, https and mailto links with rel set", () => {
    const root = toElement(renderMarkdown("[a](https://a.example) [b](http://b.example) [c](mailto:c@example.com)"));
    const links = Array.from(root.querySelectorAll("a"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://a.example", "http://b.example", "mailto:c@example.com"]);
    expect(links.every((a) => a.getAttribute("rel") === "noopener noreferrer")).toBe(true);
  });

  it("shows raw HTML as text", () => {
    expect(toElement(renderMarkdown("<b>bold?</b>")).textContent).toContain("<b>bold?</b>");
  });

  it("sanitizer drops dangerous raw HTML as a second line of defence", () => {
    const html = serializeFragment(
      sanitizeToFragment(
        '<p onclick="x" style="color:red" id="window">a<script>alert(1)</script><a href="javascript:1">j</a><a href=" https://ok.example">k</a></p><svg><use href="#x"/></svg><iframe></iframe><!-- c --><custom-el>kept text</custom-el><ol start="3" onclick="y"><li>i</li></ol><ol start="x"></ol>',
      ),
    );
    assertSafe(html);
    expect(html).toContain("kept text");
    expect(html).not.toContain("alert");
    expect(html).not.toContain("id=");
    expect(html).toContain('start="3"');
    expect(toElement(html).querySelectorAll("a")).toHaveLength(1);
  });
});

const STREAM_DOC = [
  "# Notes on $E=mc^2$",
  "",
  "Some **bold** and *italic* text with `code`, a [link](https://example.com/page) and a price of $5.",
  "",
  "$$",
  "\\int_0^1 x^2\\,dx = \\frac{1}{3}",
  "$$",
  "",
  "| Symbol | Meaning |",
  "|:------|-------:|",
  "| $\\alpha$ | angle |",
  "| $|x|$ | absolute value |",
  "",
  "```python",
  "def f(x):",
  "    return x ** 2  # $not math$",
  "```",
  "",
  "1. First \\(a+b\\)",
  "2. Second",
  "",
  "\\[",
  "\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}",
  "\\]",
  "",
  "> quoted ~~text~~ and ![img](https://example.com/i.png)",
  "",
  "\\begin{aligned}",
  "a &= b \\\\[4pt]",
  "c &= d",
  "\\end{aligned}",
  "",
  "Done.",
].join("\n");

describe("streaming tolerance", () => {
  it("renders every prefix of a mixed document without throwing, leaking or failing math", () => {
    for (let end = 0; end <= STREAM_DOC.length; end++) {
      const prefix = STREAM_DOC.slice(0, end);
      let html = "";
      expect(() => {
        html = renderMarkdown(prefix, { streaming: true });
      }, `prefix ${end}`).not.toThrow();
      assertSafe(html);
      expect(html, `prefix ${end}: ${JSON.stringify(prefix.slice(-40))}`).not.toContain("tb-math-error");
      expect(html).not.toContain("\uE000");
    }
    const final = toElement(renderMarkdown(STREAM_DOC));
    expect(final.querySelectorAll(".tb-math-display")).toHaveLength(3);
    expect(final.querySelector("table")).not.toBeNull();
    expect(final.querySelector(".tb-math-error")).toBeNull();
  });

  it("completes emphasis, inline code and links at the end", () => {
    expect(toElement(renderMarkdown("Text **bol", { streaming: true })).querySelector("strong")?.textContent).toBe("bol");
    expect(toElement(renderMarkdown("Run `npm ins", { streaming: true })).querySelector("code")?.textContent).toBe("npm ins");
    const link = toElement(renderMarkdown("See [the docs](https://exa", { streaming: true }));
    expect(link.querySelector("a")).toBeNull();
    expect(link.textContent).toContain("the docs");
    expect(link.textContent).not.toContain("](");
  });

  it("heals emphasis around formula placeholders without touching the formula", () => {
    const root = toElement(renderMarkdown("Text **bold $a_1*b_2$ and", { streaming: true }));
    const strong = root.querySelector("strong");
    expect(strong?.querySelector(".tb-math annotation")?.textContent).toBe("a_1*b_2");
    expect(strong?.textContent).toContain("and");
    expect(root.querySelector("em")).toBeNull();
    const pending = toElement(renderMarkdown("*note* \\(x_1 **", { streaming: true }));
    expect(pending.querySelector(".tb-math-pending")?.textContent).toBe("\\(x_1 **");
  });

  it("shows an unclosed code fence as unhighlighted code", () => {
    const root = toElement(renderMarkdown("Intro\n\n```js\nconst a = **1", { streaming: true }));
    const code = root.querySelector("pre code");
    expect(code?.classList.contains("tb-code-incomplete")).toBe(true);
    expect(code?.querySelector("[class^=hljs-]")).toBeNull();
    expect(code?.textContent).toBe("const a = **1");
  });

  it("holds back a table until its delimiter row is complete", () => {
    expect(toElement(renderMarkdown("Intro\n\n| a | b |", { streaming: true })).textContent).not.toContain("|");
    expect(toElement(renderMarkdown("Intro\n\n| a | b |\n|---|-", { streaming: true })).textContent).not.toContain("|");
    expect(toElement(renderMarkdown("| a | b |\n|---|---|\n| 1 |", { streaming: true })).querySelector("table")).not.toBeNull();
    // Without streaming nothing is held back.
    expect(toElement(renderMarkdown("Intro\n\n| a | b |")).textContent).toContain("| a | b |");
  });

  it("shows pending formulas as muted source, not as KaTeX errors", () => {
    const root = toElement(renderMarkdown("Result:\n\n$$\n\\frac{1}{", { streaming: true }));
    expect(root.querySelector(".tb-math-pending")?.textContent).toBe("$$\n\\frac{1}{");
    expect(root.querySelector(".tb-math-error")).toBeNull();
    expect(toElement(renderMarkdown("Let $x^2 + ", { streaming: true })).textContent).toContain("$x^2 +");
  });

  it("keeps block keys of finished blocks stable as text grows", () => {
    const a = renderMarkdownBlocks("One $x$.\n\nTwo", { streaming: true });
    const b = renderMarkdownBlocks("One $x$.\n\nTwo three\n\n$$\ny", { streaming: true });
    expect(b[0]!.key).toBe(a[0]!.key);
    expect(b[0]!.html).toBe(a[0]!.html);
    expect(b[1]!.key).not.toBe(a[1]!.key);
  });
});

describe("line breaks", () => {
  it("keeps a single line break when asked, and joins the lines otherwise", () => {
    const text = "### 3.4 Title line\nfirst line\nsecond line $x_i$\n\nnext paragraph";
    expect(renderMarkdown(text)).not.toContain("<br");
    const root = toElement(renderMarkdown(text, { breaks: true }));
    expect(root.querySelectorAll("br")).toHaveLength(1);
    expect(root.querySelector("h3")?.textContent).toBe("3.4 Title line");
    expect(root.querySelectorAll(".tb-math")).toHaveLength(1);
    const blocks = renderMarkdownBlocks("a\nb", { breaks: true });
    expect(blocks[0]!.key).not.toBe(renderMarkdownBlocks("a\nb")[0]!.key);
  });
});
