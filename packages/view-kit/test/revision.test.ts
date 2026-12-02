import { afterEach, describe, expect, it } from "vitest";
import type { FollowUpState } from "@toolery/protocol";
import { clearMarks, markEdits, readableText, revisionEdits, RevisionTracker } from "../src/revision.ts";
import { harness, snapshot } from "../src/testing.ts";
import { startMarkdownView } from "../views/markdown/app.ts";

const conversation = (change: Partial<FollowUpState> = {}): FollowUpState => ({
  placeholder: null,
  available: true,
  turns: [],
  pending: null,
  undoable: 0,
  ...change,
});
const revising = conversation({ pending: { instruction: "shorter", status: "running", kind: "revision" } });
const revised = conversation({ turns: [{ kind: "revision", instruction: "shorter", note: null }], undoable: 1 });

describe("revisionEdits", () => {
  it("returns new and rewritten words as ranges of the new text, with what they replaced", () => {
    const after = "The quick red fox jumps.";
    const edits = revisionEdits("The quick brown fox jumps over.", after)!;
    expect(edits.map((e) => [after.slice(e.start, e.end), e.removed])).toEqual([
      ["red", "brown"],
      ["", "over"],
    ]);
  });

  it("compares Chinese character by character and ignores whitespace", () => {
    const after = "今天天气很好。";
    const edits = revisionEdits("今天天气不错。", after)!;
    expect(edits.map((e) => after.slice(e.start, e.end))).toEqual(["很好"]);
    expect(revisionEdits("a  b\nc", "a b c")).toEqual([]);
  });

  it("gives up when the revision rewrote everything", () => {
    expect(revisionEdits("one two three", "alpha beta gamma")).toBeNull();
  });
});

describe("markEdits", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("wraps new text across elements, puts a bar where text was removed, and clears again", () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>The <strong>quick red</strong> fox jumps.</p>";
    const text = readableText(root);
    const edits = revisionEdits("The quick brown fox jumps over.", text)!;
    markEdits(root, edits, "Removed: ");
    expect([...root.querySelectorAll("mark.tb-rev")].map((m) => [m.textContent, m.getAttribute("title")])).toEqual([["red", "Removed: brown"]]);
    expect(root.querySelector("strong mark")).not.toBeNull();
    const bar = root.querySelector(".tb-rev-del")!;
    expect(bar.getAttribute("title")).toBe("Removed: over");
    expect(readableText(root)).toBe(text);
    clearMarks(root);
    expect(root.innerHTML).toBe("<p>The <strong>quick red</strong> fox jumps.</p>");
  });

  it("does not count math markup or buttons as text", () => {
    const root = document.createElement("div");
    root.innerHTML = '<p>Let <span class="katex">x^2 x²</span> grow</p><button>Copy</button>';
    expect(readableText(root)).toBe("Let  grow");
  });
});

describe("RevisionTracker", () => {
  it("knows what a revision replaced, brings it back on undo, and forgets it on a rerun", () => {
    const tracker = new RevisionTracker();
    expect(tracker.update(snapshot({ runId: "run-1", followUp: conversation() }), "first")).toBeNull();
    // The revision opens run-2 while the message is pending as a revision.
    expect(tracker.update(snapshot({ runId: "run-2", status: "running", followUp: revising }), "fir")).toBeNull();
    expect(tracker.update(snapshot({ runId: "run-2", followUp: revised }), "second")).toBe("first");
    expect(tracker.update(snapshot({ runId: "run-2", followUp: revised, markRevisions: false }), "second")).toBeNull();
    // Undo: back to run-1, which was no revision.
    expect(tracker.update(snapshot({ runId: "run-1", followUp: conversation({ turns: revised.turns }) }), "first")).toBeNull();
    expect(tracker.update(snapshot({ runId: "run-2", followUp: revised }), "second")).toBe("first");
    // A rerun that starts over clears the conversation.
    expect(tracker.update(snapshot({ runId: "run-3", followUp: conversation() }), "third")).toBeNull();
    expect(tracker.isRevision("run-2")).toBe(false);
  });

  it("ignores runs that are not revisions (an answer, a plain rerun)", () => {
    const tracker = new RevisionTracker();
    tracker.update(snapshot({ runId: "run-1", followUp: conversation() }), "first");
    expect(tracker.update(snapshot({ runId: "run-2", followUp: conversation({ turns: [{ kind: "answer", instruction: "why", text: "because" }] }) }), "other")).toBeNull();
  });
});

describe("core/markdown marks a revision", () => {
  it("marks what the follow-up changed once it is done, and not with marks turned off", () => {
    const root = document.createElement("div");
    document.body.append(root);
    const h = harness();
    const stop = startMarkdownView(root, h.view, { mac: true });
    h.push(snapshot({ runId: "run-1", props: { text: "The quick brown fox." }, followUp: conversation() }));
    expect(root.querySelector("mark.tb-rev")).toBeNull();
    h.push(snapshot({ runId: "run-2", status: "running", props: { text: "The quick" }, followUp: revising }));
    expect(root.querySelector("mark.tb-rev")).toBeNull();
    h.push(snapshot({ runId: "run-2", props: { text: "The quick **red** fox." }, followUp: revised }));
    expect([...root.querySelectorAll("mark.tb-rev")].map((m) => m.textContent)).toEqual(["red"]);
    h.push(snapshot({ runId: "run-2", props: { text: "The quick **red** fox." }, followUp: revised, markRevisions: false }));
    expect(root.querySelector("mark.tb-rev")).toBeNull();
    stop();
    root.remove();
  });
});
