import { TUNING, composeText, type Decision, type Decisions, type ReviewChange } from "@toolery/steps-diff";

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
