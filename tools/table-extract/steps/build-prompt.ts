/**
 * Step `./steps/build-prompt.ts`: what to ask the model, for `core/llm`.
 *
 * A screenshot is sent as an image with the image prompts; text (selected or
 * typed) goes in the text prompts, between markers. The pipeline cannot
 * branch, so this step picks the pair, and `core/llm` never fills a prompt
 * with a missing value.
 *
 * Input  { imageSystemFile, imageUserFile, textSystemFile, textUserFile, language }
 * Output { system, prompt, vars: { text, tag, language }, image }
 *
 * `system` and `prompt` are templates read from `prompts/`; `vars` fills their
 * `{{name}}` slots (`language` is the user's first language, in which the
 * model says that there is no table). The user's text only travels in
 * `vars.text`, so it is never read as a template. `image` is the screenshot
 * as plain JSON, or null for text.
 */

import { defineStep, TooleryError, type JsonObject } from "@toolery/protocol";

/** A marker name that does not occur in the text, so the text cannot close the marker early. */
export function markerFor(text: string): string {
  let tag = "table_text";
  for (let n = 2; text.includes(tag); n++) tag = `table_text_${n}`;
  return tag;
}

function stringInput(input: JsonObject, key: string): string {
  const value = input[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new TooleryError({ code: "step_failed", message: `build-prompt: "${key}" must be a non-empty string` });
  }
  return value;
}

export type BuildPromptOutput = {
  system: string;
  prompt: string;
  vars: { text: string; tag: string; language: string };
  image: { id: string; mime: string; width: number; height: number } | null;
};

export default defineStep<JsonObject, BuildPromptOutput>({
  name: "table-extract/build-prompt",
  async run(input, context) {
    const source = context.input;
    const language = stringInput(input, "language");
    if (source.kind === "image") {
      const [system, prompt] = await Promise.all([context.readText(stringInput(input, "imageSystemFile")), context.readText(stringInput(input, "imageUserFile"))]);
      const { id, mime, width, height } = source.image;
      return { system, prompt, vars: { text: "", tag: "", language }, image: { id, mime, width, height } };
    }
    if (source.text.trim() === "") {
      throw new TooleryError({ code: "unsupported_input", message: "There is no text to find a table in" });
    }
    const [system, prompt] = await Promise.all([context.readText(stringInput(input, "textSystemFile")), context.readText(stringInput(input, "textUserFile"))]);
    return { system, prompt, vars: { text: source.text, tag: markerFor(source.text), language }, image: null };
  },
});
