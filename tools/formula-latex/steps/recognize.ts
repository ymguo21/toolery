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
 * A follow-up ("revise" in the manifest) changes the formula as the user
 * asks: a misread symbol, but also "align at the equals signs" or "rename x
 * to t", for a screenshot or for LaTeX the user gave. It sends the same first
 * message (the image and the prompt, or the user's LaTeX), the current
 * version as the AI's reply, and `reviseRequest` from the protocol package,
 * the request `core/llm` sends for its own revise turns, with `EDIT_NOTE`
 * after its opening paragraph.
 */

import {
  defineStep,
  REVISE_FRAME,
  reviseRequest,
  TooleryError,
  type AiContentPart,
  type AiMessage,
  type JsonObject,
  type StepFollowUp,
} from "@toolery/protocol";

/**
 * The system prompt says to reproduce what is written and change nothing;
 * a follow-up asks for exactly such changes, so this tells the model that
 * the request wins. Only on follow-ups: the first run is unchanged.
 */
export const EDIT_NOTE =
  "The request may change the formula itself (its notation, layout, symbols or content): carry it out even where the instructions above say to reproduce what is written. " +
  "The output rules above still apply: LaTeX only, as KaTeX supports it.";

/** The last user message of a follow-up: `reviseRequest` with `EDIT_NOTE` after its opening paragraph. */
export function editRequest(followUp: Pick<StepFollowUp, "instruction" | "turns">): string {
  return `${REVISE_FRAME}\n\n${EDIT_NOTE}${reviseRequest(followUp).slice(REVISE_FRAME.length)}`;
}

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
    const followUp = context.followUp;
    if (source.kind === "text" && !followUp) return { text: source.text, reasoning: null, finishReason: "stop" };

    // The version a follow-up revises; checked before anything is read or sent.
    const previous = followUp?.previous.text;
    if (followUp && (typeof previous !== "string" || previous.trim() === "")) {
      throw new TooleryError({ code: "step_failed", message: "recognize: a follow-up needs the text of the previous result, but it has none" });
    }
    const [system, prompt] = await Promise.all([
      context.readText(stringInput(input, "systemFile")),
      source.kind === "image" ? context.readText(stringInput(input, "promptFile")) : Promise.resolve(""),
    ]);
    context.cancel.throwIfCancelled();
    // The first message as in the first run: the image with the prompt, or the LaTeX the user gave.
    const first: string | AiContentPart[] =
      source.kind === "text"
        ? source.text
        : [
            { type: "image", image: source.image },
            { type: "text", text: prompt },
          ];
    const messages: AiMessage[] = [{ role: "user", content: first }];
    if (followUp) messages.push({ role: "assistant", content: previous as string }, { role: "user", content: editRequest(followUp) });
    let text = "";
    let reasoning = "";
    const result = await context.host.ai.complete(
      {
        system,
        messages,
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
