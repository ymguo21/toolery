# @toolery/steps-diff

The word-level diff behind review tools: the core steps `core/diff` and `core/clean-rewrite`,
and the decision logic of the `core/diff-review` view. Pure ECMAScript 2022 (no `Intl`, no
platform APIs): runs in steps (JavaScriptCore) and in the review view (browser).

## Public interface

- `steps` — `{ "core/diff", "core/clean-rewrite" }` step definitions.
  - `core/diff`: `{ before, after }` → `DiffResult`
    `{ segments, changes, identical, changeRatio, largeChange, coarse }`.
  - `core/clean-rewrite`: `{ original, text, finishReason? }` → `{ text, cleaned }`.
    `finishReason: "length"` fails with `step_failed` (truncated output is never
    diffed); `"content_filter"` fails with `content_filter`.
- Functions: `computeDiff`, `composeText`, `appliedChanges`, `changeContext`, `previewRewrite`,
  `cleanRewrite`, `tokenize`, `align`. Types: `DiffResult`, `DiffSegment`, `ReviewChange`, …
- `TUNING` (src/tuning.ts): every tunable threshold, in one place.
- All offsets are UTF-16 code units (JS strings, NSString/NSRange).

## Design

1. **Tokens**: Latin and other spaced scripts (Hangul included) are split into
   words, keeping inner `'` `’` `-`. Chinese and Japanese are split into single
   characters. Numbers like `1,000` are one token, and so are emoji sequences.
   Each other character is its own token. Whitespace is never a token. We avoid
   `Intl.Segmenter` on purpose: a typo changes the dictionary segmentation, and
   engines disagree with each other.
2. **Alignment**: our own Myers O((N+M)·D) on token strings, after the common
   prefix and suffix are matched. There is no dependency, and the worst case is
   bounded by `TUNING.MAX_EDIT_DISTANCE`. Past that bound the result is one coarse
   change with `coarse: true`. We chose this over jsdiff: we need offsets,
   whitespace handled between tokens, and our own tokenizer, so only the core
   alignment would have been reused.
3. **Regions**: the text between two kept tokens forms one change, minus whitespace
   both sides share (shared leading whitespace is trimmed first, then shared trailing
   whitespace). Neighbouring changed words therefore form one change
   (`Their was → There were`), and whitespace-only edits still show up.
4. **Merging**: two changes are joined across a gap of `g` tokens when
   `GAP_MERGE_FACTOR·g ≤ min(sizes)`, provided the gap has no line break and no
   sentence end. A sentence whose changes cover `≥ SENTENCE_COLLAPSE_RATIO` of
   its tokens becomes one replacement. Changes never grow to whole words, because
   for CJK that would swallow the clause.
5. **Composing**: changes are disjoint and each carries its own whitespace, so any
   mix of decisions gives valid text. All rejected gives the original exactly; all
   accepted gives the revision exactly.
6. **largeChange**: set when `changeRatio > LARGE_CHANGE_RATIO` and the texts have
   at least `LARGE_CHANGE_MIN_TOKENS` tokens between them. This usually means the
   model answered or rewrote the text instead of correcting it.

## Tests

46 hand-written fixtures (`test/fixtures/diff.json`) plus property tests
over random and hand-written pairs check the invariants above.

## Known limits

- The thresholds in `TUNING` are tunable values; the fixtures pin down their current effect.
- Unicode property escapes (`\p{Script=Han}`, `\p{Extended_Pictographic}`) must be
  available in the target JavaScriptCore; the core's JSC harness checks that they are.
- When two alignments are equally good, Myers' choice decides which of two
  repeated words counts as deleted.
