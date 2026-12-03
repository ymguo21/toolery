/**
 * Turns the input into the variables of `prompts/system.md` and
 * `prompts/user.md` and the image to send, for the `core/llm` step that
 * follows:
 *
 *   text      the text to explain, without leading blank lines and trailing whitespace
 *   tag       the name of the marker around the text, one the text does not contain
 *   origin    a sentence saying where the text came from ("The text was selected in Xcode.")
 *   level     "plain" or "expert"
 *   language  the language to write in, "auto" resolved to the user's first language
 *
 * On a screenshot the image goes along when `sendImage` is on, so the model
 * sees charts, layout and what recognition misread. A screenshot in which no
 * text was recognised can be explained only from the image.
 */

import { defineStep, TooleryError, type ImageRef, type JsonObject, type PipelineInput } from "@toolery/protocol";

export type Level = "plain" | "expert";

const LEVELS: readonly string[] = ["plain", "expert"];

/** English names the model reads; anything else falls back to Intl or the tag itself. */
const LANGUAGE_NAMES: { readonly [tag: string]: string } = {
  "zh-Hans": "Simplified Chinese",
  "zh-Hant": "Traditional Chinese",
  zh: "Chinese",
  en: "English",
  ja: "Japanese",
  ko: "Korean",
  fr: "French",
  de: "German",
  es: "Spanish",
  it: "Italian",
  pt: "Portuguese",
  ru: "Russian",
};

interface DisplayNamesLike {
  of(code: string): string | undefined;
}

function intlName(tag: string): string | undefined {
  // Intl.DisplayNames may be missing in the step engine; never rely on it.
  const intl = (globalThis as { Intl?: { DisplayNames?: new (locales: string[], options: { type: string }) => DisplayNamesLike } }).Intl;
  try {
    const name = intl?.DisplayNames ? new intl.DisplayNames(["en"], { type: "language" }).of(tag) : undefined;
    return name && name !== tag ? name : undefined;
  } catch {
    return undefined;
  }
}

/** The English name of a language with its tag, "Simplified Chinese (zh-Hans)", or the tag alone when it has no known name. */
export function languageName(tag: string): string {
  const trimmed = tag.trim();
  const name = LANGUAGE_NAMES[trimmed] ?? LANGUAGE_NAMES[trimmed.split("-")[0] ?? ""] ?? intlName(trimmed);
  return name ? `${name} (${trimmed})` : trimmed;
}

/** A marker name that does not occur in the text, so the text cannot close the marker early. */
export function markerFor(text: string): string {
  let tag = "text_to_explain";
  for (let n = 2; text.includes(tag); n++) tag = `text_to_explain_${n}`;
  return tag;
}

/** The sentence of the user message that says where the text came from, and what the attached image is. */
export function describeOrigin(input: PipelineInput, hasText: boolean, imageSent: boolean): string {
  if (input.source === "selection") return input.app?.name ? `The text was selected in ${input.app.name}.` : "The text was selected in another app.";
  if (input.source === "typed") return "The text was typed into the panel.";
  const [picture, aPicture] = input.source === "file" ? ["image file", "an image file"] : ["screenshot", "a screenshot"];
  if (!imageSent) return `The text was recognised from ${aPicture} and may contain recognition errors; the ${picture} itself is not available.`;
  if (!hasText) return `No text was recognised in the ${picture} above: the image is all there is.`;
  return `The text was recognised from the ${picture} above and may contain recognition errors; the image shows what it really says, and any chart, diagram or layout around it.`;
}

function readString(input: JsonObject, key: string, fallback: string): string {
  const value = input[key];
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return fallback;
  throw new TooleryError({ code: "step_failed", message: `build-prompt: "${key}" must be a string` });
}

export type BuildPromptOutput = {
  vars: { text: string; tag: string; origin: string; level: Level; language: string };
  /** The screenshot as plain JSON ({ id, mime, width, height }), or null. */
  image: { id: string; mime: string; width: number; height: number } | null;
};

/**
 * Input: `text`, `level` ("plain" or "expert"), `language` ("auto" or a
 * language tag), `sendImage` (boolean). Where the text came from and the
 * screenshot are read from the pipeline input. Fails with
 * "unsupported_input" when there is neither text nor an image to send.
 */
export default defineStep<JsonObject, BuildPromptOutput>({
  name: "explain/build-prompt",
  async run(input, context) {
    const text = readString(input, "text", "").replace(/^\s*\n/, "").trimEnd();
    const level = readString(input, "level", "plain");
    if (!LEVELS.includes(level)) throw new TooleryError({ code: "step_failed", message: `build-prompt: unknown level "${level}"` });
    const language = readString(input, "language", "auto");
    const sendImage = input.sendImage ?? true;
    if (typeof sendImage !== "boolean") throw new TooleryError({ code: "step_failed", message: 'build-prompt: "sendImage" must be a boolean' });

    const screenshot: ImageRef | undefined = context.input.kind === "text" ? context.input.image : undefined;
    const image = sendImage && screenshot ? { id: screenshot.id, mime: screenshot.mime, width: screenshot.width, height: screenshot.height } : null;
    const hasText = text.trim() !== "";
    if (!hasText && !image) {
      throw new TooleryError({ code: "unsupported_input", message: screenshot ? "No text was recognised and sendImage is off" : "There is no text to explain" });
    }
    return {
      vars: {
        text,
        tag: markerFor(text),
        origin: describeOrigin(context.input, hasText, image !== null),
        level: level as Level,
        language: languageName(language === "auto" ? context.settings.languages.primary : language),
      },
      image,
    };
  },
});
