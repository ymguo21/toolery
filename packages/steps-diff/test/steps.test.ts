import { describe, expect, it } from "vitest";
import { TooleryError, type StepContext } from "@toolery/protocol";
import { changeContext, computeDiff, previewRewrite, steps } from "../src/index.ts";

const context = {} as StepContext;

describe("steps table", () => {
  it("exposes core/diff and core/clean-rewrite", () => {
    expect(Object.keys(steps).sort()).toEqual(["core/clean-rewrite", "core/diff"]);
  });

  it("core/diff returns JSON-serialisable output", async () => {
    const out = await steps["core/diff"]!.run({ before: "She go home.", after: "She goes home." }, context);
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
    expect(out.identical).toBe(false);
    expect((out.changes as unknown[]).length).toBe(1);
  });

  it("core/diff reports identical input", async () => {
    const out = await steps["core/diff"]!.run({ before: "Same.", after: "Same." }, context);
    expect(out).toMatchObject({ identical: true, changes: [], changeRatio: 0, largeChange: false });
  });

  it("core/diff rejects non-string input", async () => {
    await expect(async () => steps["core/diff"]!.run({ before: 1, after: "x" }, context)).rejects.toThrow(TooleryError);
  });

  it("core/clean-rewrite passes finishReason through", async () => {
    const run = steps["core/clean-rewrite"]!.run;
    await expect(async () => run({ original: "a", text: "A", finishReason: "length" }, context)).rejects.toMatchObject({
      info: { code: "step_failed" },
    });
    expect(await run({ original: "a\n", text: "<result>A</result>", finishReason: "stop" }, context)).toEqual({
      text: "A\n",
      cleaned: ["result-tag", "whitespace"],
    });
    expect(await run({ original: "a", text: "A", finishReason: null }, context)).toMatchObject({ text: "A" });
  });
});

describe("large change flag", () => {
  it("is raised when the model answered instead of proofreading", () => {
    const before = "Can you tell me what the weather is going to be like tomorrow in the city?";
    const after = "Tomorrow will be sunny with a high of 24 degrees and light winds from the west.";
    const result = computeDiff(before, after);
    expect(result.changeRatio).toBeGreaterThan(0.5);
    expect(result.largeChange).toBe(true);
  });
  it("is not raised for normal corrections or very short texts", () => {
    expect(computeDiff("She go to school every day with her brother.", "She goes to school every day with her brother.").largeChange).toBe(false);
    expect(computeDiff("Hi", "Hello").largeChange).toBe(false);
  });
});

describe("changeContext", () => {
  it("returns the sentence before and after applying only that change", () => {
    const before = "First sentence is ok. She go to school. Third one has a error.";
    const after = "First sentence is ok. She goes to school. Third one has an error.";
    const diff = computeDiff(before, after);
    const ctx = changeContext(before, diff.changes, diff.changes[0]!);
    expect(ctx.context).toBe("She go to school.");
    expect(ctx.contextAfter).toBe("She goes to school.");
  });
  it("cuts long sentences to a window around the change", () => {
    const before = `${"word ".repeat(300)}teh end`;
    const after = `${"word ".repeat(300)}the end`;
    const diff = computeDiff(before, after);
    const ctx = changeContext(before, diff.changes, diff.changes[0]!, 50);
    expect(ctx.context.length).toBeLessThanOrEqual(52);
    expect(ctx.context.startsWith("…")).toBe(true);
    expect(ctx.context).toContain("teh");
  });
});

describe("previewRewrite", () => {
  it("shows streamed text inside result tags", () => {
    expect(previewRewrite("<result>Hello wo")).toBe("Hello wo");
    expect(previewRewrite("<result>Hello</res")).toBe("Hello");
    expect(previewRewrite("<result>Hello</result> trailing")).toBe("Hello");
    expect(previewRewrite("plain")).toBe("plain");
  });
});
