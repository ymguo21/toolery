/**
 * Language detection without a statistical model: count characters by
 * writing system, then tell apart the languages that share a script with
 * small, explicit rules. Reliable for Chinese (simplified and traditional),
 * Japanese, Korean, English and Chinese–English mixes; best effort for the
 * other Latin-script languages listed in {@link LATIN_LANGUAGES}.
 */

import {
  DETECT_SAMPLE_LENGTH,
  KIND_CJK_PHRASE_CHARS,
  KIND_CJK_WORD_CHARS,
  KIND_MAX_CHARS,
  KIND_MAX_PHRASE_WORDS,
  LATIN_MARGIN_OVER_ENGLISH,
  LATIN_MIN_CLUES,
  TRADITIONAL_SHARE,
} from "./constants.ts";
import { codePoints, isHan, isHangul, isKana, isLatinLetter, isLetter } from "./chars.ts";
import { JAPANESE_KANJI, TRADITIONAL_CHARS } from "./hanzi.ts";

/** Character counts by writing system. Latin is counted both in letters and in words. */
export interface ScriptCounts {
  han: number;
  kana: number;
  hangul: number;
  latinLetters: number;
  latinWords: number;
  cyrillic: number;
  arabic: number;
  greek: number;
  hebrew: number;
  thai: number;
  devanagari: number;
  /** Letters of any other script. */
  other: number;
  /** Han characters found in the traditional-only table. */
  traditional: number;
  /** Han characters found in the Japanese-only table. */
  japaneseKanji: number;
}

/** Counts the characters of `text` (spaces, punctuation and digits are ignored). */
export function countScripts(text: string): ScriptCounts {
  const counts: ScriptCounts = {
    han: 0, kana: 0, hangul: 0, latinLetters: 0, latinWords: 0, cyrillic: 0, arabic: 0,
    greek: 0, hebrew: 0, thai: 0, devanagari: 0, other: 0, traditional: 0, japaneseKanji: 0,
  };
  let inLatinWord = false;
  for (const ch of codePoints(text)) {
    const c = ch.codePointAt(0) ?? 0;
    const latin = isLatinLetter(ch);
    if (latin && !inLatinWord) counts.latinWords++;
    inLatinWord = latin || (inLatinWord && (ch === "'" || ch === "’"));
    if (latin) counts.latinLetters++;
    else if (isHan(ch)) {
      counts.han++;
      if (TRADITIONAL_CHARS.has(ch)) counts.traditional++;
      if (JAPANESE_KANJI.has(ch)) counts.japaneseKanji++;
    } else if (isKana(ch)) counts.kana++;
    else if (isHangul(ch)) counts.hangul++;
    else if (c >= 0x0400 && c <= 0x04ff) counts.cyrillic++;
    else if (c >= 0x0600 && c <= 0x06ff) counts.arabic++;
    else if (c >= 0x0370 && c <= 0x03ff) counts.greek++;
    else if (c >= 0x0590 && c <= 0x05ff) counts.hebrew++;
    else if (c >= 0x0e00 && c <= 0x0e7f) counts.thai++;
    else if (c >= 0x0900 && c <= 0x097f) counts.devanagari++;
    else if (isLetter(ch)) counts.other++;
  }
  return counts;
}

/** A Latin-script language: letters found (almost) only in it, and frequent words found (almost) only in it. */
export interface LatinLanguage {
  tag: string;
  markers: string;
  words: readonly string[];
}

/** The Latin-script languages told apart, English first. Word lists avoid words shared between these languages. */
export const LATIN_LANGUAGES: readonly LatinLanguage[] = [
  { tag: "en", markers: "", words: ["the", "and", "is", "are", "was", "were", "of", "with", "this", "that", "have", "has", "you", "it", "would", "will", "not", "be", "to", "for"] },
  { tag: "fr", markers: "œç", words: ["le", "les", "des", "est", "une", "du", "et", "pas", "je", "nous", "vous", "avec", "pour", "dans", "sur", "qui", "cette", "mais", "sont", "au"] },
  { tag: "de", markers: "ßäö", words: ["der", "die", "das", "und", "ist", "nicht", "ein", "eine", "ich", "mit", "sie", "auf", "dem", "den", "wir", "sind", "auch", "zu", "von", "für"] },
  { tag: "es", markers: "ñ¿¡", words: ["el", "los", "las", "y", "por", "para", "con", "pero", "muy", "del", "está", "como", "es", "yo", "también", "esto"] },
  { tag: "it", markers: "ìòù", words: ["il", "gli", "che", "di", "non", "per", "sono", "della", "ma", "è", "anche", "questo", "nel", "alla", "molto"] },
  { tag: "pt", markers: "ãõ", words: ["os", "não", "uma", "com", "em", "mas", "você", "são", "isso", "muito", "eu", "ao", "pelo", "também"] },
  { tag: "nl", markers: "", words: ["het", "een", "van", "niet", "ik", "zijn", "met", "voor", "maar", "ook", "dat", "wij", "jij", "deze"] },
  { tag: "pl", markers: "ąęłńśźż", words: ["się", "nie", "jest", "że", "na", "jak", "ale", "czy", "tak", "dla"] },
  { tag: "tr", markers: "ışğ", words: ["ve", "bir", "bu", "için", "ile", "çok", "ama", "değil", "gibi"] },
  { tag: "vi", markers: "ăơưđạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ", words: ["và", "của", "là", "không", "có", "những", "được", "cho", "một"] },
];

/**
 * Picks the language of Latin-script text. Each word containing a marker
 * letter and each frequent word is one clue (all-capital words are skipped as
 * likely acronyms). Another language must have at least {@link LATIN_MIN_CLUES}
 * clues and {@link LATIN_MARGIN_OVER_ENGLISH} more than English; otherwise the
 * answer is English, the safest default for a name or a loanword.
 */
export function latinLanguage(text: string): { tag: string; clues: number; englishClues: number } {
  const words = text
    .split(/[^\p{L}'’]+/u)
    .filter((word) => word !== "");
  const lower = words.map((word) => word.toLowerCase());
  const isAcronym = (word: string): boolean => word.length >= 2 && word === word.toUpperCase() && word !== word.toLowerCase();
  const clues = (language: LatinLanguage): number => {
    let count = 0;
    words.forEach((word, i) => {
      const low = lower[i] ?? "";
      if (language.markers !== "" && Array.from(low).some((ch) => language.markers.includes(ch))) count++;
      else if (!isAcronym(word) && language.words.includes(low)) count++;
    });
    if (language.markers.includes("¿")) count += (text.match(/[¿¡]/g) ?? []).length;
    return count;
  };
  const english = clues(LATIN_LANGUAGES[0] as LatinLanguage);
  let best: { tag: string; clues: number } = { tag: "en", clues: 0 };
  for (const language of LATIN_LANGUAGES.slice(1)) {
    const count = clues(language);
    if (count > best.clues) best = { tag: language.tag, clues: count };
  }
  if (best.clues >= LATIN_MIN_CLUES && best.clues >= english + LATIN_MARGIN_OVER_ENGLISH) {
    return { tag: best.tag, clues: best.clues, englishClues: english };
  }
  return { tag: "en", clues: english, englishClues: english };
}

export type TextKind = "word" | "phrase" | "sentence";

export type DetectResult = {
  /** BCP 47; "zh-Hans" / "zh-Hant" for Chinese; "und" when undecidable. */
  language: string;
  /** 0..1, a rough indication, not a probability. */
  confidence: number;
  kind: TextKind;
  /** ISO 15924 code of the deciding script: Hani, Jpan, Kore, Latn, Cyrl, Arab, Grek, Hebr, Thai, Deva, or Zyyy when none. */
  script: string;
};

/**
 * Whether the text is a word, a short phrase, or a sentence, which decides
 * between a dictionary-style answer and a translation. Sentence punctuation,
 * more than {@link KIND_MAX_CHARS} characters, more than
 * {@link KIND_MAX_PHRASE_WORDS} words, more than
 * {@link KIND_CJK_PHRASE_CHARS} CJK characters, or a Japanese particle after a
 * kanji ("本を読む") make it a sentence.
 */
export function classifyKind(text: string): TextKind {
  const trimmed = text.trim();
  const points = codePoints(trimmed);
  if (points.length === 0 || points.length > KIND_MAX_CHARS) return "sentence";
  if (/[。！？；!?;\n]/.test(trimmed)) return "sentence";
  const cjk = points.filter((ch) => isHan(ch) || isKana(ch)).length;
  if (cjk > KIND_CJK_PHRASE_CHARS) return "sentence";
  if (/[㐀-鿿][をはが][぀-ヿ㐀-鿿]/u.test(trimmed)) return "sentence";
  const tokens = trimmed.split(/\s+/).filter((token) => token !== "");
  if (/\.$/.test(trimmed) && tokens.length > 1) return "sentence";
  if (cjk > 0 && tokens.length === 1 && cjk === points.filter((ch) => isLetter(ch)).length) {
    return cjk <= KIND_CJK_WORD_CHARS ? "word" : "phrase";
  }
  // Mixed or spaced text: each CJK run and each other token counts as a word.
  let words = 0;
  for (const token of tokens) {
    const runs = token.match(/[぀-ヿ㐀-鿿]+|[^぀-ヿ㐀-鿿]+/gu) ?? [];
    words += runs.filter((run) => /[\p{L}\p{N}]/u.test(run)).length;
  }
  if (words <= 1) return "word";
  return words <= KIND_MAX_PHRASE_WORDS ? "phrase" : "sentence";
}

/**
 * Detects the language of `text`:
 *  1. CJK characters (Han + kana + Hangul) at least as many as Latin words →
 *     kana means Japanese, then Hangul means Korean, then Japanese-only kanji
 *     mean Japanese, otherwise Chinese — traditional when at least
 *     {@link TRADITIONAL_SHARE} of the Han characters are traditional-only.
 *  2. Another alphabet with more letters than the Latin script → that language.
 *  3. Latin script → {@link latinLanguage}.
 *  4. Nothing recognisable (digits, emoji, symbols) → "und".
 */
export function detectLanguage(text: string): DetectResult {
  const sample = codePoints(text).slice(0, DETECT_SAMPLE_LENGTH).join("");
  const kind = classifyKind(text);
  const c = countScripts(sample);
  const cjk = c.han + c.kana + c.hangul;
  if (cjk > 0 && cjk >= c.latinWords) {
    const strength = Math.min(1, 0.6 + 0.1 * cjk);
    if (c.kana > 0) return { language: "ja", confidence: Math.min(0.98, strength + 0.2), kind, script: "Jpan" };
    if (c.hangul > 0) return { language: "ko", confidence: Math.min(0.98, strength + 0.2), kind, script: "Kore" };
    if (c.japaneseKanji > 0 && c.traditional === 0) return { language: "ja", confidence: 0.6, kind, script: "Jpan" };
    const traditional = c.traditional / c.han >= TRADITIONAL_SHARE;
    return { language: traditional ? "zh-Hant" : "zh-Hans", confidence: Math.min(0.95, strength), kind, script: "Hani" };
  }
  const alphabets: [number, string, string][] = [
    [c.cyrillic, "ru", "Cyrl"],
    [c.arabic, "ar", "Arab"],
    [c.greek, "el", "Grek"],
    [c.hebrew, "he", "Hebr"],
    [c.thai, "th", "Thai"],
    [c.devanagari, "hi", "Deva"],
  ];
  const top = alphabets.filter(([count]) => count > c.latinLetters).sort((a, b) => b[0] - a[0])[0];
  if (top) return { language: top[1], confidence: 0.7, kind, script: top[2] };
  if (c.latinLetters > 0 && c.latinLetters >= c.other) {
    const latin = latinLanguage(sample);
    const confidence = latin.tag === "en" ? (latin.clues > 0 ? 0.9 : c.latinWords > 3 ? 0.6 : 0.5) : Math.min(0.9, 0.5 + 0.1 * latin.clues);
    return { language: latin.tag, confidence, kind, script: "Latn" };
  }
  return { language: "und", confidence: 0, kind, script: "Zyyy" };
}
