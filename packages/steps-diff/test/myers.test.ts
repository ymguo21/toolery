import { describe, expect, it } from "vitest";
import { align } from "../src/index.ts";

function lcsLength(a: string[], b: string[]): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  return dp[0]![0]!;
}

describe("align", () => {
  it("finds a longest common subsequence", () => {
    let seed = 1;
    const rand = (): number => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    for (let n = 0; n < 300; n++) {
      const a = Array.from({ length: Math.floor(rand() * 12) }, () => "abcd"[Math.floor(rand() * 4)]!);
      const b = Array.from({ length: Math.floor(rand() * 12) }, () => "abcd"[Math.floor(rand() * 4)]!);
      const { pairs, coarse } = align(a, b, 1000);
      expect(coarse).toBe(false);
      expect(pairs.length).toBe(lcsLength(a, b));
      let lastI = -1;
      let lastJ = -1;
      for (const [i, j] of pairs) {
        expect(a[i]).toBe(b[j]);
        expect(i).toBeGreaterThan(lastI);
        expect(j).toBeGreaterThan(lastJ);
        lastI = i;
        lastJ = j;
      }
    }
  });

  it("handles empty inputs", () => {
    expect(align([], [], 10).pairs).toEqual([]);
    expect(align(["a"], [], 10).pairs).toEqual([]);
    expect(align([], ["a"], 10).pairs).toEqual([]);
  });

  it("falls back to prefix and suffix when the edit distance is too large", () => {
    const a = ["k", ...Array.from({ length: 50 }, (_, i) => `a${i}`), "z"];
    const b = ["k", ...Array.from({ length: 50 }, (_, i) => `b${i}`), "z"];
    const result = align(a, b, 10);
    expect(result.coarse).toBe(true);
    expect(result.pairs).toEqual([[0, 0], [51, 51]]);
  });
});
