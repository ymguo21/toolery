import { describe, expect, it } from "vitest";
import { ThinkTagSplitter, type SplitSegment } from "../src/index.ts";
import { every, perChar, randomCuts } from "./helpers.ts";

function split(chunks: string[]): { text: string; reasoning: string; segments: SplitSegment[][] } {
  const splitter = new ThinkTagSplitter();
  const segments: SplitSegment[][] = [];
  for (const chunk of chunks) segments.push(splitter.push(chunk));
  segments.push(splitter.end());
  const flat = segments.flat();
  return {
    text: flat.filter((s) => s.type === "text").map((s) => s.delta).join(""),
    reasoning: flat.filter((s) => s.type === "reasoning").map((s) => s.delta).join(""),
    segments,
  };
}

function allCuts(input: string): string[][] {
  const cuts = [[input], perChar(input)];
  for (const size of [2, 3, 4, 5, 8]) cuts.push(every(input, size));
  for (let seed = 1; seed <= 20; seed++) cuts.push(randomCuts(input, seed));
  return cuts;
}

describe("ThinkTagSplitter", () => {
  const cases: [string, string, string][] = [
    ["<think>plan it</think>The answer.", "plan it", "The answer."],
    ["<think>\nplan it\n</think>\n\nThe answer.", "plan it\n", "The answer."],
    ["  \n<think>plan</think>Answer", "plan", "Answer"],
    ["<thinking>deep</thinking>Answer", "deep", "Answer"],
    ["<reasoning>r</reasoning>Answer", "r", "Answer"],
    ["<thought>t</thought>Answer", "t", "Answer"],
    ["<think></think>Answer", "", "Answer"],
    // No tag at the start: everything is text, including later tags.
    ["Plain answer.", "", "Plain answer."],
    ["Use <think> tags like <think>this</think>.", "", "Use <think> tags like <think>this</think>."],
    ["<b>bold</b> answer", "", "<b>bold</b> answer"],
    ["<thin air", "", "<thin air"],
    ["<", "", "<"],
    ["<think", "", "<think"],
    // An unclosed block is all reasoning.
    ["<think>still thinking when the stream ended", "still thinking when the stream ended", ""],
    // A closing tag of a different name does not close the block.
    ["<think>a</thinking>b</think>c", "a</thinking>b", "c"],
    // A literal tag inside the answer, after the block, stays.
    ["<think>x</think>Write <think> in XML.", "x", "Write <think> in XML."],
    // Almost-closing sequences inside reasoning.
    ["<think>a</thin b </ c</think>done", "a</thin b </ c", "done"],
    ["   ", "", "   "],
    ["", "", ""],
  ];

  it.each(cases)("%j", (input, reasoning, text) => {
    for (const chunks of allCuts(input)) {
      const out = split(chunks);
      expect({ reasoning: out.reasoning, text: out.text }).toEqual({ reasoning, text });
    }
  });

  it("never emits part of an opening tag as text", () => {
    const out = split(perChar("<think>abc</think>xyz"));
    for (const batch of out.segments) {
      for (const segment of batch) {
        if (segment.type === "text") expect(segment.delta).not.toMatch(/[<>]/);
      }
    }
  });

  it("never emits part of a closing tag as reasoning", () => {
    const out = split(perChar("<think>abc</think>xyz"));
    for (const batch of out.segments) {
      for (const segment of batch) {
        if (segment.type === "reasoning") expect(segment.delta).not.toMatch(/[<>/]/);
      }
    }
  });

  it("releases text as soon as the start can no longer be a tag", () => {
    const splitter = new ThinkTagSplitter();
    expect(splitter.push("<")).toEqual([]);
    expect(splitter.push("t")).toEqual([]);
    expect(splitter.push("x")).toEqual([{ type: "text", delta: "<tx" }]);
    expect(splitter.push("more")).toEqual([{ type: "text", delta: "more" }]);
  });

  it("releases ordinary text immediately", () => {
    const splitter = new ThinkTagSplitter();
    expect(splitter.push("Hello")).toEqual([{ type: "text", delta: "Hello" }]);
  });

  it("holds at most a partial closing tag inside a block", () => {
    const splitter = new ThinkTagSplitter();
    expect(splitter.push("<think>abc</")).toEqual([{ type: "reasoning", delta: "abc" }]);
    expect(splitter.push("thi")).toEqual([]);
    expect(splitter.push("nk>ok")).toEqual([{ type: "text", delta: "ok" }]);
  });

  it("gives up on a tag after a long run of leading whitespace", () => {
    const spaces = " ".repeat(300);
    const out = split([spaces, "<think>x</think>y"]);
    expect(out.text).toBe(`${spaces}<think>x</think>y`);
    expect(out.reasoning).toBe("");
  });

  it("passthrough releases held text and stops looking for tags", () => {
    const splitter = new ThinkTagSplitter();
    expect(splitter.push("  <thi")).toEqual([]);
    expect(splitter.passthrough()).toEqual([{ type: "text", delta: "  <thi" }]);
    expect(splitter.push("nk>x")).toEqual([{ type: "text", delta: "nk>x" }]);
    expect(splitter.decided).toBe(true);
  });

  it("accepts a custom tag list", () => {
    const splitter = new ThinkTagSplitter(["seed:think"]);
    const out = [...splitter.push("<seed:think>r</seed:think>a"), ...splitter.end()];
    expect(out).toEqual([
      { type: "reasoning", delta: "r" },
      { type: "text", delta: "a" },
    ]);
  });
});
