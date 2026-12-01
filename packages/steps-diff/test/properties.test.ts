import { describe, expect, it } from "vitest";
import { composeText, computeDiff, type Decision, type Decisions, type DiffResult } from "../src/index.ts";

/** Small deterministic PRNG so failures are reproducible. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = [
  "the", "The", "cat", "sat", "on", "mat", "is", "are", "don't", "well-known", "1,000", "3.14",
  "我", "们", "今", "天", "去", "了", "公", "园", "的", "解", "决", "方", "案",
  "私", "は", "東", "京", "へ", "行", "き", "ま", "す", "학생", "입니다",
  ".", ",", "!", "?", "。", "，", "！", "“", "”", "\"", "(", ")", "*", "-", "👍", "👨‍👩‍👧", "🇯🇵", "é", "é",
  " ", " ", " ", "  ", "\n", "\n\n", "\t", "\r\n", "　", " ",
];

function randomText(rand: () => number, maxPieces: number): string {
  const count = Math.floor(rand() * maxPieces);
  let out = "";
  for (let i = 0; i < count; i++) out += PIECES[Math.floor(rand() * PIECES.length)];
  return out;
}

function mutate(rand: () => number, text: string): string {
  const parts = text.split(/(\s+)/);
  const edits = 1 + Math.floor(rand() * 4);
  for (let e = 0; e < edits; e++) {
    const at = Math.floor(rand() * (parts.length + 1));
    const op = rand();
    const piece = PIECES[Math.floor(rand() * PIECES.length)] ?? "x";
    if (op < 0.33) parts.splice(at, 0, piece);
    else if (op < 0.66) parts.splice(at, 1);
    else parts.splice(at, 1, piece);
  }
  return parts.join("");
}

function checkInvariants(before: string, after: string, result: DiffResult, rand: () => number): void {
  const { changes, segments } = result;
  // Offsets are consistent and changes are sorted and disjoint.
  let lastEnd = -1;
  for (const c of changes) {
    expect(before.slice(c.beforeStart, c.beforeEnd)).toBe(c.before);
    expect(after.slice(c.afterStart, c.afterEnd)).toBe(c.after);
    expect(c.beforeStart).toBeGreaterThanOrEqual(lastEnd);
    expect(c.before !== c.after).toBe(true);
    lastEnd = c.beforeEnd;
  }
  // Segments rebuild both texts.
  const byId = new Map(changes.map((c) => [c.id, c]));
  let rebuiltBefore = "";
  let rebuiltAfter = "";
  for (const s of segments) {
    if (s.type === "equal") {
      expect(after.slice(s.afterStart, s.afterStart + s.text.length)).toBe(s.text);
      expect(before.slice(s.beforeStart, s.beforeStart + s.text.length)).toBe(s.text);
      rebuiltBefore += s.text;
      rebuiltAfter += s.text;
    } else {
      const c = byId.get(s.id);
      expect(c).toBeDefined();
      rebuiltBefore += c?.before ?? "";
      rebuiltAfter += c?.after ?? "";
    }
  }
  expect(rebuiltBefore).toBe(before);
  expect(rebuiltAfter).toBe(after);
  // All rejected / all accepted are exact.
  expect(composeText(before, changes, {}, "reject")).toBe(before);
  expect(composeText(before, changes, {}, "accept")).toBe(after);
  const allAccepted: Decisions = Object.fromEntries(changes.map((c) => [c.id, "accepted" as Decision]));
  const allRejected: Decisions = Object.fromEntries(changes.map((c) => [c.id, "rejected" as Decision]));
  expect(composeText(before, changes, allAccepted, "reject")).toBe(after);
  expect(composeText(before, changes, allRejected, "accept")).toBe(before);
  // Any mix is made of unchanged text plus, per change, its before or its after.
  for (let round = 0; round < 4; round++) {
    const decisions: Decisions = {};
    let expected = "";
    let pos = 0;
    for (const c of changes) {
      const r = rand();
      const decision: Decision = r < 0.4 ? "accepted" : r < 0.8 ? "rejected" : "pending";
      decisions[c.id] = decision;
      expected += before.slice(pos, c.beforeStart) + (decision === "rejected" ? c.before : c.after);
      pos = c.beforeEnd;
    }
    expected += before.slice(pos);
    expect(composeText(before, changes, decisions, "accept")).toBe(expected);
  }
  expect(result.identical).toBe(before === after);
  expect(result.changeRatio).toBeGreaterThanOrEqual(0);
  expect(result.changeRatio).toBeLessThanOrEqual(1);
}

describe("decision properties", () => {
  it("hold for random text pairs", () => {
    const rand = rng(20261129);
    for (let n = 0; n < 400; n++) {
      const before = randomText(rand, 40);
      const after = rand() < 0.7 ? mutate(rand, before) : randomText(rand, 40);
      checkInvariants(before, after, computeDiff(before, after), rand);
    }
  });

  it("hold for hand-written pairs", () => {
    const rand = rng(7);
    const pairs: Array<[string, string]> = [
      ["", ""],
      ["", "Hello."],
      ["Hello.", ""],
      ["   ", "\n"],
      ["a\r\nb\r\n", "a\nb\n"],
      ["Line one\nline two\n\n- item\n- itme\n", "Line one\nLine two\n\n- item\n- item\n"],
      ["你好,世界!\n第二行", "你好，世界！\n第二行。"],
      ["👨‍👩‍👧 family", "👨‍👩‍👧 families"],
      ["éte", "été"],
      ["x".repeat(500), "y".repeat(500)],
      ["word ".repeat(200), "word ".repeat(199) + "words "],
    ];
    for (const [before, after] of pairs) checkInvariants(before, after, computeDiff(before, after), rand);
  });

  it("never splits a surrogate pair", () => {
    const result = computeDiff("ok 😀 yes", "ok 😃 yes");
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]?.before).toBe("😀");
    expect(result.changes[0]?.after).toBe("😃");
  });
});
