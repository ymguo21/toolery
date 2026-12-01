/**
 * Turns two texts into review changes: tokenize, align, cut the text into
 * regions between kept tokens, then merge regions that a reader sees as one
 * edit. The rules and their thresholds are described in README.md and tuned
 * in tuning.ts.
 */

import { align } from "./myers.ts";
import { tokenize, isCjkChar, type Token } from "./tokenize.ts";
import { TUNING } from "./tuning.ts";
import type { ChangeKind, ChangeType, DiffResult, DiffSegment, ReviewChange } from "./types.ts";

interface Region {
  bs: number;
  be: number;
  as: number;
  ae: number;
}

const SENTENCE_END = /[.!?。！？\n]/;
const SENTENCE_END_IN_GAP = /[\n.!?。！？]/;
const WHITESPACE = /\s/;
const PUNCT_OR_SYMBOL_OR_SPACE = /^[\p{P}\p{S}\s]*$/u;

/**
 * Computes the review diff of `before` (the original) and `after` (the
 * revised text). Never throws for any pair of strings.
 */
export function computeDiff(before: string, after: string): DiffResult {
  if (before === after) {
    return {
      segments: before ? [{ type: "equal", text: before, beforeStart: 0, afterStart: 0 }] : [],
      changes: [],
      identical: true,
      changeRatio: 0,
      largeChange: false,
      coarse: false,
    };
  }

  const tokensA = tokenize(before);
  const tokensB = tokenize(after);
  const { pairs, coarse } = align(
    tokensA.map((t) => t.text),
    tokensB.map((t) => t.text),
    TUNING.MAX_EDIT_DISTANCE,
  );

  let regions = cutRegions(before, after, tokensA, tokensB, pairs);
  regions = mergeShortGaps(before, after, regions);
  regions = collapseSentences(before, after, regions);

  const sentences = sentenceSpans(before);
  const changes: ReviewChange[] = regions.map((r, index) => buildChange(before, after, r, index, sentences));
  const segments = buildSegments(before, changes);

  const totalTokens = tokensA.length + tokensB.length;
  const changedTokens = changes.reduce((sum, c) => sum + tokenize(c.before).length + tokenize(c.after).length, 0);
  const changeRatio = totalTokens === 0 ? (changes.length ? 1 : 0) : Math.min(1, changedTokens / totalTokens);
  const largeChange = changeRatio > TUNING.LARGE_CHANGE_RATIO && totalTokens >= TUNING.LARGE_CHANGE_MIN_TOKENS;

  return { segments, changes, identical: false, changeRatio, largeChange, coarse };
}

/** Text between consecutive kept tokens, with whitespace shared by both sides trimmed off. */
function cutRegions(
  before: string,
  after: string,
  tokensA: Token[],
  tokensB: Token[],
  pairs: Array<[number, number]>,
): Region[] {
  const regions: Region[] = [];
  const anchors: Array<[number, number]> = [[-1, -1], ...pairs, [tokensA.length, tokensB.length]];
  for (let n = 0; n + 1 < anchors.length; n++) {
    const [i0, j0] = anchors[n] as [number, number];
    const [i1, j1] = anchors[n + 1] as [number, number];
    let bs = i0 >= 0 ? (tokensA[i0] as Token).end : 0;
    let be = i1 < tokensA.length ? (tokensA[i1] as Token).start : before.length;
    let as = j0 >= 0 ? (tokensB[j0] as Token).end : 0;
    let ae = j1 < tokensB.length ? (tokensB[j1] as Token).start : after.length;
    if (before.slice(bs, be) === after.slice(as, ae)) continue;
    // Shared leading whitespace stays unchanged text, then shared trailing whitespace.
    while (bs < be && as < ae && before[bs] === after[as] && WHITESPACE.test(before[bs] as string)) {
      bs++;
      as++;
    }
    while (be > bs && ae > as && before[be - 1] === after[ae - 1] && WHITESPACE.test(before[be - 1] as string)) {
      be--;
      ae--;
    }
    regions.push({ bs, be, as, ae });
  }
  return regions;
}

function tokenCount(text: string): number {
  return tokenize(text).length;
}

function regionSize(before: string, after: string, r: Region): number {
  return Math.max(tokenCount(before.slice(r.bs, r.be)), tokenCount(after.slice(r.as, r.ae)));
}

/** Merges A and B across a gap when GAP_MERGE_FACTOR × tokens(gap) ≤ the smaller of their sizes. */
function mergeShortGaps(before: string, after: string, regions: Region[]): Region[] {
  const out = regions.slice();
  let i = 0;
  while (i + 1 < out.length) {
    const a = out[i] as Region;
    const b = out[i + 1] as Region;
    const gap = before.slice(a.be, b.bs);
    const gapTokens = tokenCount(gap);
    const mergeable =
      !SENTENCE_END_IN_GAP.test(gap) &&
      gapTokens > 0 &&
      TUNING.GAP_MERGE_FACTOR * gapTokens <= Math.min(regionSize(before, after, a), regionSize(before, after, b));
    if (mergeable) {
      out.splice(i, 2, { bs: a.bs, be: b.be, as: a.as, ae: b.ae });
      i = Math.max(i - 1, 0);
    } else {
      i++;
    }
  }
  return out;
}

/** Sentence spans of `text`: each ends after a sentence-final mark or a line break. */
export function sentenceSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let start = 0;
  for (let k = 0; k < text.length; k++) {
    if (SENTENCE_END.test(text[k] as string)) {
      spans.push([start, k + 1]);
      start = k + 1;
    }
  }
  if (start < text.length || spans.length === 0) spans.push([start, text.length]);
  return spans;
}

function sentenceIndex(spans: Array<[number, number]>, pos: number): number {
  for (let k = 0; k < spans.length; k++) {
    const [s0, s1] = spans[k] as [number, number];
    if (s0 <= pos && pos < s1) return k;
  }
  return spans.length - 1;
}

/** Collapses a sentence whose changes cover at least SENTENCE_COLLAPSE_RATIO of its tokens. */
function collapseSentences(before: string, after: string, regions: Region[]): Region[] {
  const spans = sentenceSpans(before);
  const out: Region[] = [];
  let i = 0;
  while (i < regions.length) {
    const sid = sentenceIndex(spans, (regions[i] as Region).bs);
    let j = i;
    while (j + 1 < regions.length && sentenceIndex(spans, (regions[j + 1] as Region).bs) === sid) j++;
    const group = regions.slice(i, j + 1);
    if (group.length >= TUNING.SENTENCE_COLLAPSE_MIN_CHANGES) {
      const first = group[0] as Region;
      const last = group[group.length - 1] as Region;
      const [s0, s1] = spans[sid] as [number, number];
      const newStart = first.as - (first.bs - s0);
      const newEnd = last.ae + (s1 - last.be);
      const total = tokenCount(before.slice(s0, s1)) + tokenCount(after.slice(Math.max(0, newStart), newEnd)) || 1;
      const changed = group.reduce(
        (sum, r) => sum + tokenCount(before.slice(r.bs, r.be)) + tokenCount(after.slice(r.as, r.ae)),
        0,
      );
      if (changed / total >= TUNING.SENTENCE_COLLAPSE_RATIO) {
        out.push({ bs: first.bs, be: last.be, as: first.as, ae: last.ae });
        i = j + 1;
        continue;
      }
    }
    out.push(...group);
    i = j + 1;
  }
  return out;
}

/** Classifies a change by what differs once whitespace is ignored. */
export function classifyChange(before: string, after: string): ChangeKind {
  const strippedBefore = before.replace(/\s+/g, "");
  const strippedAfter = after.replace(/\s+/g, "");
  if (strippedBefore === strippedAfter) return "whitespace";
  if (strippedBefore.toLowerCase() === strippedAfter.toLowerCase()) return "case";
  if (PUNCT_OR_SYMBOL_OR_SPACE.test(before) && PUNCT_OR_SYMBOL_OR_SPACE.test(after)) return "punctuation";
  return "text";
}

function buildChange(
  before: string,
  after: string,
  r: Region,
  index: number,
  sentences: Array<[number, number]>,
): ReviewChange {
  const oldText = before.slice(r.bs, r.be);
  const newText = after.slice(r.as, r.ae);
  const type: ChangeType = oldText === "" ? "insert" : newText === "" ? "delete" : "replace";
  const first = sentences[sentenceIndex(sentences, r.bs)] as [number, number];
  const last = sentences[sentenceIndex(sentences, Math.max(r.bs, r.be - 1))] as [number, number];
  return {
    id: `c${index}`,
    type,
    kind: classifyChange(oldText, newText),
    before: oldText,
    after: newText,
    beforeStart: r.bs,
    beforeEnd: r.be,
    afterStart: r.as,
    afterEnd: r.ae,
    removesLineBreak: /[\n\r\u2028\u2029]/.test(oldText) && !/[\n\r\u2028\u2029]/.test(newText),
    sentenceStart: first[0],
    sentenceEnd: last[1],
  };
}

function buildSegments(before: string, changes: ReviewChange[]): DiffSegment[] {
  const segments: DiffSegment[] = [];
  let pos = 0;
  let shift = 0; // afterStart - beforeStart for the current equal stretch
  for (const change of changes) {
    if (change.beforeStart > pos) {
      segments.push({ type: "equal", text: before.slice(pos, change.beforeStart), beforeStart: pos, afterStart: pos + shift });
    }
    segments.push({ type: "change", id: change.id });
    pos = change.beforeEnd;
    shift = change.afterEnd - change.beforeEnd;
  }
  if (pos < before.length) {
    segments.push({ type: "equal", text: before.slice(pos), beforeStart: pos, afterStart: pos + shift });
  }
  return segments;
}

/** Re-exported for callers that want to know whether a character is diffed one by one. */
export { isCjkChar };
