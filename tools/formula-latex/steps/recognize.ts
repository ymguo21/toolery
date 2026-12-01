/**
 * Step `./steps/recognize.ts`: the formula as text, ready for clean-latex.
 *
 * Input  { systemFile, promptFile, temperature?, maxTokens? }  (promptFile goes with an image only)
 * Output { text, reasoning, finishReason }  (the shape of core/llm)
 *
 * Text input (typed, selected or from the clipboard) is LaTeX the user wants
 * rendered: it is passed on as it is, without an AI call. An image is sent to
 * the AI with the prompts, and the reply streams to the view as it grows.
 *
 * A follow-up (a question about the formula, or a change to make to it: a
 * misread symbol, but also "align at the equals signs" or "rename x to t")
 * goes to `answerFollowUp` from the protocol package with the request of the
 * first run, as `core/llm` does, and `EDIT_NOTE`. It works the same for a
 * screenshot and for LaTeX the user gave.
 */

import { answerFollowUp, defineStep, TooleryError, type AiContentPart, type AiRequest, type JsonObject } from "@toolery/protocol";

/**
 * Added to the follow-up note. The system prompt says to reproduce what is
 * written and change nothing; a requested change is exactly such a change,
 * so this says the request wins. Only on follow-ups: the first run is unchanged.
 */
export const EDIT_NOTE =
  "A requested change may alter the formula itself (its notation, layout, symbols or content): make it inside the tags even where the instructions above say to reproduce what is written. " +
  "The other rules for the LaTeX still apply: LaTeX only, as KaTeX supports it.";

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

export default defineStep<JsonObject, JsonObject>({
  name: "formula-latex/recognize",
  async run(input, context): Promise<JsonObject> {
    const source = context.input;
    const followUp = context.followUp;
    if (source.kind === "text" && !followUp) return { text: source.text, reasoning: null, finishReason: "stop" };

    const [system, prompt] = await Promise.all([
      context.readText(stringInput(input, "systemFile")),
      source.kind === "image" ? context.readText(stringInput(input, "promptFile")) : Promise.resolve(""),
    ]);
    context.cancel.throwIfCancelled();
    // The first message: the image with the prompt, or (on a follow-up about text input) the LaTeX the user gave.
    const first: string | AiContentPart[] =
      source.kind === "text"
        ? source.text
        : [
            { type: "image", image: source.image },
            { type: "text", text: prompt },
          ];
    const request: AiRequest = {
      system,
      messages: [{ role: "user", content: first }],
      temperature: numberInput(input, "temperature"),
      maxTokens: numberInput(input, "maxTokens"),
    };
    if (followUp) return { ...(await answerFollowUp(context, request, { note: EDIT_NOTE })) };

    let text = "";
    let reasoning = "";
    const result = await context.host.ai.complete(request, {
      cancel: context.cancel,
      onEvent: (event) => {
        if (event.type === "text") text += event.delta;
        else reasoning += event.delta;
        context.progress({ text, reasoning: reasoning === "" ? null : reasoning, finishReason: null });
      },
    });
    return { text: result.text, reasoning: result.reasoning ? result.reasoning : null, finishReason: result.finishReason };
  },
});
