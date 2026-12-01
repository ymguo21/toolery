/**
 * Tokenizer for review diffs. Deliberately independent of Intl.Segmenter:
 * dictionary segmentation changes when a word is misspelt (解绝 splits, 解决
 * does not) and differs between engines, which would make the extent of a
 * change drift. Instead:
 *
 *   - Latin, Cyrillic, Greek, Hangul and other spaced scripts: one token per word
 *     (letters, marks, digits, "_", with inner ' ’ - kept inside the word);
 *   - Chinese and Japanese (Han, Hiragana, Katakana): one token per character;
 *   - numbers with separators (1,000  3.14  10:30): one token;
 *   - emoji sequences, flags and keycaps: one token;
 *   - any other character (punctuation, symbols, Markdown marks): one token each;
 *   - whitespace: never a token. It is compared separately, between tokens.
 */

/** A non-whitespace token and where it sits in its string (UTF-16 offsets). */
export interface Token {
  text: string;
  start: number;
  end: number;
  /** True for a single Chinese or Japanese character. */
  cjk: boolean;
}

const CJK_CLASS = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u30FC\\u3005\\u3006\\u3007\\u303B";
const WORD_CHAR = `(?:(?![${CJK_CLASS}])[\\p{L}\\p{M}\\p{N}_])`;
const EMOJI =
  "(?:[0-9#*]\\uFE0F?\\u20E3" +
  "|[\\u{1F1E6}-\\u{1F1FF}]{2}" +
  "|\\p{Extended_Pictographic}(?:\\uFE0F|[\\u{1F3FB}-\\u{1F3FF}]|\\u200D\\p{Extended_Pictographic})*)";

const TOKEN_PATTERN = new RegExp(
  [
    "(?<ws>\\s+)",
    `(?<emoji>${EMOJI})`,
    `(?<cjk>[${CJK_CLASS}])`,
    "(?<num>\\d+(?:[.,:]\\d+)+)",
    `(?<word>${WORD_CHAR}+(?:['\\u2019\\-]${WORD_CHAR}+)*)`,
    "(?<other>[\\s\\S]\\p{M}*)",
  ].join("|"),
  "gu",
);

const CJK_CHAR = new RegExp(`^[${CJK_CLASS}]$`, "u");

/** Splits `text` into non-whitespace tokens. Whitespace only separates them. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  TOKEN_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(TOKEN_PATTERN)) {
    const groups = match.groups ?? {};
    if (groups.ws !== undefined) continue;
    const start = match.index ?? 0;
    tokens.push({ text: match[0], start, end: start + match[0].length, cjk: groups.cjk !== undefined });
  }
  return tokens;
}

/** True when `ch` (one code point) is a Chinese or Japanese character that is diffed one by one. */
export function isCjkChar(ch: string): boolean {
  return CJK_CHAR.test(ch);
}
