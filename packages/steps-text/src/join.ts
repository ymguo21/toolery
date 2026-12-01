/**
 * How two pieces of text are glued together once a rule has decided that the
 * line break between them was only layout. Shared by selected text and OCR.
 */

import {
  codePoints,
  firstChar,
  isCjkPunctuation,
  isDigit,
  isHan,
  isKana,
  isLatinLetter,
  isLetter,
  isNoSpaceScript,
  isUppercase,
  lastChar,
} from "./chars.ts";

/**
 * Answers whether a word exists. `undefined` means "don't know", and the
 * built-in fallback list decides. A future host spell checker plugs in here.
 */
export type WordLookup = (word: string) => boolean | undefined;

export interface JoinContext {
  /** Whether a space goes between a Han/kana character and a Latin letter or digit. See {@link prefersHanLatinSpace}. */
  hanLatinSpace: boolean;
  isKnownWord?: WordLookup;
}

/**
 * Words that often start a hyphenated compound ("well-known", "self-hosted").
 * When a line ends with one of them plus a hyphen and no dictionary is
 * available, the hyphen is kept. Any other fragment is treated as a word
 * split by the typesetter, which is the common case in PDFs.
 */
export const COMPOUND_FIRST_WORDS: ReadonlySet<string> = new Set([
  // Short prefixes such as "re", "in", "pre" are left out on purpose: typesetters
  // split "re-search" and "in-formation" at exactly those places.
  "well", "self", "non", "all", "half", "cross", "high", "low", "long", "short", "full", "open",
  "multi", "semi", "anti", "built", "hard", "soft", "real", "user", "time", "so", "ill", "old",
  "new", "first", "second", "third", "one", "two", "three", "four", "five", "ten", "most", "least",
  "best", "worst", "far", "near", "top", "front", "side", "left", "right", "free", "world", "state",
  "data", "hand", "life", "large", "small",
]);

/** The line ends with a letter followed by a hyphen, as in "recon-". */
export function endsWithWordHyphen(text: string): boolean {
  const points = codePoints(text.trimEnd());
  const last = points[points.length - 1];
  const beforeLast = points[points.length - 2] ?? "";
  return (last === "-" || last === "\u2010") && isLetter(beforeLast);
}

/** The last white-space separated token of the text. */
export function lastToken(text: string): string {
  const parts = text.trimEnd().split(/\s+/);
  return parts[parts.length - 1] ?? "";
}

/** The leading run of letters of the text. */
export function leadingLetters(text: string): string {
  let word = "";
  for (const ch of codePoints(text.trimStart())) {
    if (!isLetter(ch)) break;
    word += ch;
  }
  return word;
}

function looksLikeUrl(token: string): boolean {
  return token.includes("://") || (token.includes("/") && token.includes(".")) || /^www\./i.test(token);
}

/**
 * Whether the hyphen at the end of `left` should be kept when it is joined to
 * `right`. Decides between "recon-|struction" (drop) and "well-|known" (keep).
 */
export function keepsHyphen(left: string, right: string, isKnownWord?: WordLookup): boolean {
  const token = lastToken(left).replace(/[-\u2010]$/, "");
  if (looksLikeUrl(token)) return true;
  const next = firstChar(right.trimStart());
  if (isUppercase(next) || isDigit(next)) return true;
  // A token that already holds a hyphen is a compound: "state-of-the-|art".
  if (/[-\u2010]/.test(token)) return true;
  const fragment = token.replace(/^[^\p{L}]+/u, "");
  const joined = fragment + leadingLetters(right);
  const known = isKnownWord?.(joined);
  if (known === true) return false;
  if (known === false) return true;
  return COMPOUND_FIRST_WORDS.has(fragment.toLowerCase());
}

/**
 * Whether the text around a Han/Latin boundary is usually spaced in this
 * paragraph: "使用 TypeScript 编写" yes, "修复了macOS菜单" no. Ties and no
 * evidence mean no space, so the join never invents spacing.
 */
export function prefersHanLatinSpace(text: string): boolean {
  let spaced = 0;
  let tight = 0;
  const points = codePoints(text);
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i] ?? "";
    const b = points[i + 1] ?? "";
    if (isHanLatinPair(a, b)) {
      tight++;
    } else if (b === " ") {
      const c = points[i + 2] ?? "";
      if (isHanLatinPair(a, c)) spaced++;
    }
  }
  return spaced > tight;
}

function isAlnum(ch: string): boolean {
  return isLatinLetter(ch) || isDigit(ch);
}

function isHanLatinPair(a: string, b: string): boolean {
  return ((isHan(a) || isKana(a)) && isAlnum(b)) || (isAlnum(a) && (isHan(b) || isKana(b)));
}

/**
 * The separator to put between `left` and `right` (both already trimmed at
 * the join point), ignoring hyphenation: "" between CJK characters or next to
 * CJK punctuation, the paragraph's habit at a Han/Latin boundary, and one
 * space otherwise (including Hangul, which uses spaces).
 */
export function separatorBetween(left: string, right: string, context: JoinContext): string {
  const a = lastChar(left);
  const b = firstChar(right);
  if (a === "" || b === "") return "";
  if (isCjkPunctuation(a) || isCjkPunctuation(b)) return "";
  if (isNoSpaceScript(a) && isNoSpaceScript(b)) return "";
  if (isHanLatinPair(a, b)) return context.hanLatinSpace ? " " : "";
  if (isNoSpaceScript(a) || isNoSpaceScript(b)) return "";
  return " ";
}

/**
 * Joins two lines whose break was only layout. Handles typeset hyphenation,
 * a stand-alone dash ("true or -"), a trailing dash without spaces ("—"), and
 * the spacing rules of {@link separatorBetween}.
 */
export function joinLines(left: string, right: string, context: JoinContext): string {
  const l = left.trimEnd();
  const r = right.trimStart();
  if (l === "") return r;
  if (r === "") return l;
  if (endsWithWordHyphen(l) && (isLetter(firstChar(r)) || isDigit(firstChar(r)))) {
    return keepsHyphen(l, r, context.isKnownWord) ? l + r : l.slice(0, -1) + r;
  }
  if (/\s[-–—]$/.test(l)) return `${l} ${r}`;
  if (/[–—]$/.test(l)) return l + r;
  return l + separatorBetween(l, r, context) + r;
}
