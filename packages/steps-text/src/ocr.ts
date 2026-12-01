/**
 * Merging OCR lines into paragraphs from their positions.
 *
 * Input boxes are normalised to 0..1 with the origin at the top left. The
 * rules only compare x with x and y with y, so the image's aspect ratio is not
 * needed: horizontal distances are measured in character widths, vertical
 * distances in line heights.
 *
 * Order of work: horizontal bands (large vertical gaps) → columns (no line
 * crosses the page centre) → visual rows (boxes that overlap vertically) →
 * one decision per pair of consecutive rows → columns joined → bands joined.
 */

import type { OcrLine, OcrResult } from "@toolery/protocol";
import {
  BAND_GAP_RATIO,
  CJK_LONG_LINE_BASE,
  CJK_LONG_LINE_NEXT_PUNCT,
  CJK_LONG_LINE_NO_PUNCT,
  COLUMN_SPLIT_X,
  GAP_BIG,
  GAP_VERY_BIG,
  HEIGHT_CHANGE_RATIO,
  HEIGHT_MIN_LETTERS,
  INDENT_CHARS,
  LATIN_LONG_LINE_FALLBACK,
  LATIN_LONG_LINE_SLACK,
  LETTER_SHIFT_RATIO,
  LINE_GAP_CAP_RATIO,
  OCR_VERSE_MAX_CJK_CHARS,
  OCR_VERSE_MAX_PUNCT,
  OCR_VERSE_MAX_WORDS,
  OCR_VERSE_MIN_ROWS,
  PARALLEL_CJK_LENGTH_TOLERANCE,
  SAME_ROW_MIN_OVERLAP,
} from "./constants.ts";
import {
  CJK_CLAUSE_END,
  codePoints,
  endsWithTerminal,
  isLetter,
  isNoSpaceScript,
  isPunctuation,
  lastChar,
  startsLowercaseLatin,
  visibleLength,
} from "./chars.ts";
import { endsWithWordHyphen, joinLines, leadingLetters, prefersHanLatinSpace, separatorBetween, type JoinContext, type WordLookup } from "./join.ts";
import { cleanInvisible, collapseSpaces, isListItem, stripCommentMarkers } from "./selection.ts";

/** One visual row: one or more OCR lines side by side. Coordinates are normalised. */
export interface Row {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How two consecutive rows are joined. */
export type RowJoin = "join" | "line" | "paragraph";

/** The decision for one pair of rows and the rule that made it, for debugging and tests. */
export interface RowDecision {
  join: RowJoin;
  rule: string;
}

function right(row: Row): number {
  return row.x + row.width;
}

function bottom(row: Row): number {
  return row.y + row.height;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function cleanLineText(text: string): string {
  return collapseSpaces(cleanInvisible(text).replace(/\n/g, " ")).trim();
}

/** Turns OCR lines into rows of one line each, dropping empty lines and invalid boxes. */
export function linesToRows(lines: readonly OcrLine[]): Row[] {
  return lines
    .map((line) => ({
      text: cleanLineText(line.text),
      x: line.box.x,
      y: line.box.y,
      width: line.box.width,
      height: line.box.height,
    }))
    .filter((row) => row.text !== "" && Number.isFinite(row.x + row.y + row.width + row.height) && row.height > 0);
}

/** Splits rows into horizontal bands wherever the vertical gap exceeds {@link BAND_GAP_RATIO} average heights. */
export function groupBands(rows: readonly Row[]): Row[][] {
  if (rows.length === 0) return [];
  const sorted = [...rows].sort((a, b) => a.y - b.y);
  const averageHeight = sorted.reduce((sum, row) => sum + row.height, 0) / sorted.length;
  const bands: Row[][] = [];
  let current: Row[] = [];
  let currentBottom = -Infinity;
  for (const row of sorted) {
    if (current.length > 0 && row.y - currentBottom > BAND_GAP_RATIO * averageHeight) {
      bands.push(current);
      current = [];
      currentBottom = -Infinity;
    }
    current.push(row);
    currentBottom = Math.max(currentBottom, bottom(row));
  }
  bands.push(current);
  return bands;
}

/** One column if any row crosses the page centre, otherwise a left and a right column (empty ones dropped). */
export function splitColumns(band: readonly Row[]): Row[][] {
  if (band.some((row) => row.x < COLUMN_SPLIT_X && right(row) > COLUMN_SPLIT_X)) return [[...band]];
  const left = band.filter((row) => row.x < COLUMN_SPLIT_X);
  const rightColumn = band.filter((row) => row.x >= COLUMN_SPLIT_X);
  return [left, rightColumn].filter((column) => column.length > 0);
}

function verticalOverlap(a: Row, b: Row): number {
  return Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y);
}

/**
 * Merges lines that sit on the same visual row (vertical overlap above
 * {@link SAME_ROW_MIN_OVERLAP} of the taller box) into one row, left to right.
 */
export function groupRows(column: readonly Row[]): Row[] {
  const sorted = [...column].sort((a, b) => a.y - b.y || a.x - b.x);
  const groups: Row[][] = [];
  for (const row of sorted) {
    const group = groups[groups.length - 1];
    const anchor = group?.[0];
    if (group && anchor && verticalOverlap(anchor, row) > SAME_ROW_MIN_OVERLAP * Math.max(anchor.height, row.height)) {
      group.push(row);
    } else {
      groups.push([row]);
    }
  }
  const context: JoinContext = { hanLatinSpace: true };
  return groups.map((group) => {
    const parts = [...group].sort((a, b) => a.x - b.x);
    const text = parts.reduce((acc, part) => (acc === "" ? part.text : acc + separatorBetween(acc, part.text, context) + part.text), "");
    const x = Math.min(...parts.map((p) => p.x));
    const y = Math.min(...parts.map((p) => p.y));
    return {
      text,
      x,
      y,
      width: Math.max(...parts.map(right)) - x,
      height: Math.max(...parts.map(bottom)) - y,
    };
  });
}

/** Measurements of one column that the row rules are relative to. */
export interface SectionMetrics {
  /** Median row height. */
  lineHeight: number;
  /** Gap above which a vertical gap is "big". */
  bigGap: number;
  /** Leftmost and rightmost x of the section. */
  left: number;
  right: number;
  /** Width of the widest row. */
  maxWidth: number;
  /** The section reads as verse. */
  verse: boolean;
  hanLatinSpace: boolean;
}

/** Average character width of a row; a trailing punctuation mark counts as half a character. */
export function charWidth(row: Row): number {
  const points = codePoints(row.text);
  let units = points.length;
  if (isPunctuation(lastChar(row.text))) units -= 0.5;
  return row.width / Math.max(1, units);
}

function heightsDiffer(a: Row, b: Row): boolean {
  return Math.abs(a.height - b.height) / Math.max(a.height, b.height) > HEIGHT_CHANGE_RATIO;
}

/** Character width for comparing two rows: their average, or the current row's alone when the font size changed. */
export function pairCharWidth(previous: Row, current: Row): number {
  return heightsDiffer(previous, current) ? charWidth(current) : (charWidth(previous) + charWidth(current)) / 2;
}

function letterCount(text: string): number {
  return codePoints(text).filter(isLetter).length;
}

function mostlyCjk(text: string): boolean {
  const points = codePoints(text);
  const cjk = points.filter(isNoSpaceScript).length;
  return cjk > 0 && cjk * 2 >= points.filter((ch) => ch.trim() !== "").length;
}

/**
 * Whether `previous` runs (almost) to the section's right edge, so that the
 * break after it was forced by layout. Latin: the free space is shorter than
 * the next row's first word plus {@link LATIN_LONG_LINE_SLACK}. CJK: the free
 * space is under {@link CJK_LONG_LINE_BASE} characters, with allowances for a
 * missing end punctuation and for a next row whose second character is punctuation.
 */
export function isLongRow(previous: Row, next: Row, metrics: Pick<SectionMetrics, "right">): boolean {
  const remaining = (metrics.right - right(previous)) / pairCharWidth(previous, next);
  if (mostlyCjk(previous.text)) {
    let threshold = CJK_LONG_LINE_BASE;
    if (!endsWithTerminal(previous.text)) threshold += CJK_LONG_LINE_NO_PUNCT;
    const nextPoints = codePoints(next.text);
    if (!isPunctuation(nextPoints[0] ?? "") && isPunctuation(nextPoints[1] ?? "")) threshold += CJK_LONG_LINE_NEXT_PUNCT;
    return remaining < threshold;
  }
  const word = leadingLetters(next.text) || (next.text.split(/\s+/)[0] ?? "");
  const threshold = word === "" ? LATIN_LONG_LINE_FALLBACK : codePoints(word).length + LATIN_LONG_LINE_SLACK;
  return remaining < threshold;
}

/** Two CJK rows of equal length, aligned, both ending in clause punctuation: lines of a poem. */
export function isParallelCjkPair(previous: Row, next: Row): boolean {
  if (!mostlyCjk(previous.text) || !mostlyCjk(next.text)) return false;
  if (!CJK_CLAUSE_END.has(lastChar(previous.text)) || !CJK_CLAUSE_END.has(lastChar(next.text))) return false;
  if (Math.abs(visibleLength(previous.text) - visibleLength(next.text)) > PARALLEL_CJK_LENGTH_TOLERANCE) return false;
  const tolerance = INDENT_CHARS * pairCharWidth(previous, next);
  return Math.abs(previous.x - next.x) <= tolerance && Math.abs(right(previous) - right(next)) <= tolerance;
}

/**
 * Whether a section reads as verse: enough rows, short rows (few words or few
 * CJK characters), little punctuation, and none of the signs of prose — a
 * sentence ending inside a row and followed by a capital, or a long row
 * without end punctuation followed by a lower-case or sentence-final row.
 */
export function isOcrVerse(rows: readonly Row[], metrics: Pick<SectionMetrics, "right">): boolean {
  if (rows.length < OCR_VERSE_MIN_ROWS) return false;
  let words = 0;
  let cjkChars = 0;
  let punctuation = 0;
  for (const row of rows) {
    if (/[.!?。！？]\s+["'“]?[A-Z]/.test(row.text)) return false;
    const points = codePoints(row.text);
    cjkChars += points.filter(isNoSpaceScript).length;
    words += row.text.split(/\s+/).filter((w) => /[A-Za-zÀ-ɏ]/.test(w)).length;
    punctuation += points.filter(isPunctuation).length;
  }
  for (let i = 1; i < rows.length; i++) {
    const previous = rows[i - 1] as Row;
    const next = rows[i] as Row;
    if (isLongRow(previous, next, metrics) && !isPunctuation(lastChar(previous.text))) {
      if (startsLowercaseLatin(next.text) || endsWithTerminal(next.text)) return false;
    }
  }
  const n = rows.length;
  if (punctuation / n > OCR_VERSE_MAX_PUNCT) return false;
  return cjkChars > words ? cjkChars / n <= OCR_VERSE_MAX_CJK_CHARS : words / n <= OCR_VERSE_MAX_WORDS;
}

/** Measures a section (its rows in reading order). */
export function measureSection(rows: readonly Row[]): SectionMetrics {
  const heights = rows.map((row) => row.height);
  const lineHeight = median(heights);
  const minHeight = Math.min(...heights);
  const gaps: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const gap = (rows[i] as Row).y - bottom(rows[i - 1] as Row);
    if (gap > 0) gaps.push(Math.min(gap, LINE_GAP_CAP_RATIO * lineHeight));
  }
  const averageGap = gaps.length > 0 ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length : 0;
  const bigGap = Math.max(Math.min(lineHeight, minHeight * 1.1), averageGap * 1.2) || lineHeight;
  const base = {
    lineHeight,
    bigGap,
    left: Math.min(...rows.map((row) => row.x)),
    right: Math.max(...rows.map(right)),
    maxWidth: Math.max(...rows.map((row) => row.width)),
    hanLatinSpace: prefersHanLatinSpace(rows.map((row) => row.text).join("\n")),
  };
  return { ...base, verse: isOcrVerse(rows, base) };
}

/**
 * Decides how `current` attaches to `previous`. Rules in priority order:
 *  1 hyphenated word at the end of a long row → join
 *  2 box height changes (font size) → paragraph
 *  3 previous row starts far to the right (a date or address in a letter) → paragraph
 *  4 big vertical gap → paragraph, unless a long row continues in lower case
 *  5 verse, or two parallel CJK rows → line break
 *  6 list item → line break; a list item's continuation → join when the item row is long
 *  7 first-line indent after a finished or short row → paragraph
 *  8 long row → join
 *  9 short row → paragraph after end punctuation or misalignment, else line break
 */
export function decideRow(previous: Row, current: Row, metrics: SectionMetrics, inList: boolean): RowDecision {
  const long = isLongRow(previous, current, metrics);
  const cw = pairCharWidth(previous, current);
  const lower = startsLowercaseLatin(current.text);

  if (long && endsWithWordHyphen(previous.text) && lower) return { join: "join", rule: "1-hyphen" };

  if (
    letterCount(previous.text) >= HEIGHT_MIN_LETTERS &&
    letterCount(current.text) >= HEIGHT_MIN_LETTERS &&
    heightsDiffer(previous, current)
  ) {
    return { join: "paragraph", rule: "2-font-size" };
  }

  if (metrics.maxWidth > 0 && (previous.x - current.x) / metrics.maxWidth > LETTER_SHIFT_RATIO) {
    return { join: "paragraph", rule: "3-letter-layout" };
  }

  const gapRatio = (current.y - bottom(previous)) / metrics.bigGap;
  if (gapRatio > GAP_VERY_BIG) {
    return long && lower ? { join: "join", rule: "4-gap-continuation" } : { join: "paragraph", rule: "4-very-big-gap" };
  }
  if (gapRatio > GAP_BIG) {
    if (long && lower && !isListItem(current.text)) return { join: "join", rule: "4-gap-continuation" };
    if (isListItem(previous.text) && isListItem(current.text)) return { join: "line", rule: "4-list-gap" };
    return { join: "paragraph", rule: "4-big-gap" };
  }

  if (metrics.verse || isParallelCjkPair(previous, current)) return { join: "line", rule: "5-verse" };

  if (isListItem(current.text)) return { join: "line", rule: "6-list-item" };
  if (inList) return long ? { join: "join", rule: "6-list-continuation" } : { join: "line", rule: "6-list-end" };

  const indent = (current.x - metrics.left) / cw;
  if (indent > INDENT_CHARS && (endsWithTerminal(previous.text) || !long)) {
    return { join: "paragraph", rule: "7-indent" };
  }

  if (long) return { join: "join", rule: "8-long-row" };

  if (endsWithTerminal(previous.text) || Math.abs(current.x - previous.x) / cw > INDENT_CHARS) {
    return { join: "paragraph", rule: "9-short-row-ends" };
  }
  return { join: "line", rule: "9-short-row" };
}

/** Merges the rows of one section into paragraphs; also returns each decision. */
export function mergeSection(rows: readonly Row[], isKnownWord?: WordLookup): { paragraphs: string[]; decisions: RowDecision[] } {
  if (rows.length === 0) return { paragraphs: [], decisions: [] };
  const metrics = measureSection(rows);
  const context: JoinContext = { hanLatinSpace: metrics.hanLatinSpace, isKnownWord };
  const paragraphs: string[] = [];
  const decisions: RowDecision[] = [];
  let current = (rows[0] as Row).text;
  let inList = isListItem(current);
  for (let i = 1; i < rows.length; i++) {
    const previous = rows[i - 1] as Row;
    const row = rows[i] as Row;
    const decision = decideRow(previous, row, metrics, inList);
    decisions.push(decision);
    if (decision.join === "join") {
      current = joinLines(current, row.text, context);
    } else {
      if (decision.join === "line") current += `\n${row.text}`;
      else {
        paragraphs.push(current);
        current = row.text;
      }
      inList = isListItem(row.text);
    }
  }
  paragraphs.push(current);
  return { paragraphs, decisions };
}

/** Whether the last row of the left column continues in the first row of the right one. */
function columnsContinue(leftRows: readonly Row[], rightRows: readonly Row[]): boolean {
  const last = leftRows[leftRows.length - 1];
  const first = rightRows[0];
  if (!last || !first) return false;
  const metrics = { right: Math.max(...leftRows.map(right)) };
  if (!isLongRow(last, first, metrics)) return false;
  if (endsWithWordHyphen(last.text)) return true;
  return !endsWithTerminal(last.text);
}

export interface OcrMergeOptions {
  /** Merge rows into paragraphs. When false every row stays on its own line. Default true. */
  removeLineBreaks?: boolean;
  /** Strip comment markers when every row carries the same kind. Default true. */
  stripCommentMarkers?: boolean;
  isKnownWord?: WordLookup;
}

/** Turns OCR lines into paragraphs in reading order. Falls back to the plain text when there are no usable lines. */
export function mergeOcrLines(ocr: OcrResult, options: OcrMergeOptions = {}): string[] {
  const rows = linesToRows(ocr.lines);
  if (rows.length === 0) {
    const text = cleanInvisible(ocr.text).trim();
    return text === "" ? [] : [text];
  }
  const paragraphs: string[] = [];
  for (const band of groupBands(rows)) {
    const sections = splitColumns(band).map((column) => {
      const grouped = groupRows(column);
      if (!(options.stripCommentMarkers ?? true)) return grouped;
      const stripped = stripCommentMarkers(grouped.map((row) => row.text));
      return grouped.map((row, i) => ({ ...row, text: (stripped[i] ?? row.text).trim() })).filter((row) => row.text !== "");
    });
    if (!(options.removeLineBreaks ?? true)) {
      for (const section of sections) paragraphs.push(section.map((row) => row.text).join("\n"));
      continue;
    }
    let previousRows: Row[] | null = null;
    for (const section of sections) {
      const merged = mergeSection(section, options.isKnownWord).paragraphs;
      if (previousRows && columnsContinue(previousRows, section) && merged.length > 0 && paragraphs.length > 0) {
        const context: JoinContext = { hanLatinSpace: prefersHanLatinSpace(merged.join("\n")), isKnownWord: options.isKnownWord };
        const tail = paragraphs.pop() as string;
        paragraphs.push(joinLines(tail, merged[0] as string, context), ...merged.slice(1));
      } else {
        paragraphs.push(...merged);
      }
      previousRows = section;
    }
  }
  return paragraphs.filter((p) => p.trim() !== "");
}
