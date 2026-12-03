/**
 * Which cell of a revised table was which cell before, so the view can mark
 * what a follow-up revision changed.
 *
 * Tables are paired by position. Within a table, columns are paired by their
 * header text and rows by their whole content, keeping the longest common
 * sequence; the columns or rows left over between two pairs are paired in
 * order, so an edited cell is compared with the cell it replaced. A column or
 * row with no partner is new.
 */

import type { Table } from "../lib/table.ts";

/**
 * For each item of `after`, the index of its partner in `before`, or null
 * when it is new: equal items along the longest common subsequence, then the
 * items in each gap between them in order.
 */
export function pairItems(before: readonly string[], after: readonly string[]): (number | null)[] {
  const n = before.length;
  const m = after.length;
  // lengths[i][j]: the longest common subsequence of before[i..] and after[j..].
  const lengths: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lengths[i]![j] = before[i] === after[j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
    }
  }
  const pairs: (number | null)[] = new Array<number | null>(m).fill(null);
  let gapI = 0;
  let gapJ = 0;
  const closeGap = (endI: number, endJ: number): void => {
    for (let k = 0; gapI + k < endI && gapJ + k < endJ; k++) pairs[gapJ + k] = gapI + k;
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      closeGap(i, j);
      pairs[j] = i;
      i++;
      j++;
      gapI = i;
      gapJ = j;
    } else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) i++;
    else j++;
  }
  closeGap(n, m);
  return pairs;
}

/**
 * The earlier text of every cell of `after`, by table, row (the header
 * first) and column: a string, or null for a cell that is new.
 */
export function previousCells(before: readonly Table[], after: readonly Table[]): (string | null)[][][] {
  return after.map((table, t) => {
    const old = before[t];
    const rows = [table.header, ...table.rows];
    if (!old) return rows.map((row) => row.map(() => null));
    const columns = pairItems(old.header, table.header);
    const oldRows = [old.header, ...old.rows];
    const key = (row: readonly string[]): string => row.join("\u0000");
    // The header row is always the header row; body rows are paired among themselves.
    const bodyPairs = pairItems(old.rows.map(key), table.rows.map(key));
    const rowPairs = [0, ...bodyPairs.map((index) => (index === null ? null : index + 1))];
    return rows.map((row, r) =>
      row.map((_, c) => {
        const oldRow = rowPairs[r];
        const oldColumn = columns[c];
        return oldRow === null || oldRow === undefined || oldColumn === null || oldColumn === undefined ? null : (oldRows[oldRow]![oldColumn] ?? null);
      }),
    );
  });
}
