import { describe, expect, it } from "vitest";
import { computeDiff } from "@toolery/steps-diff";
import { parseExplanation } from "../../views/diff-review/app.ts";
import { carryReview, ReviewSession, type ReviewMemory } from "../../views/diff-review/session.ts";
import { format, stringsFor } from "../../views/diff-review/strings.ts";

const before = "Me and him went. I has went to teh store.";
const after = "He and I went. I have gone to the store.";

describe("ReviewSession", () => {
  it("decides, skips to the next pending change and undoes", () => {
    const diff = computeDiff(before, after);
    const session = new ReviewSession(diff.changes);
    expect(session.changes.length).toBeGreaterThanOrEqual(3);
    session.select(1);
    session.decide("accepted");
    expect(session.current).toBe(2);
    session.decide("rejected", "c0");
    expect(session.decision("c0")).toBe("rejected");
    expect(session.current).toBe(2);
    expect(session.decidedCount).toBe(2);
    expect(session.undo()).toBe(true);
    expect(session.decision("c0")).toBe("pending");
    expect(session.current).toBe(0);
  });

  it("composes with the pending policy", () => {
    const diff = computeDiff(before, after);
    const session = new ReviewSession(diff.changes);
    expect(session.compose(before)).toBe(after);
    expect(session.compose(before, "reject")).toBe(before);
    session.decideAll("rejected");
    expect(session.compose(before)).toBe(before);
    session.decideAll("accepted");
    expect(session.compose(before, "reject")).toBe(after);
  });

  it("does not record no-op steps and clamps selection", () => {
    const session = new ReviewSession(computeDiff("a b", "a c").changes);
    session.decideAll("accepted");
    session.decideAll("accepted");
    expect(session.undo()).toBe(true);
    expect(session.undo()).toBe(false);
    session.select(99);
    expect(session.current).toBe(0);
  });

  it("can keep line-break removals pending", () => {
    const changes = computeDiff("a\nb", "a b").changes;
    expect(new ReviewSession(changes).decision("c0")).toBe("rejected");
    expect(new ReviewSession(changes, false).decision("c0")).toBe("pending");
  });

  it("handles an empty change list", () => {
    const session = new ReviewSession([]);
    session.next();
    session.decide("accepted");
    expect(session.currentChange).toBeUndefined();
    expect(session.compose("same")).toBe("same");
  });
});

describe("helpers", () => {
  it("parses necessity labels", () => {
    expect(parseExplanation("[optional]\nStyle only.")).toEqual({ necessity: "optional", body: "Style only." });
    expect(parseExplanation("[Recommended] Better.")).toEqual({ necessity: "recommended", body: "Better." });
    expect(parseExplanation("No label.")).toEqual({ body: "No label." });
    expect(parseExplanation("[opt")).toEqual({ body: "" });
  });
  it("formats and picks strings", () => {
    expect(format("{a} of {b} {c}", { a: 1, b: 2 })).toBe("1 of 2 {c}");
    expect(stringsFor("zh-TW").accept).toBe("接受");
    expect(stringsFor("fr").accept).toBe("Accept");
    expect(stringsFor(undefined).accept).toBe("Accept");
  });
});

describe("carryReview", () => {
  const original = "Their was five apples. She go to school. I recieve your mesage.";
  const first = computeDiff(original, "There were five apples. She goes to school. I receive your message.");
  const memory = (decisions: Record<string, "accepted" | "rejected" | "pending">, currentId: string | null = null): ReviewMemory => ({
    changes: first.changes,
    decisions,
    currentId,
  });
  const pairs = (changes: readonly { before: string; after: string }[]): string[] => changes.map((c) => `${c.before}→${c.after}`);

  it("is checked against the changes it starts from", () => {
    expect(pairs(first.changes)).toEqual(["Their was→There were", "go→goes", "recieve→receive", "mesage→message"]);
  });

  it("carries each decision to the same change in the new diff, and leaves new or altered changes undecided", () => {
    const next = computeDiff(original, "There were five apples. She went to school. I receive your message.");
    expect(pairs(next.changes)).toEqual(["Their was→There were", "go→went", "recieve→receive", "mesage→message"]);
    const carried = carryReview(memory({ c0: "accepted", c1: "rejected", c2: "rejected", c3: "pending" }), next.changes);
    expect(carried.decisions).toEqual({ [next.changes[0]!.id]: "accepted", [next.changes[2]!.id]: "rejected" });
    // The altered change is the only new one.
    expect(carried.fresh).toEqual([next.changes[1]!.id]);
  });

  it("finds the first change still to decide", () => {
    const session = new ReviewSession(first.changes);
    expect(session.firstPending?.id).toBe("c0");
    session.decide("accepted", "c0");
    session.decide("rejected", "c2");
    expect(session.firstPending?.id).toBe("c1");
    session.decideAll("accepted");
    expect(session.firstPending).toBeUndefined();
  });

  it("matches in document order: a change that moved before one matched earlier is not matched", () => {
    const a = { id: "a1", before: "x", after: "y", beforeStart: 0 };
    const b = { id: "b1", before: "p", after: "q", beforeStart: 5 };
    const previous = { changes: [a, b] as never, decisions: { a1: "accepted" as const, b1: "rejected" as const }, currentId: null };
    const swapped = [
      { id: "n1", before: "p", after: "q", beforeStart: 0 },
      { id: "n2", before: "x", after: "y", beforeStart: 5 },
    ];
    expect(carryReview(previous, swapped as never).decisions).toEqual({ n1: "rejected" });
    const repeated = [
      { id: "n1", before: "x", after: "y", beforeStart: 0 },
      { id: "n2", before: "x", after: "y", beforeStart: 3 },
      { id: "n3", before: "p", after: "q", beforeStart: 5 },
    ];
    expect(carryReview(previous, repeated as never).decisions).toEqual({ n1: "accepted", n3: "rejected" });
  });

  it("keeps the current change where it sensibly can", () => {
    const next = computeDiff(original, "There were five apples. She went to school. I receive your message.");
    expect(carryReview(memory({}, "c2"), next.changes).currentId).toBe(next.changes[2]!.id);
    // The current change was altered: the new change at the same place.
    expect(carryReview(memory({}, "c1"), next.changes).currentId).toBe(next.changes[1]!.id);
    // Gone, and nothing after it: the last change.
    const fewer = computeDiff(original, "There were five apples. She go to school. I recieve your mesage.");
    expect(carryReview(memory({}, "c3"), fewer.changes).currentId).toBe(fewer.changes.at(-1)!.id);
    expect(carryReview(memory({}, null), next.changes).currentId).toBe(next.changes[0]!.id);
    expect(carryReview(memory({}, "c1"), []).currentId).toBeNull();
  });

  it("is applied by the session without an undo step", () => {
    const next = computeDiff(original, "There were five apples. She went to school. I receive your message.");
    const session = new ReviewSession(next.changes);
    const carried = carryReview(memory({ c0: "accepted", c2: "rejected" }, "c2"), next.changes);
    session.adopt(carried.decisions, carried.currentId);
    expect(next.changes.map((c) => session.decision(c.id))).toEqual(["accepted", "pending", "rejected", "pending"]);
    expect(session.currentChange?.id).toBe(next.changes[2]!.id);
    expect(session.canUndo).toBe(false);
  });
});
