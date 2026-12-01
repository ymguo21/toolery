/**
 * The three built-in steps and their input checking.
 */

import {
  defineStep,
  TooleryError,
  type Json,
  type JsonObject,
  type OcrLine,
  type OcrResult,
  type StepContext,
  type StepDefinition,
} from "@toolery/protocol";
import { detectLanguage, type DetectResult } from "./detect.ts";
import { splitIdentifier } from "./identifiers.ts";
import { mergeOcrLines } from "./ocr.ts";
import { normalizeOcrPunctuation } from "./punctuation.ts";
import { normalizeSelection } from "./selection.ts";
import { pickTargetLanguage, sameLanguage, type TargetChoice } from "./target.ts";

function fail(step: string, message: string): never {
  throw new TooleryError({ code: "step_failed", message: `${step}: ${message}`, step });
}

function readString(input: JsonObject, key: string, step: string, fallback?: string): string {
  const value = input[key];
  if (typeof value === "string") return value;
  if ((value === undefined || value === null) && fallback !== undefined) return fallback;
  return fail(step, `"${key}" must be a string`);
}

function readBoolean(input: JsonObject, key: string, step: string, fallback: boolean): boolean {
  const value = input[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  return fail(step, `"${key}" must be a boolean`);
}

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toOcrLine(value: Json): OcrLine | null {
  if (!isObject(value) || typeof value.text !== "string" || !isObject(value.box)) return null;
  const { x, y, width, height } = value.box;
  if (typeof x !== "number" || typeof y !== "number" || typeof width !== "number" || typeof height !== "number") return null;
  const confidence = typeof value.confidence === "number" ? value.confidence : 1;
  return { text: value.text, box: { x, y, width, height }, confidence };
}

/** Reads an `OcrResult` from JSON; lines with a broken shape are dropped. Returns null for anything that is not an OCR result. */
export function parseOcrResult(value: Json | undefined): OcrResult | null {
  if (!isObject(value) || !Array.isArray(value.lines)) return null;
  const lines = value.lines.map(toOcrLine).filter((line): line is OcrLine => line !== null);
  const text = typeof value.text === "string" ? value.text : lines.map((line) => line.text).join("\n");
  return { text, lines };
}

export type NormalizeTextOutput = { text: string; paragraphs: string[]; changed: boolean };

const NORMALIZE = "core/normalize-text";

/**
 * `core/normalize-text`.
 *
 * Input: `text` (string), `ocr` (OcrResult or null, optional),
 * `removeLineBreaks` (default true), `stripCommentMarkers` (default true),
 * and two optional extensions: `splitIdentifiers` (default false; split a
 * lone code identifier into words) and `fixOcrPunctuation` (default false;
 * applies only to OCR input).
 *
 * When `ocr` is not given at all and `text` equals the pipeline input's text,
 * the OCR lines of the pipeline input are used, so a manifest does not have
 * to reference `$input.ocr`, which is missing for selected text.
 *
 * Output: `text` (paragraphs joined by a blank line), `paragraphs`, and
 * `changed` (whether `text` differs from the trimmed input text).
 */
export const normalizeTextStep = defineStep<JsonObject, NormalizeTextOutput>({
  name: NORMALIZE,
  run(input, context) {
    const text = readString(input, "text", NORMALIZE, "");
    let ocr = input.ocr === undefined ? null : parseOcrResult(input.ocr);
    if (input.ocr !== undefined && input.ocr !== null && !ocr) fail(NORMALIZE, `"ocr" must be an OCR result or null`);
    if (input.ocr === undefined) ocr = ocrFromContext(text, context);
    const removeLineBreaks = readBoolean(input, "removeLineBreaks", NORMALIZE, true);
    const stripCommentMarkers = readBoolean(input, "stripCommentMarkers", NORMALIZE, true);
    const splitIdentifiers = readBoolean(input, "splitIdentifiers", NORMALIZE, false);
    const fixOcrPunctuation = readBoolean(input, "fixOcrPunctuation", NORMALIZE, false);

    let paragraphs = ocr
      ? mergeOcrLines(ocr, { removeLineBreaks, stripCommentMarkers })
      : normalizeSelection(text, { removeLineBreaks, stripCommentMarkers });
    if (ocr && fixOcrPunctuation) paragraphs = paragraphs.map((p) => normalizeOcrPunctuation(p));
    if (splitIdentifiers && paragraphs.length === 1) {
      const split = splitIdentifier(paragraphs[0] ?? "");
      if (split !== null) paragraphs = [split];
    }
    paragraphs = paragraphs.map((p) => p.trim()).filter((p) => p !== "");
    const out = paragraphs.join("\n\n");
    return { text: out, paragraphs, changed: out !== text.trim() };
  },
});

function ocrFromContext(text: string, context: StepContext | undefined): OcrResult | null {
  const pipelineInput = context?.input;
  if (!pipelineInput || pipelineInput.kind !== "text" || !pipelineInput.ocr) return null;
  return pipelineInput.text === text ? pipelineInput.ocr : null;
}

const DETECT = "core/detect-language";

/**
 * `core/detect-language`. Input: `text`. Output: `language` (BCP 47, "und"
 * when undecidable), `confidence` (0..1), `kind` ("word" | "phrase" |
 * "sentence") and `script` (ISO 15924).
 */
export const detectLanguageStep = defineStep<JsonObject, DetectResult>({
  name: DETECT,
  run(input) {
    return detectLanguage(readString(input, "text", DETECT, ""));
  },
});

const PICK = "core/pick-target-language";

/**
 * `core/pick-target-language`. Input: `source` (BCP 47 or "und"), `target`
 * ("auto" or a BCP 47 tag), and optionally the user's two languages
 * `primary` and `secondary` ("auto" or a BCP 47 tag). Output: `target` and
 * `reason` ("explicit" | "primary" | "secondary"). Each language that is
 * missing or "auto" is the corresponding one of `StepContext.settings.languages`
 * (the host fills them from the system). A second language that is empty or
 * the same as the first falls back to English, or to simplified Chinese when
 * the first language is English.
 */
export const pickTargetLanguageStep = defineStep<JsonObject, TargetChoice>({
  name: PICK,
  run(input, context) {
    const source = readString(input, "source", PICK, "und");
    const target = readString(input, "target", PICK, "auto");
    const primary = readString(input, "primary", PICK, "auto");
    const secondary = readString(input, "secondary", PICK, "auto");
    const system = context.settings.languages;
    const first = primary === "auto" ? system.primary : primary;
    const second = secondary === "auto" ? system.secondary : secondary;
    // Empty: English, or simplified Chinese for an English first language.
    const languages = { primary: first, secondary: sameLanguage(second, first) ? "" : second };
    return pickTargetLanguage(source, target, languages);
  },
});

/** Step name to definition, for the runtime's table of built-in steps. */
export const steps: { readonly [name: string]: StepDefinition } = {
  [NORMALIZE]: normalizeTextStep,
  [DETECT]: detectLanguageStep,
  [PICK]: pickTargetLanguageStep,
};
