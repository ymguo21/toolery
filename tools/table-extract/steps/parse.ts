/**
 * Step `./steps/parse.ts`: the model's answer as tables.
 *
 * Input  { text: string, finishReason?: string | null }   the output of the AI step
 * Output { tables: { header, rows, align }[], note: string | null, truncated: boolean }
 *
 * The rules are `parseAnswer`'s in `lib/table.ts`, which the view uses too.
 * A reply without a table is a result as well: the model's sentence becomes
 * `note`. An empty reply fails with "step_failed", so the view offers a retry.
 */

import { defineStep, TooleryError, type JsonObject } from "@toolery/protocol";
import { parseAnswer } from "../lib/table.ts";

export default defineStep<JsonObject, JsonObject>({
  name: "table-extract/parse",
  run(input) {
    const text = input.text;
    if (typeof text !== "string") {
      throw new TooleryError({ code: "step_failed", message: "parse: input.text must be a string" });
    }
    if (text.trim() === "") {
      throw new TooleryError({ code: "step_failed", message: "parse: the model returned an empty answer", retryable: true });
    }
    const finishReason = typeof input.finishReason === "string" ? input.finishReason : "stop";
    return parseAnswer(text, finishReason);
  },
});
