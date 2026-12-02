import { TUNING, composeText, type Decision, type Decisions, type ReviewChange } from "@toolery/steps-diff";

/** What a review had decided, to carry over to a new diff of the same original text. */
export interface ReviewMemory {
  changes: readonly ReviewChange[];
  decisions: Decisions;
  /** The change the user was on, or null. */
  currentId: string | null;
}

/**
 * Carries a review's decisions over to a new diff of the same original text
 * (a revision, an undo or a rerun): a change of the new diff gets the
 * decision of the same change in the old one, the same removed and inserted
 * text, matched in document order (each old change used at most once, and
 * never before one matched earlier). New or altered changes are not in the
 * result, so they stay undecided. The current change is the matched one if
 * the user's change matched, otherwise the first new change at or after the
 * place it was (offsets in the original text compare between the two diffs),
 * otherwise the last; null without changes. `fresh` lists the changes that
 * were not in the old diff.
 */
export function carryReview(
  previous: ReviewMemory,
  changes: readonly ReviewChange[],
): { decisions: Decisions; currentId: string | null; fresh: string[] } {
  const decisions: Decisions = {};
  const matched = new Map<string, string>();
  let from = 0;
  for (const change of changes) {
    for (let index = from; index < previous.changes.length; index++) {
      const old = previous.changes[index]!;
      if (old.before !== change.before || old.after !== change.after) continue;
      matched.set(old.id, change.id);
      const decision = previous.decisions[old.id];
      if (decision && decision !== "pending") decisions[change.id] = decision;
      from = index + 1;
      break;
    }
  }
  const was = previous.changes.find((change) => change.id === previous.currentId);
  let currentId: string | null = was ? (matched.get(was.id) ?? null) : null;
  if (currentId === null && changes.length > 0) {
    currentId = (was ? changes.find((change) => change.beforeStart >= was.beforeStart) : undefined)?.id ?? (was ? changes[changes.length - 1]!.id : changes[0]!.id);
  }
  const kept = new Set(matched.values());
  const fresh = changes.filter((change) => !kept.has(change.id)).map((change) => change.id);
  return { decisions, currentId, fresh };
}

interface HistoryEntry {
  previous: Array<[string, Decision]>;
  current: number;
}

/**
 * Review state for one diff: a decision per change, the current change and an
 * undo history. No DOM; the view renders from it.
 */
export class ReviewSession {
  readonly changes: readonly ReviewChange[];
  private readonly decisionMap = new Map<string, Decision>();
  /** Ids rejected automatically when the session started (line-break removals). */
  readonly autoRejected: ReadonlySet<string>;
  private history: HistoryEntry[] = [];
  current = 0;

  constructor(changes: readonly ReviewChange[], rejectLineBreakRemoval: boolean = TUNING.REJECT_LINE_BREAK_REMOVAL_BY_DEFAULT) {
    this.changes = changes;
    const auto = new Set<string>();
    for (const change of changes) {
      const decision: Decision = rejectLineBreakRemoval && change.removesLineBreak ? "rejected" : "pending";
      if (decision === "rejected") auto.add(change.id);
      this.decisionMap.set(change.id, decision);
    }
    this.autoRejected = auto;
  }

  decision(id: string): Decision {
    return this.decisionMap.get(id) ?? "pending";
  }

  get decisions(): Decisions {
    return Object.fromEntries(this.decisionMap);
  }

  get currentChange(): ReviewChange | undefined {
    return this.changes[this.current];
  }

  /** Number of changes that are no longer pending. */
  get decidedCount(): number {
    let count = 0;
    for (const decision of this.decisionMap.values()) if (decision !== "pending") count++;
    return count;
  }

  /** The first change still to decide, in document order. */
  get firstPending(): ReviewChange | undefined {
    return this.changes.find((change) => this.decision(change.id) === "pending");
  }

  get canUndo(): boolean {
    return this.history.length > 0;
  }

  select(index: number): void {
    if (this.changes.length === 0) return;
    this.current = Math.max(0, Math.min(this.changes.length - 1, index));
  }

  selectId(id: string): void {
    const index = this.changes.findIndex((change) => change.id === id);
    if (index >= 0) this.current = index;
  }

  next(): void {
    this.select(this.current + 1);
  }

  previous(): void {
    this.select(this.current - 1);
  }

  /** Decides the current change (or `id`) and moves on to the next pending change, if any. */
  decide(decision: Exclude<Decision, "pending">, id?: string): void {
    const change = id ? this.changes.find((c) => c.id === id) : this.currentChange;
    if (!change) return;
    if (id) this.selectId(id);
    this.apply([[change.id, decision]]);
    this.moveToNextPending();
  }

  /** Sets every change to `decision` as one undoable step. */
  decideAll(decision: Exclude<Decision, "pending">): void {
    const updates = this.changes.filter((c) => this.decision(c.id) !== decision).map((c): [string, Decision] => [c.id, decision]);
    this.apply(updates);
  }

  /** Takes decisions carried over from an earlier diff (see `carryReview`), with no undo step. */
  adopt(decisions: Decisions, currentId: string | null): void {
    for (const change of this.changes) {
      const decision = decisions[change.id];
      if (decision) this.decisionMap.set(change.id, decision);
    }
    if (currentId !== null) this.selectId(currentId);
  }

  /** What to carry over to a new diff. */
  memory(): ReviewMemory {
    return { changes: this.changes, decisions: this.decisions, currentId: this.currentChange?.id ?? null };
  }

  /** Reverts the last decision step and returns to the change it was made on. */
  undo(): boolean {
    const entry = this.history.pop();
    if (!entry) return false;
    for (const [id, decision] of entry.previous) this.decisionMap.set(id, decision);
    this.current = entry.current;
    return true;
  }

  /** The final text; undecided changes count as accepted unless `pending` says otherwise. */
  compose(original: string, pending: "accept" | "reject" = "accept"): string {
    return composeText(original, this.changes, this.decisions, pending);
  }

  private apply(updates: Array<[string, Decision]>): void {
    const previous: Array<[string, Decision]> = [];
    for (const [id, decision] of updates) {
      const before = this.decision(id);
      if (before === decision) continue;
      previous.push([id, before]);
      this.decisionMap.set(id, decision);
    }
    if (previous.length) this.history.push({ previous, current: this.current });
  }

  private moveToNextPending(): void {
    const n = this.changes.length;
    for (let step = 1; step <= n; step++) {
      const index = (this.current + step) % n;
      const change = this.changes[index];
      if (change && this.decision(change.id) === "pending") {
        this.current = index;
        return;
      }
    }
  }
}
