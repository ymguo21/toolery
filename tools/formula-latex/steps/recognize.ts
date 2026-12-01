/**
 * Step `./steps/recognize.ts`: the formula as text, ready for clean-latex.
 *
 * Input  { systemFile, promptFile, temperature?, maxTokens? }
 * Output { text, reasoning, finishReason }  (the shape of core/llm)
 *
 * Text input (typed, selected or from the clipboard) is LaTeX the user wants
 * rendered: it is passed on as it is, without an AI call. An image is sent to
 * the AI with the prompts, and the reply streams to the view as it grows.
 */

import { defineStep, TooleryError, type JsonObject } from "@toolery/protocol";

function stringInput(input: JsonObject, key: string): string {
  const value = input[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new TooleryError({ code: "bad_request", message: `recognize: "${key}" must be a non-empty string` });
  }
  return value;
}

function numberInput(input: JsonObject, key: string): number | undefined {
  const value = input[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export default defineStep({
  name: "formula-latex/recognize",
  async run(input, context) {
    const source = context.input;
    if (source.kind === "text") return { text: source.text, reasoning: null, finishReason: "stop" };

    const [system, prompt] = await Promise.all([context.readText(stringInput(input, "systemFile")), context.readText(stringInput(input, "promptFile"))]);
    context.cancel.throwIfCancelled();
    let text = "";
    let reasoning = "";
    const result = await context.host.ai.complete(
      {
        system,
        messages: [{ role: "user", content: [{ type: "image", image: source.image }, { type: "text", text: prompt }] }],
        temperature: numberInput(input, "temperature"),
        maxTokens: numberInput(input, "maxTokens"),
      },
      {
        cancel: context.cancel,
        onEvent: (event) => {
          if (event.type === "text") text += event.delta;
          else reasoning += event.delta;
          context.progress({ text, reasoning: reasoning === "" ? null : reasoning, finishReason: null });
        },
      },
    );
    return { text: result.text, reasoning: result.reasoning ? result.reasoning : null, finishReason: result.finishReason };
  },
});
