/**
 * Rules for text the user selected (copied from PDFs, papers, code comments,
 * mail). Each rule is a small function; {@link normalizeSelection} runs them in
 * a fixed order.
 */

import {
  CODE_LINE_SHARE,
  FULL_LINE_RATIO,
  PARALLEL_CJK_LENGTH_TOLERANCE,
  PARALLEL_CJK_MAX_WIDTH,
  SHORT_BLOCK_MAX_WIDTH,
  VERSE_CJK_MAX_WIDTH,
  VERSE_LATIN_MAX_AVERAGE,
  VERSE_LATIN_MAX_WIDTH,
  VERSE_MIN_LINES,
} from "./constants.ts";
import {
  CJK_CLAUSE_END,
  codePoints,
  endsWithTerminal,
  isLatinLetter,
  isNoSpaceScript,
  lastChar,
  startsLowercaseLatin,
  visibleLength,
} from "./chars.ts";
import { endsWithWordHyphen, joinLines, prefersHanLatinSpace, type WordLookup } from "./join.ts";

// ───────────────────────────── cleanup ─────────────────────────────

/**
 * Unifies line endings (CRLF, CR, U+2028, U+2029 → "\n"), turns no-break
 * spaces into spaces, deletes zero-width characters, and removes soft hyphens
 * (joining the two halves when the soft hyphen ends a line).
 */
export function cleanInvisible(text: string): string {
  return text
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .replace(/\u00ad[ \t]*\n[ \t]*/g, "")
    .replace(/\u00ad/g, "")
    .replace(/[\u00a0\u202f\u2007]/g, " ")
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "");
}

/** Collapses runs of spaces inside a line, keeping its leading indentation. Lines with tabs (tables) are left alone. */
export function collapseSpaces(line: string): string {
  if (line.includes("\t")) return line.trimEnd();
  const indent = /^ */.exec(line)?.[0] ?? "";
  return indent + line.slice(indent.length).replace(/ {2,}/g, " ").trimEnd();
}

// ───────────────────────────── code ─────────────────────────────

const CODE_ENDING = /[{};]\s*$/;
const CODE_START =
  /^\s*(?:def|class|function|return|import|export|const|let|var|func|fn|package|public|private|protected|#include|#define|if\s*\(|for\s*\(|while\s*\(|switch\s*\(|}\s*else)\b/;
const CODE_INSIDE = /\s=\s|=>|\(\);|\)\s*\{|^\s*[}\])]/;

/** Whether a single line looks like source code rather than prose. */
export function isCodeLine(line: string): boolean {
  if (line.trim() === "") return false;
  return CODE_ENDING.test(line) || CODE_START.test(line) || CODE_INSIDE.test(line);
}

/** Whether most non-empty lines look like code. Code is never unwrapped or re-spaced. */
export function looksLikeCode(lines: readonly string[]): boolean {
  const nonEmpty = lines.filter((line) => line.trim() !== "");
  if (nonEmpty.length === 0) return false;
  const code = nonEmpty.filter(isCodeLine).length;
  return code / nonEmpty.length >= CODE_LINE_SHARE;
}

// ───────────────────────────── comment markers ─────────────────────────────

/** Comment and quote prefixes. `#` and `*` need a following space so "#hashtag" and "*emphasis*" survive. */
const MARKER_FAMILIES: readonly RegExp[] = [
  /^\s*\/\/+ ?/,
  /^\s*#+(?: |$)/,
  /^\s*\*+(?: |$)/,
  /^\s*--+ /,
  /^\s*;+ /,
  /^\s*>+ ?/,
];

/**
 * Removes comment or quote markers when every non-empty line carries the same
 * kind: `//`, `#`, `*`, `--`, `;`, `>`, or a `/* … *\/` block. Returns the
 * lines unchanged otherwise. A single line is only stripped for `//` and block
 * comments, since "# Title" may be a Markdown heading. The result always has
 * as many lines as the input.
 */
export function stripCommentMarkers(lines: readonly string[]): string[] {
  const nonEmpty = lines.filter((line) => line.trim() !== "");
  if (nonEmpty.length === 0) return [...lines];
  const first = nonEmpty[0]?.trim() ?? "";
  const last = nonEmpty[nonEmpty.length - 1]?.trim() ?? "";
  if (first.startsWith("/*") && last.endsWith("*/")) {
    return stripBlockComment(lines);
  }
  for (const [index, family] of MARKER_FAMILIES.entries()) {
    if (nonEmpty.length === 1 && index !== 0) continue;
    if (nonEmpty.every((line) => family.test(line))) {
      return lines.map((line) => line.replace(family, ""));
    }
  }
  return [...lines];
}

/** Keeps the number of lines, so OCR rows stay aligned with their boxes; emptied lines become "". */
function stripBlockComment(lines: readonly string[]): string[] {
  return lines
    .map((line) => line.replace(/^\s*\/\*+!?\s?/, "").replace(/\s*\*+\/\s*$/, ""))
    .map((line) => line.replace(/^\s*\*+(?: |$)/, ""))
    .map((line) => (line.trim() === "" ? "" : line));
}

const LINE_NUMBER = /^\s*(\d+)(?:\s{2,}|\t|\s*[|:]\s*)(.*)$/;

/**
 * Removes editor or PDF line numbers: every non-empty line (at least two)
 * starts with an integer one greater than the previous line's, followed by
 * two spaces, a tab, "|" or ":".
 */
export function stripLineNumbers(lines: readonly string[]): string[] {
  const nonEmpty = lines.filter((line) => line.trim() !== "");
  if (nonEmpty.length < 2) return [...lines];
  let expected: number | null = null;
  for (const line of nonEmpty) {
    const match = LINE_NUMBER.exec(line);
    if (!match) return [...lines];
    const value = Number(match[1]);
    if (expected !== null && value !== expected) return [...lines];
    expected = value + 1;
  }
  return lines.map((line) => (line.trim() === "" ? line : (LINE_NUMBER.exec(line)?.[2] ?? line)));
}

/** Removes the indentation shared by all non-empty lines (docstrings, quoted blocks). */
export function removeCommonIndent(lines: readonly string[]): string[] {
  const nonEmpty = lines.filter((line) => line.trim() !== "");
  if (nonEmpty.length === 0) return [...lines];
  const indent = Math.min(...nonEmpty.map((line) => /^[ \t]*/.exec(line)?.[0].length ?? 0));
  if (indent === 0) return [...lines];
  return lines.map((line) => (line.trim() === "" ? "" : line.slice(indent)));
}

// ───────────────────────────── structure ─────────────────────────────

/** Splits lines into paragraphs at one or more blank lines. */
export function splitParagraphs(lines: readonly string[]): string[][] {
  const paragraphs: string[][] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (line.trim() === "") {
      if (current.length > 0) paragraphs.push(current);
      current = [];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) paragraphs.push(current);
  return paragraphs;
}

const LIST_MARKER =
  /^\s*(?:[-*+•·▪◦○●‣–]\s+|\d{1,3}[.)](?=\s|$)|\d{1,3}[)）]|[(（]\d{1,3}[)）]|[(（][a-zA-Z一二三四五六七八九十][)）]|[a-zA-Z][.)](?=\s)|[ivxIVX]{1,5}\.(?=\s)|[①-⑳]|[一二三四五六七八九十]{1,3}、|\[\d{1,3}\]\s)/;

/** Whether the line starts with a list marker: bullets, "1.", "1)", "(1)", "（1）", "a.", "iv.", "①", "一、", "[1]". */
export function isListItem(line: string): boolean {
  return LIST_MARKER.test(line);
}

/** Lines with a tab or at least two "|" come from tables and keep their breaks. */
export function isTableLine(line: string): boolean {
  return line.includes("\t") || (line.match(/\|/g)?.length ?? 0) >= 2;
}

function dominantlyCjk(lines: readonly string[]): boolean {
  let cjk = 0;
  let latin = 0;
  for (const ch of codePoints(lines.join(""))) {
    if (isNoSpaceScript(ch)) cjk++;
    else if (isLatinLetter(ch)) latin++;
  }
  return cjk > 0 && cjk * 2 >= latin;
}

/**
 * Whether a paragraph is verse, an address, or a closing ("Best regards,")
 * whose breaks are intentional:
 *   (a) two or more CJK lines of (almost) equal length, each ending in clause punctuation;
 *   (b) Latin text of at least three short lines;
 *   (c) CJK text of at least three very short lines.
 */
export function isVerseBlock(lines: readonly string[]): boolean {
  const widths = lines.map(visibleLength);
  const max = Math.max(...widths);
  const min = Math.min(...widths);
  const cjk = dominantlyCjk(lines);
  if (
    cjk &&
    lines.length >= 2 &&
    max <= PARALLEL_CJK_MAX_WIDTH &&
    max - min <= PARALLEL_CJK_LENGTH_TOLERANCE &&
    lines.every((line) => CJK_CLAUSE_END.has(lastChar(line.trimEnd())))
  ) {
    return true;
  }
  if (lines.length < VERSE_MIN_LINES) return false;
  if (cjk) return max <= VERSE_CJK_MAX_WIDTH;
  const average = widths.reduce((sum, w) => sum + w, 0) / widths.length;
  return max <= VERSE_LATIN_MAX_WIDTH && average <= VERSE_LATIN_MAX_AVERAGE;
}

export type BreakDecision = "keep" | "join";

/** A line that only opens or closes display math: `$$`, `\[`, `\]`, or one starting with `\begin{…}` / `\end{…}`. */
const MATH_BLOCK_LINE = /^\s*(?:\$\$|\\\[|\\\]|\\(?:begin|end)\{[A-Za-z*]+\})/;

/** Whether the line opens, closes or starts display math, so the breaks around it are kept. */
export function isMathBlockLine(line: string): boolean {
  return MATH_BLOCK_LINE.test(line) && !/^\s*\$\$.*\S.*\$\$\s*\S/.test(line);
}

/**
 * Decides one line break inside a paragraph, in priority order:
 * next line is a list item → keep; table line → keep; a display math
 * delimiter or environment line on either side → keep; word hyphen at the end
 * and a lower-case continuation → join; a lower-case continuation of an
 * unfinished line → join; any break in a very narrow Latin paragraph
 * (a closing such as "Kind regards,\nAlex") → keep; a line much shorter than the paragraph's longest →
 * keep; otherwise join. A full line ending with a period still joins, because
 * the wrap may simply fall after the period.
 */
export function decideBreak(previous: string, next: string, longestWidth: number): BreakDecision {
  if (isListItem(next)) return "keep";
  if (isTableLine(previous) || isTableLine(next)) return "keep";
  if (isMathBlockLine(previous) || isMathBlockLine(next)) return "keep";
  if (endsWithWordHyphen(previous) && startsLowercaseLatin(next)) return "join";
  if (!endsWithTerminal(previous) && startsLowercaseLatin(next)) return "join";
  if (longestWidth <= SHORT_BLOCK_MAX_WIDTH && !dominantlyCjk([previous])) return "keep";
  if (visibleLength(previous) < FULL_LINE_RATIO * longestWidth) return "keep";
  return "join";
}

/** Unwraps one paragraph, keeping intentional breaks. */
export function unwrapParagraph(lines: readonly string[], isKnownWord?: WordLookup): string {
  const cleaned = lines.map(collapseSpaces);
  if (cleaned.length <= 1 || isVerseBlock(cleaned)) return cleaned.join("\n");
  const longest = Math.max(...cleaned.map(visibleLength));
  const context = { hanLatinSpace: prefersHanLatinSpace(cleaned.join("\n")), isKnownWord };
  let out = cleaned[0] ?? "";
  for (let i = 1; i < cleaned.length; i++) {
    const previous = cleaned[i - 1] ?? "";
    const next = cleaned[i] ?? "";
    out = decideBreak(previous, next, longest) === "keep" ? `${out}\n${next}` : joinLines(out, next, context);
  }
  return out;
}

// ───────────────────────────── entry point ─────────────────────────────

export interface SelectionOptions {
  /** Join hard-wrapped lines inside paragraphs. Default true. */
  removeLineBreaks?: boolean;
  /** Remove comment, quote and line-number prefixes. Default true. */
  stripCommentMarkers?: boolean;
  isKnownWord?: WordLookup;
}

/**
 * Normalises selected text into paragraphs. Blank lines always separate
 * paragraphs; code is kept verbatim apart from line endings and invisible
 * characters.
 */
export function normalizeSelection(text: string, options: SelectionOptions = {}): string[] {
  const removeLineBreaks = options.removeLineBreaks ?? true;
  let lines = cleanInvisible(text)
    .split("\n")
    .map((line) => line.trimEnd());
  if (looksLikeCode(lines)) return codeParagraphs(lines);
  if (options.stripCommentMarkers ?? true) {
    lines = stripLineNumbers(stripCommentMarkers(lines));
    if (looksLikeCode(lines)) return codeParagraphs(removeCommonIndent(lines));
  }
  lines = removeCommonIndent(lines);
  return splitParagraphs(lines).map((paragraph) =>
    removeLineBreaks ? unwrapParagraph(paragraph, options.isKnownWord) : paragraph.map(collapseSpaces).join("\n"),
  );
}

function codeParagraphs(lines: readonly string[]): string[] {
  const text = lines.join("\n").replace(/^\n+|\n+$/g, "");
  return text === "" ? [] : text.split(/\n[ \t]*\n(?:[ \t]*\n)*/);
}
