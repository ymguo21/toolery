/**
 * Data shapes produced by `core/diff`. They are plain JSON (type aliases, not
 * interfaces) so they can travel through pipeline state unchanged.
 *
 * All positions are UTF-16 code-unit offsets, the unit of JavaScript strings
 * and of NSString/NSRange on the host, so the host can apply changes to an
 * attributed string directly.
 */

/** replace: both sides non-empty; insert: `before` empty; delete: `after` empty. */
export type ChangeType = "replace" | "insert" | "delete";

/**
 * What a change touches, judged after removing whitespace:
 * whitespace — only whitespace differs; case — only letter case differs;
 * punctuation — both sides are punctuation, symbols and whitespace only; text — anything else.
 */
export type ChangeKind = "text" | "punctuation" | "case" | "whitespace";

export type ReviewChange = {
  /** Stable within one diff result: "c0", "c1", … in document order. */
  id: string;
  type: ChangeType;
  kind: ChangeKind;
  /** Exact slice of the original text, including any whitespace that belongs to the change. */
  before: string;
  /** Exact slice of the revised text. */
  after: string;
  /** Offsets of `before` in the original text. Changes never overlap and are sorted. */
  beforeStart: number;
  beforeEnd: number;
  /** Offsets of `after` in the revised text. */
  afterStart: number;
  afterEnd: number;
  /** True when `before` contains a line break that `after` does not have. */
  removesLineBreak: boolean;
  /** The sentence (in the original text) the change sits in, for explanations. */
  sentenceStart: number;
  sentenceEnd: number;
};

/**
 * The whole text as alternating pieces. Concatenating every equal segment's
 * `text` with each change's `before` gives the original; with each change's
 * `after` gives the revised text.
 */
export type DiffSegment =
  | { type: "equal"; text: string; beforeStart: number; afterStart: number }
  | { type: "change"; id: string };

export type DiffResult = {
  segments: DiffSegment[];
  changes: ReviewChange[];
  /** True when the two texts are exactly equal (no changes). */
  identical: boolean;
  /** Changed tokens on both sides divided by all tokens on both sides, 0..1. */
  changeRatio: number;
  /** changeRatio is above the warning threshold for a text long enough to judge. */
  largeChange: boolean;
  /** True when the texts were too different for a fine diff and one coarse change was produced. */
  coarse: boolean;
};

/** A decision on one change. "pending" means the user has not decided. */
export type Decision = "accepted" | "rejected" | "pending";
