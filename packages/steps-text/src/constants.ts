/**
 * Every tunable threshold of the text steps, in one place. The fixtures in
 * test/fixtures pin down their effect on real copied text and OCR output.
 * Change them here, not inline.
 */

// ───────────────────────────── selected text ─────────────────────────────

/** A line counts as "full" (ended by layout, not by the author) when it is at least this share of the longest line in its paragraph. */
export const FULL_LINE_RATIO = 0.75;

/** Latin verse/closing block: at least this many lines … */
export const VERSE_MIN_LINES = 3;
/** … with no line longer than this many characters … */
export const VERSE_LATIN_MAX_WIDTH = 40;
/** … and an average line length at most this. */
export const VERSE_LATIN_MAX_AVERAGE = 28;
/** A Latin paragraph whose longest line is at most this many characters keeps breaks before capitalised lines (closings, signatures). */
export const SHORT_BLOCK_MAX_WIDTH = 20;
/** CJK verse: every line has at most this many characters. */
export const VERSE_CJK_MAX_WIDTH = 12;
/** Parallel CJK lines (classical poetry): each line at most this long … */
export const PARALLEL_CJK_MAX_WIDTH = 16;
/** … and line lengths differ by at most this. */
export const PARALLEL_CJK_LENGTH_TOLERANCE = 1;

/** A paragraph is left untouched as code when at least this share of its non-empty lines look like code. */
export const CODE_LINE_SHARE = 0.5;

// ───────────────────────────── OCR lines ─────────────────────────────

/** Lines further apart than this many average line heights start a new horizontal band. */
export const BAND_GAP_RATIO = 1.45;
/** Normalised x of the page centre, used to split two columns. */
export const COLUMN_SPLIT_X = 0.5;
/** Two boxes are on the same visual row when their vertical overlap exceeds this share of the taller box. */
export const SAME_ROW_MIN_OVERLAP = 0.4;
/** A single line gap above this many line heights is capped when averaging line gaps. */
export const LINE_GAP_CAP_RATIO = 1.2;
/** Gap / big-gap-threshold above this is a big gap. */
export const GAP_BIG = 1.0;
/** Gap / big-gap-threshold above this is a very big gap. */
export const GAP_VERY_BIG = 1.5;
/** Indentation, in character widths, that counts as a first-line indent or misalignment. */
export const INDENT_CHARS = 1.8;
/** Box heights differing by more than this share (of the taller one) mean a font change. */
export const HEIGHT_CHANGE_RATIO = 0.25;
/** Rows need this many letters before their heights are compared; short rows have unreliable boxes. */
export const HEIGHT_MIN_LETTERS = 3;
/** Letter layout: the previous row starts further right than the current one by more than this share of the widest row. */
export const LETTER_SHIFT_RATIO = 0.45;
/** Latin long line: remaining space is shorter than the next row's first word plus this many characters. */
export const LATIN_LONG_LINE_SLACK = 3;
/** Latin long line when the next row has no first word. */
export const LATIN_LONG_LINE_FALLBACK = 12;
/** CJK long line: base number of characters that may remain free. */
export const CJK_LONG_LINE_BASE = 1.6;
/** Added when the CJK line does not end with sentence punctuation. */
export const CJK_LONG_LINE_NO_PUNCT = 0.7;
/** Added when the next CJK line's second character is punctuation. */
export const CJK_LONG_LINE_NEXT_PUNCT = 0.8;
/** OCR verse: average words per Latin row at most this. */
export const OCR_VERSE_MAX_WORDS = 7;
/** OCR verse: average characters per CJK row at most this. */
export const OCR_VERSE_MAX_CJK_CHARS = 12;
/** OCR verse: average punctuation marks per row at most this. */
export const OCR_VERSE_MAX_PUNCT = 1.5;
/** OCR verse needs at least this many rows. */
export const OCR_VERSE_MIN_ROWS = 3;

// ───────────────────────────── language detection ─────────────────────────────

/** Only the first this many characters are examined. */
export const DETECT_SAMPLE_LENGTH = 1000;
/** Traditional-only characters at or above this share of Han characters mean zh-Hant. */
export const TRADITIONAL_SHARE = 0.1;
/** A non-English Latin language needs at least this many clues … */
export const LATIN_MIN_CLUES = 2;
/** … and this many more clues than English has. */
export const LATIN_MARGIN_OVER_ENGLISH = 2;

// ───────────────────────────── word or sentence ─────────────────────────────

/** Longer input is always a sentence. */
export const KIND_MAX_CHARS = 40;
/** Latin-script input with more words than this is a sentence. */
export const KIND_MAX_PHRASE_WORDS = 3;
/** Pure CJK input up to this many characters is a word. */
export const KIND_CJK_WORD_CHARS = 4;
/** Pure CJK input up to this many characters is a phrase; longer is a sentence. */
export const KIND_CJK_PHRASE_CHARS = 8;
