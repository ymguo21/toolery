/**
 * Chooses what to ask the model, since the pipeline itself cannot branch:
 *
 *   word or phrase (known source language) → a dictionary entry
 *   same language and script as the target → a light edit ("polish")
 *   a screenshot                           → the image itself, translated by the model ("screenshot")
 *   anything else                          → a translation
 *
 * A screenshot's recognised text only decides the language and the mode: OCR
 * loses formulas, sub- and superscripts and layout, so the model reads the
 * image instead. Text the user edited is no longer tied to the image (the
 * runtime drops it on a rerun with text) and is translated as text.
 *
 * Output goes straight into `core/llm`: `system` and `prompt` are prompt
 * templates read from `prompts/`, `vars` fills their `{{name}}` slots,
 * `temperature` suits the mode, and `image` is the screenshot to send (null
 * for text). The user's text only travels in `vars.text`, so it is never
 * parsed as a template.
 */

import { defineStep, TooleryError, type JsonObject } from "@toolery/protocol";

export type PromptMode = "translate" | "dictionary" | "polish" | "screenshot";

/**
 * Default prompt files per mode, relative to the tool folder. The manifest
 * passes each path in `with` (`translateSystemFile`, `translateUserFile`,
 * `dictionarySystemFile`, …).
 */
export const PROMPT_FILES: { readonly [mode in PromptMode]: { system: string; user: string } } = {
  translate: { system: "prompts/translate.system.md", user: "prompts/translate.user.md" },
  dictionary: { system: "prompts/dictionary.system.md", user: "prompts/dictionary.user.md" },
  polish: { system: "prompts/polish.system.md", user: "prompts/polish.user.md" },
  screenshot: { system: "prompts/screenshot.system.md", user: "prompts/screenshot.user.md" },
};

/** Sampling temperature per mode. */
export const TEMPERATURES: { readonly [mode in PromptMode]: number } = { translate: 0.2, dictionary: 0.3, polish: 0.3, screenshot: 0.2 };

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
  "pt-BR": "Brazilian Portuguese",
  ru: "Russian",
  ar: "Arabic",
  vi: "Vietnamese",
  th: "Thai",
  id: "Indonesian",
  nl: "Dutch",
  pl: "Polish",
  tr: "Turkish",
  el: "Greek",
  he: "Hebrew",
  hi: "Hindi",
  uk: "Ukrainian",
};

/** What the prompt says when the source language is unknown. */
export const UNKNOWN_SOURCE = "the language it is written in";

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

/**
 * The English name of a language for the prompt, with the tag in brackets
 * so a model that misreads the name still has the code: "Japanese (ja)".
 * "und" or an empty tag gives {@link UNKNOWN_SOURCE}.
 */
export function languageName(tag: string): string {
  const trimmed = tag.trim();
  if (trimmed === "" || trimmed.toLowerCase() === "und") return UNKNOWN_SOURCE;
  const name = LANGUAGE_NAMES[trimmed] ?? LANGUAGE_NAMES[trimmed.split("-")[0] ?? ""] ?? intlName(trimmed);
  return name ? `${name} (${trimmed})` : trimmed;
}

function parts(tag: string): { language: string; script: string } {
  const [language = "", ...rest] = tag.trim().toLowerCase().split(/[-_]/);
  return { language, script: rest.find((part) => part.length === 4) ?? "" };
}

/**
 * Whether translating from `source` to `target` would leave the language and
 * script unchanged. "zh-Hans" → "zh-Hant" changes the script, so it is still
 * a translation (a conversion); "en" → "en-GB" is not.
 */
export function sameLanguageAndScript(source: string, target: string): boolean {
  const a = parts(source);
  const b = parts(target);
  if (a.language === "" || a.language === "und" || a.language !== b.language) return false;
  if (a.language === "zh") return (a.script || "hans") === (b.script || "hans");
  return a.script === "" || b.script === "" || a.script === b.script;
}

/**
 * Decides the prompt mode from the input kind and the language pair. With a
 * screenshot, a translation becomes "screenshot"; a word still gets a
 * dictionary entry and text already in the target language is still polished.
 */
export function chooseMode(kind: string, source: string, target: string, screenshot = false): PromptMode {
  const knownSource = source.trim() !== "" && source.trim().toLowerCase() !== "und";
  if ((kind === "word" || kind === "phrase") && knownSource) return "dictionary";
  if (sameLanguageAndScript(source, target)) return "polish";
  return screenshot ? "screenshot" : "translate";
}

/** A marker name that does not occur in the text, so the text cannot close the marker early. */
export function markerFor(text: string): string {
  let tag = "source_text";
  for (let n = 2; text.includes(tag); n++) tag = `source_text_${n}`;
  return tag;
}

function readString(input: JsonObject, key: string, fallback: string): string {
  const value = input[key];
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return fallback;
  throw new TooleryError({ code: "step_failed", message: `build-prompt: "${key}" must be a string` });
}

export type BuildPromptOutput = {
  mode: PromptMode;
  system: string;
  prompt: string;
  vars: { text: string; sourceLanguage: string; targetLanguage: string; tag: string };
  temperature: number;
  /** The screenshot as plain JSON ({ id, mime, width, height }), or null. */
  image: { id: string; mime: string; width: number; height: number } | null;
};

/**
 * Input: `text`, `sourceLanguage`, `targetLanguage`, `kind`, and a prompt
 * file path per mode and role (`<mode>SystemFile`, `<mode>UserFile`).
 * The screenshot comes from the pipeline input (`image` of text recognised
 * from a screenshot). Fails with "unsupported_input" when there is neither
 * text nor a screenshot.
 */
export default defineStep<JsonObject, BuildPromptOutput>({
  name: "translate/build-prompt",
  async run(input, context) {
    const text = readString(input, "text", "");
    const screenshot = context.input.kind === "text" && context.input.image ? context.input.image : null;
    if (text.trim() === "" && !screenshot) {
      throw new TooleryError({ code: "unsupported_input", message: "There is no text to translate" });
    }
    const source = readString(input, "sourceLanguage", "und");
    const target = readString(input, "targetLanguage", "");
    if (target.trim() === "") {
      throw new TooleryError({ code: "step_failed", message: "build-prompt: no target language" });
    }
    // Recognised text may be empty (a screenshot of a formula): the image is translated then.
    const mode = text.trim() === "" ? "screenshot" : chooseMode(readString(input, "kind", "sentence"), source, target, screenshot !== null);
    const files = {
      system: readString(input, `${mode}SystemFile`, PROMPT_FILES[mode].system),
      user: readString(input, `${mode}UserFile`, PROMPT_FILES[mode].user),
    };
    const [system, prompt] = await Promise.all([context.readText(files.system), context.readText(files.user)]);
    return {
      mode,
      system,
      prompt,
      vars: { text, sourceLanguage: languageName(source), targetLanguage: languageName(target), tag: markerFor(text) },
      temperature: TEMPERATURES[mode],
      image: mode === "screenshot" && screenshot ? { id: screenshot.id, mime: screenshot.mime, width: screenshot.width, height: screenshot.height } : null,
    };
  },
});
