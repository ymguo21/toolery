/**
 * Marks what the last follow-up revision changed in a result: new or
 * rewritten words get the palette's highlight, removed ones a thin bar at
 * their place (hover shows what was removed). The comparison is with the
 * version the revision replaced, not with the first one, so the marks show
 * what this instruction did.
 *
 * `RevisionTracker` says which text the shown version revised; `revisionEdits`
 * compares two texts word by word (Chinese and Japanese character by
 * character); `markEdits` draws the edits over rendered content and
 * `clearMarks` removes them.
 */

import type { ViewSnapshot } from "@toolery/protocol";
import { align, tokenize } from "@toolery/steps-diff";

/** More edits than this between two versions: the revision rewrote everything, nothing is marked. */
const MAX_EDIT_DISTANCE = 400;

export const MARK_CLASS = "tb-rev";
export const REMOVED_CLASS = "tb-rev-del";

/**
 * Remembers, per run, the text of the version a revision replaced. A
 * revision opens a new run while the follow-up message is pending as a
 * revision; an undo makes an earlier run current again, and its marks come
 * back with it; a rerun that starts over clears the conversation and the marks.
 */
export class RevisionTracker {
  private shownRunId: string | null = null;
  private shownText = "";
  private readonly before = new Map<string, string>();

  /**
   * Call on every snapshot with the text the view shows. Returns the text the
   * current version revised when there is something to mark: the run came
   * from a follow-up revision, it ended "done", and the user has not turned
   * marks off. Otherwise null.
   */
  update(snapshot: ViewSnapshot, text: string): string | null {
    const { runId, status } = snapshot.state;
    const followUp = snapshot.followUp;
    if (!followUp || (followUp.turns.length === 0 && followUp.pending === null)) this.before.clear();
    if (runId !== this.shownRunId) {
      const revising = followUp?.pending?.kind === "revision" && followUp.pending.status === "running";
      if (this.shownRunId !== null && revising && !this.before.has(runId)) this.before.set(runId, this.shownText);
      this.shownRunId = runId;
    }
    if (status !== "done") return null;
    this.shownText = text;
    if (snapshot.markRevisions === false) return null;
    const before = this.before.get(runId);
    return before === undefined || before === text ? null : before;
  }

  /** Whether the current run came from a follow-up revision (whether or not it is marked). */
  isRevision(runId: string): boolean {
    return this.before.has(runId);
  }
}

/** A place in the new text: `start`–`end` is new there (empty for a pure removal), `removed` is what the old text had there. */
export interface TextEdit {
  start: number;
  end: number;
  removed: string;
}

/**
 * What changed from `before` to `after`, as ranges of `after`. Null when the
 * texts differ too much to mark anything useful (the revision rewrote it all).
 * Whitespace alone is not a change.
 */
export function revisionEdits(before: string, after: string): TextEdit[] | null {
  const a = tokenize(before);
  const b = tokenize(after);
  const { pairs, coarse } = align(
    a.map((t) => t.text),
    b.map((t) => t.text),
    MAX_EDIT_DISTANCE,
  );
  if (coarse) return null;
  const edits: TextEdit[] = [];
  let ia = 0;
  let ib = 0;
  const gap = (endA: number, endB: number): void => {
    if (ia === endA && ib === endB) return;
    const removed = ia < endA ? before.slice(a[ia]!.start, a[endA - 1]!.end) : "";
    if (ib < endB) edits.push({ start: b[ib]!.start, end: b[endB - 1]!.end, removed });
    else {
      const at = ib > 0 ? b[ib - 1]!.end : 0;
      edits.push({ start: at, end: at, removed });
    }
  };
  for (const [i, j] of pairs) {
    gap(i, j);
    ia = i + 1;
    ib = j + 1;
  }
  gap(a.length, b.length);
  if (edits.length === 0) return edits;
  // Everything changed: marking all of it says nothing.
  const marked = edits.reduce((sum, e) => sum + (e.end - e.start), 0);
  const total = b.length ? b[b.length - 1]!.end - b[0]!.start : 0;
  return total > 0 && marked / total > 0.85 ? null : edits;
}

/** Elements whose text is not part of the readable result (math markup, buttons, marks of our own). */
const SKIP_SELECTOR = `.katex, button, script, style, .${REMOVED_CLASS}`;

/** The text nodes of `root` that hold the readable text, in document order. */
function textNodes(root: Node): Text[] {
  const nodes: Text[] = [];
  const visit = (node: Node): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) nodes.push(child as Text);
      else if (child.nodeType === 1 && !(child as Element).matches(SKIP_SELECTOR)) visit(child);
    }
  };
  visit(root);
  return nodes;
}

/** The readable text of rendered content, as `markEdits` counts it. */
export function readableText(root: Node): string {
  return textNodes(root)
    .map((node) => node.data)
    .join("");
}

/** Removes the marks `markEdits` drew. */
export function clearMarks(root: HTMLElement): void {
  for (const bar of Array.from(root.querySelectorAll(`.${REMOVED_CLASS}`))) bar.remove();
  for (const mark of Array.from(root.querySelectorAll(`mark.${MARK_CLASS}`))) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    mark.remove();
    parent.normalize();
  }
}

/**
 * Draws `edits` (ranges of `readableText(root)`) over the content of `root`:
 * new text in `<mark class="tb-rev">`, a removal as an empty
 * `<span class="tb-rev-del">` whose title is the removed text.
 * `removedLabel` prefixes that title ("Removed: …").
 */
export function markEdits(root: HTMLElement, edits: readonly TextEdit[], removedLabel: string): void {
  clearMarks(root);
  if (edits.length === 0) return;
  const doc = root.ownerDocument;
  // Work from the end so earlier offsets stay valid while nodes are split.
  const nodes = textNodes(root);
  const starts: number[] = [];
  let offset = 0;
  for (const node of nodes) {
    starts.push(offset);
    offset += node.data.length;
  }
  const total = offset;
  const sorted = [...edits].sort((x, y) => y.start - x.start || y.end - x.end);
  for (const edit of sorted) {
    if (edit.start > total) continue;
    if (edit.start === edit.end) {
      if (!edit.removed.trim()) continue;
      const bar = doc.createElement("span");
      bar.className = REMOVED_CLASS;
      bar.title = `${removedLabel}${edit.removed}`;
      bar.setAttribute("role", "img");
      bar.setAttribute("aria-label", bar.title);
      insertAt(nodes, starts, edit.start, bar);
      continue;
    }
    for (let index = nodes.length - 1; index >= 0; index--) {
      const node = nodes[index]!;
      const nodeStart = starts[index]!;
      const nodeEnd = nodeStart + node.data.length;
      const from = Math.max(edit.start, nodeStart);
      const to = Math.min(edit.end, nodeEnd);
      if (from >= to) continue;
      if (!node.data.slice(from - nodeStart, to - nodeStart).trim()) continue;
      let target = node;
      if (to < nodeEnd) target.splitText(to - nodeStart);
      if (from > nodeStart) target = target.splitText(from - nodeStart);
      const mark = doc.createElement("mark");
      mark.className = MARK_CLASS;
      if (edit.removed.trim()) mark.title = `${removedLabel}${edit.removed}`;
      target.parentNode!.insertBefore(mark, target);
      mark.append(target);
    }
  }
}

/** Inserts `element` at text offset `at`, splitting the text node there. */
function insertAt(nodes: Text[], starts: number[], at: number, element: HTMLElement): void {
  for (let index = nodes.length - 1; index >= 0; index--) {
    const start = starts[index]!;
    const node = nodes[index]!;
    if (at < start || at > start + node.data.length) continue;
    if (at === start + node.data.length) node.parentNode!.insertBefore(element, node.nextSibling);
    else if (at === start) node.parentNode!.insertBefore(element, node);
    else node.parentNode!.insertBefore(element, node.splitText(at - start));
    return;
  }
}

/**
 * Marks the edits from `before` to the content of `root`, comparing the
 * readable text of both renderings. `render` draws `before` the way `root`
 * was drawn (into a detached element), so Markdown syntax is not compared.
 */
export function markRevision(root: HTMLElement, before: string | null, render: (text: string, into: HTMLElement) => void, removedLabel: string): void {
  if (before === null) {
    clearMarks(root);
    return;
  }
  const scratch = root.ownerDocument.createElement("div");
  render(before, scratch);
  clearMarks(root);
  const edits = revisionEdits(readableText(scratch), readableText(root));
  if (edits) markEdits(root, edits, removedLabel);
}
