/**
 * Longest-common-subsequence alignment of two token lists with the greedy
 * O((N+M)·D) algorithm described by Eugene Myers (1986). Own implementation;
 * no dependency, so it runs unchanged in JavaScriptCore.
 *
 * Common prefix and suffix are matched first, so a typical proofreading diff
 * (few edits in a long text) only searches the small middle part.
 */

/** Index pairs (i in a, j in b) of tokens that are kept, in increasing order. */
export type MatchPairs = Array<[number, number]>;

export interface AlignResult {
  pairs: MatchPairs;
  /** True when the edit distance exceeded `maxEditDistance` and only prefix/suffix were matched. */
  coarse: boolean;
}

/**
 * Aligns `a` and `b` by string equality.
 * When more than `maxEditDistance` insertions plus deletions would be needed,
 * gives up on the middle part and returns only the common prefix and suffix.
 * Ties between equally long alignments are broken towards deleting before inserting.
 */
export function align(a: readonly string[], b: readonly string[], maxEditDistance: number): AlignResult {
  const pairs: MatchPairs = [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    pairs.push([start, start]);
    start++;
  }
  let endA = a.length;
  let endB = b.length;
  const suffix: MatchPairs = [];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
    suffix.push([endA, endB]);
  }
  suffix.reverse();

  const middle = middleSnake(a, b, start, endA, start, endB, maxEditDistance);
  const coarse = middle === null;
  if (middle) pairs.push(...middle);
  pairs.push(...suffix);
  return { pairs, coarse };
}

function middleSnake(
  a: readonly string[],
  b: readonly string[],
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  maxD: number,
): MatchPairs | null {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n === 0 || m === 0) return [];
  const max = Math.min(n + m, maxD);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      const down = k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0));
      x = down ? (v[offset + k + 1] ?? 0) : (v[offset + k - 1] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[a0 + x] === b[b0 + y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    trace.push(v.slice());
  }
  if (found < 0) return null;

  // Walk back from (n, m) through the saved frontiers, collecting diagonal moves.
  const result: MatchPairs = [];
  let x = n;
  let y = m;
  for (let d = found; d >= 0; d--) {
    const k = x - y;
    let prevK: number;
    if (d === 0) {
      prevK = k;
    } else {
      const prev = trace[d - 1] as Int32Array;
      const down = k === -d || (k !== d && (prev[offset + k - 1] ?? 0) < (prev[offset + k + 1] ?? 0));
      prevK = down ? k + 1 : k - 1;
    }
    const startX = d === 0 ? 0 : (() => {
      const prev = trace[d - 1] as Int32Array;
      const px = prev[offset + prevK] ?? 0;
      return prevK === k + 1 ? px : px + 1;
    })();
    while (x > startX && y > startX - k) {
      x--;
      y--;
      result.push([a0 + x, b0 + y]);
    }
    if (d > 0) {
      const prev = trace[d - 1] as Int32Array;
      x = prev[offset + prevK] ?? 0;
      y = x - prevK;
    }
  }
  result.reverse();
  return result;
}
