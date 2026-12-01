import type { Decision, ReviewChange } from "./types.ts";

/** How changes the user has not decided on are treated when composing. */
export type PendingPolicy = "accept" | "reject";

/** Decisions keyed by change id; missing ids count as "pending". */
export type Decisions = { [changeId: string]: Decision };

/** True when the change's revised text goes into the result. */
export function isApplied(change: ReviewChange, decisions: Decisions, pending: PendingPolicy): boolean {
  const decision = decisions[change.id] ?? "pending";
  return decision === "accepted" || (decision === "pending" && pending === "accept");
}

/**
 * Builds the final text from the original and a set of decisions.
 * All rejected gives back `original` exactly; all accepted gives the revised
 * text exactly, whitespace and line breaks included, because every change
 * carries its own whitespace and changes never overlap.
 *
 * `changes` must come from a diff of this same `original`.
 */
export function composeText(
  original: string,
  changes: readonly ReviewChange[],
  decisions: Decisions,
  pending: PendingPolicy = "accept",
): string {
  let out = "";
  let pos = 0;
  for (const change of changes) {
    out += original.slice(pos, change.beforeStart);
    out += isApplied(change, decisions, pending) ? change.after : change.before;
    pos = change.beforeEnd;
  }
  return out + original.slice(pos);
}

/**
 * The changes that end up applied, for hosts that apply them one by one to a
 * rich-text copy of the original (in descending `beforeStart` order).
 */
export function appliedChanges(
  changes: readonly ReviewChange[],
  decisions: Decisions,
  pending: PendingPolicy = "accept",
): ReviewChange[] {
  return changes.filter((change) => isApplied(change, decisions, pending));
}
