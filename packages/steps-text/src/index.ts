/**
 * @toolery/steps-text — core text steps.
 *
 * `steps` is the table the host merges into the core steps. The rule
 * functions are exported too, for tests and for reuse by other packages.
 */

export { steps, normalizeTextStep, detectLanguageStep, pickTargetLanguageStep, parseOcrResult } from "./steps.ts";
export type { NormalizeTextOutput } from "./steps.ts";

export * as thresholds from "./constants.ts";

export {
  cleanInvisible,
  collapseSpaces,
  isCodeLine,
  looksLikeCode,
  stripCommentMarkers,
  stripLineNumbers,
  removeCommonIndent,
  splitParagraphs,
  isListItem,
  isTableLine,
  isVerseBlock,
  decideBreak,
  unwrapParagraph,
  normalizeSelection,
} from "./selection.ts";
export type { BreakDecision, SelectionOptions } from "./selection.ts";

export {
  COMPOUND_FIRST_WORDS,
  endsWithWordHyphen,
  keepsHyphen,
  prefersHanLatinSpace,
  separatorBetween,
  joinLines,
} from "./join.ts";
export type { JoinContext, WordLookup } from "./join.ts";

export { splitIdentifier, identifierPieces } from "./identifiers.ts";

export {
  linesToRows,
  groupBands,
  splitColumns,
  groupRows,
  measureSection,
  charWidth,
  pairCharWidth,
  isLongRow,
  isParallelCjkPair,
  isOcrVerse,
  decideRow,
  mergeSection,
  mergeOcrLines,
} from "./ocr.ts";
export type { Row, RowJoin, RowDecision, SectionMetrics, OcrMergeOptions } from "./ocr.ts";

export {
  protectSpans,
  restoreSpans,
  halfWidthAlphanumerics,
  isCjkDominant,
  toCjkPunctuation,
  toWesternPunctuation,
  normalizeOcrPunctuation,
} from "./punctuation.ts";

export { countScripts, latinLanguage, classifyKind, detectLanguage, LATIN_LANGUAGES } from "./detect.ts";
export type { ScriptCounts, LatinLanguage, TextKind, DetectResult } from "./detect.ts";

export { parseTag, canonicalTag, primaryLanguage, sameLanguage, pickTargetLanguage } from "./target.ts";
export type { TagParts, TargetReason, TargetChoice } from "./target.ts";
