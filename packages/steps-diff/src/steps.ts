import { defineStep, TooleryError, type Json, type JsonObject, type StepDefinition } from "@toolery/protocol";
import { cleanRewrite } from "./clean.ts";
import { computeDiff } from "./review.ts";

function requireString(input: JsonObject, key: string, step: string): string {
  const value: Json | undefined = input[key];
  if (typeof value !== "string") {
    throw new TooleryError({ code: "step_failed", message: `${step}: input "${key}" must be a string`, detail: { key } });
  }
  return value;
}

/** core/diff — input { before, after }, output DiffResult. */
export const diffStep: StepDefinition = defineStep({
  name: "core/diff",
  run(input) {
    const before = requireString(input, "before", "core/diff");
    const after = requireString(input, "after", "core/diff");
    return computeDiff(before, after);
  },
});

/**
 * core/clean-rewrite — input { original, text, finishReason? }, output { text, cleaned }.
 * `finishReason` is the `finishReason` of the core/llm output; "length" fails the step.
 */
export const cleanRewriteStep: StepDefinition = defineStep({
  name: "core/clean-rewrite",
  run(input) {
    const original = requireString(input, "original", "core/clean-rewrite");
    const text = requireString(input, "text", "core/clean-rewrite");
    const reason = input.finishReason;
    const result = cleanRewrite(original, text, typeof reason === "string" ? reason : null);
    return { text: result.text, cleaned: result.cleaned };
  },
});

/** The core steps of this package, keyed by the name a manifest uses. */
export const steps: { [ref: string]: StepDefinition } = {
  "core/diff": diffStep,
  "core/clean-rewrite": cleanRewriteStep,
};
