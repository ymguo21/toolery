/**
 * The thresholds of the diff and clean-up algorithms, in one place so they
 * can be tuned without hunting through the algorithms. The hand-written
 * fixtures in `test/fixtures/diff.json` pin down their effect.
 */
export const TUNING = {
  /**
   * Short-gap merge: two neighbouring changes A and B are merged across the
   * unchanged stretch between them when
   *   GAP_MERGE_FACTOR × tokens(gap) ≤ min(size(A), size(B)),
   * where size is the larger of the old and new token counts of a change.
   * With 2, a single unchanged CJK character between two two-character edits
   * is absorbed, but "recieve your mesage" stays two changes.
   */
  GAP_MERGE_FACTOR: 2,

  /**
   * Whole-sentence collapse: when one sentence holds at least
   * SENTENCE_COLLAPSE_MIN_CHANGES changes and the changed tokens make up at
   * least this share of the sentence's old + new tokens, the changes become
   * one replacement from the first change to the last.
   */
  SENTENCE_COLLAPSE_RATIO: 0.6,
  SENTENCE_COLLAPSE_MIN_CHANGES: 2,

  /**
   * "The model probably answered or rewrote instead of proofreading" warning:
   * raised when the changed-token ratio is above LARGE_CHANGE_RATIO and the
   * two texts together have at least LARGE_CHANGE_MIN_TOKENS tokens (short
   * texts legitimately change a lot).
   */
  LARGE_CHANGE_RATIO: 0.5,
  LARGE_CHANGE_MIN_TOKENS: 24,

  /**
   * Upper bound on the edit distance (in tokens) the Myers search explores.
   * Beyond it the diff falls back to one coarse change between the common
   * prefix and suffix, and the result is marked `coarse`. Keeps the worst case
   * bounded inside JavaScriptCore, which has no timers for a time limit.
   */
  MAX_EDIT_DISTANCE: 2000,

  /** Longest sentence context, in UTF-16 units, sent with an "explain" request. */
  EXPLAIN_CONTEXT_MAX: 600,

  /**
   * Changes that delete a line break start out rejected in the review view,
   * because models often join hard-wrapped lines on their own.
   */
  REJECT_LINE_BREAK_REMOVAL_BY_DEFAULT: true,

  /** Longest first line that clean-rewrite will treat as a preamble ("Here is the corrected text:"). */
  PREAMBLE_MAX_LENGTH: 80,

  /** Longest reply that clean-rewrite will compare against its "no changes needed" phrases. */
  NO_CHANGE_REPLY_MAX_LENGTH: 80,
} as const;

export type Tuning = typeof TUNING;
