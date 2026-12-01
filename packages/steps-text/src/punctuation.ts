/**
 * Conservative clean-up of OCR punctuation. Off by default in the step.
 *
 * It only fixes what is clearly a recognition error: punctuation of the wrong
 * width right next to the wrong script, full-width letters and digits, spaces
 * before Western punctuation, and spaces between two Han characters. Dashes,
 * ellipses, quotes and letters are never changed, and URLs, e-mail addresses,
 * version numbers, decimals and `code` are protected.
 */

import { codePoints, isHan, isKana, isLatinLetter, isLetter, isDigit, isNoSpaceScript } from "./chars.ts";

const PROTECTED: readonly RegExp[] = [
  /`[^`\n]+`/g,
  /\b(?:https?|ftp):\/\/[^\s<>"'，。；：！？、）】」]+?(?=[.,;:!?)]*(?:\s|$|[，。；：！？、）】」一-鿿]))/g,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  /\d+(?:\.\d+)+/g,
  /\.{3,}/g,
];

const OPEN = "\ue000";
const CLOSE = "\ue001";

/** Replaces protected spans with placeholders; returns the text and the spans in order. */
export function protectSpans(text: string): { text: string; spans: string[] } {
  const spans: string[] = [];
  let out = text;
  for (const pattern of PROTECTED) {
    out = out.replace(pattern, (match) => {
      spans.push(match);
      return `${OPEN}${spans.length - 1}${CLOSE}`;
    });
  }
  return { text: out, spans };
}

/** Undoes {@link protectSpans}. Spans protected inside other spans are restored too. */
export function restoreSpans(text: string, spans: readonly string[]): string {
  let out = text;
  const pattern = new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g");
  for (let round = 0; round < 3 && out.includes(OPEN); round++) {
    out = out.replace(pattern, (_, index: string) => spans[Number(index)] ?? "");
  }
  return out;
}

/** Full-width ASCII letters and digits (Ａ, １) become half-width. Full-width punctuation is left alone. */
export function halfWidthAlphanumerics(text: string): string {
  return text.replace(/[０-９Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

/** Whether Han/kana characters outnumber words in other scripts. */
export function isCjkDominant(text: string): boolean {
  let cjk = 0;
  let words = 0;
  let inWord = false;
  for (const ch of codePoints(text)) {
    if (isNoSpaceScript(ch)) {
      cjk++;
      inWord = false;
    } else if (isLetter(ch)) {
      if (!inWord) words++;
      inWord = true;
    } else {
      inWord = false;
    }
  }
  return cjk > 0 && cjk >= words;
}

const TO_FULL: { [ch: string]: string } = { ",": "，", ";": "；", ":": "：", "?": "？", "!": "！" };
const TO_HALF: { [ch: string]: string } = { "，": ",", "。": ".", "；": ";", "：": ":", "？": "?", "！": "!" };

function isCjkChar(ch: string): boolean {
  return isHan(ch) || isKana(ch);
}

/**
 * CJK text: half-width `, ; : ? !` touching a Han/kana character become
 * full-width; "." becomes "。" after a Han/kana character at the end of a
 * clause; parentheses around CJK content become full-width; single spaces
 * between two Han characters are removed. Punctuation between Latin words
 * ("PNG, JPEG") is not touched.
 */
export function toCjkPunctuation(text: string): string {
  const points = codePoints(text);
  const out: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const ch = points[i] as string;
    const before = points[i - 1] ?? "";
    const after = points[i + 1] ?? "";
    const full = TO_FULL[ch];
    if (full && (isCjkChar(before) || isCjkChar(after))) {
      out.push(full);
      if (after === " ") i++;
      continue;
    }
    if (ch === "." && isCjkChar(before) && (after === "" || after === " " || after === "\n" || isCjkChar(after))) {
      out.push("。");
      if (after === " ") i++;
      continue;
    }
    if (ch === " " && isHan(before) && isHan(after)) continue;
    out.push(ch);
  }
  return out.join("").replace(/\(([^()\n]*[぀-ヿ一-鿿][^()\n]*)\)/g, "（$1）");
}

/**
 * Non-CJK text: full-width `，。；：？！` after a letter or digit become
 * half-width with a following space when one is missing; spaces before
 * `, . ; : ! ?` are removed when the mark ends a clause.
 */
export function toWesternPunctuation(text: string): string {
  const points = codePoints(text);
  const out: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const ch = points[i] as string;
    const before = points[i - 1] ?? "";
    const after = points[i + 1] ?? "";
    const half = TO_HALF[ch];
    if (half && (isLatinLetter(before) || isDigit(before) || (isLetter(before) && !isCjkChar(before)) || before === CLOSE)) {
      out.push(half);
      if (after !== "" && after !== " " && after !== "\n" && !TO_HALF[after]) out.push(" ");
      continue;
    }
    out.push(ch);
  }
  return out.join("").replace(/(\S) +([,.;:!?])(?=\s|$)/g, "$1$2");
}

/**
 * Cleans OCR punctuation for the given language ("zh-Hans", "ja", "en", …),
 * or for the dominant script when no language is given. Works paragraph by
 * paragraph so a Chinese paragraph next to an English one is handled right.
 */
export function normalizeOcrPunctuation(text: string, language?: string): string {
  const { text: guarded, spans } = protectSpans(text);
  const fixed = guarded
    .split(/(\n{2,})/)
    .map((part) => {
      if (/^\n+$/.test(part)) return part;
      const half = halfWidthAlphanumerics(part);
      const cjk = language ? /^(?:zh|ja)\b/i.test(language) && isCjkDominant(half) : isCjkDominant(half);
      return cjk ? toCjkPunctuation(half) : toWesternPunctuation(half);
    })
    .join("");
  return restoreSpans(fixed, spans);
}
