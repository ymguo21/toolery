import { describe, expect, it } from "vitest";
import { TooleryError } from "@toolery/protocol";
import { cleanRewrite } from "../src/index.ts";

const clean = (original: string, reply: string, finishReason?: string | null) => cleanRewrite(original, reply, finishReason);

describe("cleanRewrite: result tags", () => {
  it("takes the last closed non-empty block", () => {
    expect(clean("Helo.", "<result>Hallo.</result>\nWait, fixing.\n<result>Hello.</result>").text).toBe("Hello.");
  });
  it("ignores an empty later block and text outside blocks", () => {
    expect(clean("Helo.", "Thinking…\n<result>Hello.</result><result></result>").text).toBe("Hello.");
  });
  it("uses an unclosed block when none closed", () => {
    expect(clean("Helo.", "<result>Hello.").text).toBe("Hello.");
  });
  it("drops a stray closing tag when there is no opening tag", () => {
    expect(clean("Helo.", "Hello.</result>").text).toBe("Hello.");
  });
  it("keeps tags that belong to the source text", () => {
    const original = "Use <result>x</result> here";
    expect(clean(original, "<result>Use <result>x</result> here.</result>").text).toBe("Use <result>x</result> here.");
  });
});

describe("cleanRewrite: wrappers", () => {
  it("strips a preamble line", () => {
    const r = clean("Helo world.", "Here is the corrected text:\n\nHello world.");
    expect(r.text).toBe("Hello world.");
    expect(r.cleaned).toContain("preamble");
  });
  it("strips a Chinese preamble", () => {
    expect(clean("你好世界", "以下是修改后的文本：\n你好，世界。").text).toBe("你好，世界。");
  });
  it("keeps a first line that only looks like a preamble when the original has one too", () => {
    const original = "Here is the plan:\n- do it";
    expect(clean(original, "Here is the plan:\n- Do it.").text).toBe("Here is the plan:\n- Do it.");
  });
  it("keeps a single-line reply ending in a colon", () => {
    expect(clean("here are the result:", "Here are the results:").text).toBe("Here are the results:");
  });
  it("strips a trailing note paragraph", () => {
    const r = clean("Helo world.", "Hello world.\n\nNote: I fixed the spelling of “Hello”.");
    expect(r.text).toBe("Hello world.");
    expect(r.cleaned).toContain("trailing-note");
  });
  it("keeps a note paragraph that the original also has", () => {
    const original = "Text here.\n\nNote: keep this.";
    expect(clean(original, "Text here.\n\nNote: Keep this.").text).toBe("Text here.\n\nNote: Keep this.");
  });
  it("strips an outer markdown fence", () => {
    expect(clean("Helo", "```markdown\nHello\n```").text).toBe("Hello");
    expect(clean("Helo", "```\nHello\n```").text).toBe("Hello");
  });
  it("keeps a fence when the original is fenced", () => {
    const original = "```js\nlet x = 1\n```";
    expect(clean(original, "```js\nlet x = 1;\n```").text).toBe("```js\nlet x = 1;\n```");
  });
  it("strips wrapping quotes the original did not have", () => {
    expect(clean("Helo world.", "\"Hello world.\"").text).toBe("Hello world.");
    expect(clean("你好世界", "「你好，世界」").text).toBe("你好，世界");
  });
  it("keeps quotes when the original is quoted or the quotes are not a wrapper", () => {
    expect(clean("\"Helo\"", "\"Hello\"").text).toBe("\"Hello\"");
    expect(clean("Yes he said no", "\"Yes,\" he said, \"no.\"").text).toBe("\"Yes,\" he said, \"no.\"");
  });
});

describe("cleanRewrite: whitespace and line endings", () => {
  it("restores the trailing newline the model dropped", () => {
    const r = clean("Helo world.\n", "Hello world.");
    expect(r.text).toBe("Hello world.\n");
    expect(r.cleaned).toContain("whitespace");
  });
  it("restores leading indentation and removes added outer whitespace", () => {
    expect(clean("  helo", "\n\nHello  \n").text).toBe("  Hello");
  });
  it("matches CRLF line endings of the original", () => {
    expect(clean("a\r\nb\r\n", "A\nB").text).toBe("A\r\nB\r\n");
  });
  it("turns CRLF into LF when the original has no CR", () => {
    expect(clean("a\nb", "A\r\nB").text).toBe("A\nB");
  });
  it("leaves inner blank lines and indentation alone", () => {
    const reply = "Para one.\n\n    code line\n\nPara two.";
    expect(clean("Para one.\n\n    code line\n\npara two.", reply).text).toBe(reply);
  });
});

describe("cleanRewrite: no-change replies", () => {
  it("returns the original for short 'nothing to fix' replies", () => {
    for (const reply of ["No changes needed.", "The text is already correct.", "无需修改。", "没有发现错误"]) {
      const r = clean("Everything is fine here.", reply);
      expect(r.text).toBe("Everything is fine here.");
      expect(r.cleaned).toContain("no-change-reply");
    }
  });
  it("does not treat a real correction as a no-change reply", () => {
    expect(clean("no change needed", "No change is needed.").text).toBe("No change is needed.");
  });
  it("does not fire on long replies", () => {
    const reply = "No changes needed. " + "But this is a much longer text that continues for a while and more.";
    expect(clean("x", reply).text).toBe(reply);
  });
});

describe("cleanRewrite: failures", () => {
  it("fails with step_failed when the output was truncated", () => {
    try {
      clean("Helo world.", "Hello wor", "length");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(TooleryError);
      expect((error as TooleryError).info.code).toBe("step_failed");
      expect((error as TooleryError).message).toMatch(/cut off/);
    }
  });
  it("fails with content_filter when filtered", () => {
    expect(() => clean("x", "", "content_filter")).toThrowError(/content filter/);
  });
  it("fails on an empty reply", () => {
    expect(() => clean("Helo", "   ")).toThrowError(TooleryError);
    expect(() => clean("Helo", "<result></result>")).toThrowError(TooleryError);
  });
  it("accepts stop, other and missing finish reasons", () => {
    expect(clean("a", "A", "stop").text).toBe("A");
    expect(clean("a", "A", "other").text).toBe("A");
    expect(clean("a", "A", null).text).toBe("A");
  });
  it("passes an all-whitespace original through", () => {
    expect(clean("  \n", "").text).toBe("  \n");
  });
});

describe("cleanRewrite: leaves plain replies alone", () => {
  it("does not touch an ordinary corrected text", () => {
    const r = clean("I has a apple.", "I have an apple.");
    expect(r).toEqual({ text: "I have an apple.", cleaned: [] });
  });
  it("does not touch text containing colons, quotes or code inside", () => {
    const reply = "Use `npm test`: it runs \"vitest\".\n\nThen deploy.";
    expect(clean("Use `npm test`: it run \"vitest\".\n\nThen deploy.", reply).text).toBe(reply);
  });
});
