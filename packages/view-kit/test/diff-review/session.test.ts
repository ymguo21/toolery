import { describe, expect, it } from "vitest";
import { computeDiff } from "@toolery/steps-diff";
import { parseExplanation } from "../../views/diff-review/app.ts";
import { ReviewSession } from "../../views/diff-review/session.ts";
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
