/**
 * Character classes used by the text rules. Everything works on code points,
 * so astral characters (CJK extension B, emoji) count as one character.
 */

/** Han ideographs, including extension A and the compatibility block. Extension B+ are astral. */
export function isHan(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return (
    (c >= 0x4e00 && c <= 0x9fff) ||
    (c >= 0x3400 && c <= 0x4dbf) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0x20000 && c <= 0x3134f)
  );
}

/** Hiragana and katakana, without the katakana middle dot U+30FB, which Chinese uses in foreign names. */
export function isKana(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  if (c === 0x30fb) return false;
  return (c >= 0x3040 && c <= 0x30ff) || (c >= 0x31f0 && c <= 0x31ff) || (c >= 0xff66 && c <= 0xff9f);
}

/** Hangul syllables and jamo. Korean separates words with spaces, unlike Chinese and Japanese. */
export function isHangul(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return (c >= 0xac00 && c <= 0xd7af) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f);
}

/** Scripts written without spaces between words: Han and kana. */
export function isNoSpaceScript(ch: string): boolean {
  return isHan(ch) || isKana(ch);
}

/** CJK punctuation and full-width forms of punctuation (，。「」（）…). */
export function isCjkPunctuation(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  if (c >= 0x3000 && c <= 0x303f) return c !== 0x3000;
  if (c === 0x30fb) return true;
  if (c >= 0xff01 && c <= 0xff65) {
    // Full-width letters and digits are not punctuation.
    const isAlnum = (c >= 0xff10 && c <= 0xff19) || (c >= 0xff21 && c <= 0xff3a) || (c >= 0xff41 && c <= 0xff5a);
    return !isAlnum;
  }
  // Curly quotes, dashes and the ellipsis are shared with Western text, so they do not count.
  return false;
}

/** ASCII letters, Latin-1 and Latin Extended letters, Vietnamese block, and full-width ASCII letters. */
export function isLatinLetter(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) return true;
  if (c >= 0xc0 && c <= 0x24f) return c !== 0xd7 && c !== 0xf7;
  if (c >= 0x1e00 && c <= 0x1eff) return true;
  return (c >= 0xff21 && c <= 0xff3a) || (c >= 0xff41 && c <= 0xff5a);
}

export function isDigit(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return (c >= 0x30 && c <= 0x39) || (c >= 0xff10 && c <= 0xff19);
}

/** Any letter in any script. Falls back to "not punctuation, digit or space" if Unicode property escapes are missing. */
export function isLetter(ch: string): boolean {
  return LETTER.test(ch);
}

/** Lower-case letter in any cased script. */
export function isLowercase(ch: string): boolean {
  return ch !== ch.toUpperCase() && ch === ch.toLowerCase();
}

/** Upper-case letter in any cased script. */
export function isUppercase(ch: string): boolean {
  return ch !== ch.toLowerCase() && ch === ch.toUpperCase();
}

/** Sentence-ending punctuation, Western and CJK. A colon also ends a line on purpose ("Steps:"). */
export const TERMINAL_PUNCTUATION = new Set([".", "!", "?", ":", ";", "。", "！", "？", "：", "；", "…"]);

/** Punctuation a CJK verse line or clause ends with. */
export const CJK_CLAUSE_END = new Set(["，", "。", "！", "？", "；", "、", "：", "…"]);

export function isPunctuation(ch: string): boolean {
  return PUNCT.test(ch);
}

/** The string as an array of code points. */
export function codePoints(text: string): string[] {
  return Array.from(text);
}

/** Number of code points, ignoring leading and trailing white space. */
export function visibleLength(text: string): number {
  return codePoints(text.trim()).length;
}

export function lastChar(text: string): string {
  const points = codePoints(text);
  return points[points.length - 1] ?? "";
}

export function firstChar(text: string): string {
  return codePoints(text)[0] ?? "";
}

/** Whether the text ends with sentence or clause punctuation, ignoring closing quotes and brackets. */
export function endsWithTerminal(text: string): boolean {
  const trimmed = text.trimEnd().replace(/["'”’）)」』\]]+$/u, "");
  return TERMINAL_PUNCTUATION.has(lastChar(trimmed));
}

/** Whether the first letter-like character of the text is a lower-case Latin letter. */
export function startsLowercaseLatin(text: string): boolean {
  const ch = firstChar(text.trimStart());
  return isLatinLetter(ch) && isLowercase(ch);
}

function makeRegex(source: string, fallback: RegExp): RegExp {
  try {
    return new RegExp(source, "u");
  } catch {
    return fallback;
  }
}

const LETTER = makeRegex("^\\p{L}$", /^[^\s\d!-/:-@[-`{-~]$/);
const PUNCT = makeRegex("^[\\p{P}\\p{S}]$", /^[!-/:-@[-`{-~]$/);
