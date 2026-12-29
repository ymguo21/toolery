// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { COPIED_FEEDBACK_MS } from "@toolery/view-kit/page";
import { harness, key, snapshot, tick } from "@toolery/view-kit/testing";
import type { FollowUpState } from "@toolery/protocol";
import { parseAnswer, toCsv, toLatex, toMarkdown, toTsv, type Table } from "../lib/table.ts";
import { startTableView } from "../view/app.ts";
import { pairItems, previousCells } from "../view/revision.ts";

let stop: (() => void) | null = null;
let root: HTMLElement;

function mount() {
  root = document.createElement("div");
  document.body.appendChild(root);
  const h = harness();
  stop = startTableView(root, h.view);
  return h;
}

afterEach(() => {
  stop?.();
  stop = null;
  root?.remove();
});

const ANSWER = "| Item | Qty | Price |\n| :--- | ---: | :---: |\n| Apples | 3 | 1,20 € |\n| Pears<br>(Conference) | 12 | 0,95 € |";
const TABLES = parseAnswer(ANSWER, "stop").tables;
/** The props of a finished run. */
const done = (answer: string, extra: object = {}) => ({ ...parseAnswer(answer, "stop"), draft: answer, image: null, ...extra });

const cmd = (id: string): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>(`button[data-command="${id}"]`);
const cells = (selector = "td"): string[] => [...root.querySelectorAll(selector)].map((cell) => cell.textContent ?? "");
/** The formats whose button carries the keys of ⌘C. */
const withKeys = (): (string | null)[] => [...root.querySelectorAll("[data-copy-format]:has(kbd)")].map((b) => b.getAttribute("data-copy-format"));
const marked = (): string[] => [...root.querySelectorAll("mark.tb-rev")].map((m) => m.textContent ?? "");

describe("the table view", () => {
  it("shows the table: header, cells as recognised with their line breaks, alignment and size", () => {
    const h = mount();
    h.push(snapshot({ props: done(ANSWER) }));
    expect(cells("th")).toEqual(["Item", "Qty", "Price"]);
    expect(cells()).toEqual(["Apples", "3", "1,20 €", "Pears\n(Conference)", "12", "0,95 €"]);
    const [item, qty, price] = [...root.querySelectorAll("tbody tr:first-child td")];
    expect([item!.className, qty!.className, price!.className]).toEqual(["tb-align-left", "tb-align-right", "tb-align-center"]);
    expect(root.querySelector(".tb-table-result .tb-pane-title")?.textContent).toBe("Table");
    expect(root.querySelector(".tb-table-result .tb-pill")?.textContent).toBe("2 rows × 3 columns");
    // A wide table scrolls inside its own box.
    expect(root.querySelector(".tb-table-scroll > table.tb-table")).not.toBeNull();
    expect(root.querySelector<HTMLElement>(".tb-status")?.hidden).toBe(true);
    expect(root.querySelector<HTMLElement>(".tb-table-note")?.hidden).toBe(true);
  });

  it("shows rows as the answer streams, after a status line until the first row", () => {
    const h = mount();
    h.push(snapshot({ status: "running", props: { tables: null, note: null, truncated: null, draft: null, image: null } }));
    expect(root.querySelector<HTMLElement>(".tb-status")?.hidden).toBe(false);
    expect(root.querySelector("table")).toBeNull();
    h.push(snapshot({ status: "running", props: { tables: null, draft: "| Item | Qty |\n| --- | -" } }));
    expect(root.querySelector<HTMLElement>(".tb-status")?.hidden).toBe(false);
    h.push(snapshot({ status: "running", props: { tables: null, draft: "| Item | Qty |\n| --- | --- |\n| Apples | 3 |\n| Pe" } }));
    expect(root.querySelector<HTMLElement>(".tb-status")?.hidden).toBe(true);
    expect(cells()).toEqual(["Apples", "3"]);
    // Nothing to copy until the answer is complete.
    expect(cmd("copy")?.disabled).toBe(true);
    h.push(snapshot({ status: "running", props: { tables: null, draft: "| Item | Qty |\n| --- | --- |\n| Apples | 3 |\n| Pears | 12 |\n" } }));
    expect(cells()).toEqual(["Apples", "3", "Pears", "12"]);
    h.push(snapshot({ props: done("| Item | Qty |\n| --- | --- |\n| Apples | 3 |\n| Pears | 12 |") }));
    expect(cmd("copy")?.disabled).toBe(false);
  });

  it("copies every table in the chosen format with ⌘C and the primary command, and in any format from the row", () => {
    const h = mount();
    const two = `${ANSWER}\n\n| a |\n| --- |\n| 1 |`;
    const tables = parseAnswer(two, "stop").tables;
    h.push(snapshot({ props: done(two) }));
    key("c", { mod: true });
    cmd("copy")!.click();
    expect(h.actions("copy").map((m) => m.payload.text)).toEqual([toTsv(tables), toTsv(tables)]);
    expect(h.commands()?.commands.find((c) => c.id === "copy")).toMatchObject({ primary: true, shortcut: { key: "c", mod: true } });

    const button = (format: string) => root.querySelector<HTMLButtonElement>(`.tb-table-formats [data-copy-format="${format}"]`)!;
    expect(root.querySelector(".tb-formats-label")?.textContent).toBe("Copy as");
    for (const format of ["markdown", "csv", "latex", "tsv"]) button(format).click();
    expect(h.actions("copy").slice(2).map((m) => m.payload.text)).toEqual([toMarkdown(tables), toCsv(tables), toLatex(tables), toTsv(tables)]);
    expect([...root.querySelectorAll("[data-copy-format]")].map((b) => b.querySelector(".tb-format-name")?.textContent)).toEqual(["Spreadsheet (TSV)", "Markdown", "CSV", "LaTeX"]);
    expect(withKeys()).toEqual(["tsv"]);
  });

  it("says Copied on the format's button for a moment, also over a snapshot, or that it failed", async () => {
    vi.useFakeTimers();
    try {
      const h = mount();
      h.push(snapshot({ props: done(ANSWER) }));
      const csv = root.querySelector<HTMLButtonElement>('[data-copy-format="csv"]')!;
      csv.click();
      h.answer("action", null);
      await vi.advanceTimersByTimeAsync(0);
      h.push(snapshot({ props: done(ANSWER) }));
      expect(root.querySelector('[data-copy-format="csv"]')).toBe(csv);
      expect(csv.classList.contains("tb-copied")).toBe(true);
      expect(csv.getAttribute("aria-label")).toBe("CSV: Copied");
      expect(csv.textContent).toBe("CSV");
      await vi.advanceTimersByTimeAsync(COPIED_FEEDBACK_MS);
      expect(csv.classList.contains("tb-copied")).toBe(false);
      expect(csv.hasAttribute("aria-label")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("aligns a column of numbers to the right when the answer does not say how, and copies it as it was", () => {
    const h = mount();
    const answer = "| Item | Qty | Id |\n| --- | --- | :--- |\n| Apples | 3 | 1 |\n| Pears | — | 2 |";
    h.push(snapshot({ props: done(answer) }));
    expect([...root.querySelectorAll("tr:first-child > *")].map((cell) => cell.className)).toEqual([
      ...["tb-align-left", "tb-align-right", "tb-align-left"],
      ...["tb-align-left", "tb-align-right", "tb-align-left"],
    ]);
    root.querySelector<HTMLButtonElement>('[data-copy-format="markdown"]')!.click();
    expect(h.actions("copy").at(-1)!.payload.text).toContain("| --- | --- | :--- |");
  });

  it("copies in the format chosen in the tool's settings, and shows its keys on it", () => {
    const h = mount();
    h.push(snapshot({ props: done(ANSWER), paramValues: { copyFormat: "latex" } }));
    key("c", { mod: true });
    expect(h.actions("copy").at(-1)!.payload.text).toBe(toLatex(TABLES));
    expect(withKeys()).toEqual(["latex"]);
    h.push(snapshot({ props: done(ANSWER), paramValues: { copyFormat: "csv" } }));
    key("c", { mod: true });
    expect(h.actions("copy").at(-1)!.payload.text).toBe(toCsv(TABLES));
  });

  it("shows the model's note, and says so when there is no table at all", () => {
    const h = mount();
    h.push(snapshot({ props: done("Die Abbildung enthält keine Tabelle.") }));
    const note = root.querySelector<HTMLElement>(".tb-table-note")!;
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe("Die Abbildung enthält keine Tabelle.");
    expect(root.querySelector("table")).toBeNull();
    expect(root.querySelector<HTMLElement>(".tb-table-result .tb-pill")?.hidden).toBe(true);
    expect(root.querySelector<HTMLElement>(".tb-table-formats")?.hidden).toBe(true);
    expect(h.commands()?.commands.find((c) => c.id === "copy")?.enabled).toBe(false);
    h.push(snapshot({ locale: "zh-Hans", props: { tables: [], note: null, truncated: false, draft: "```\n```" } }));
    expect(note.textContent).toBe("没有找到表格。");
    // A note next to the tables.
    h.push(snapshot({ props: done(`${ANSWER}\n\nAmounts in euros.`) }));
    expect(note.textContent).toBe("Amounts in euros.");
    expect(cells("th")).toEqual(["Item", "Qty", "Price"]);
  });

  it("warns when the answer was cut off, in the interface language", () => {
    const h = mount();
    h.push(snapshot({ props: { ...done(ANSWER), truncated: true } }));
    const warning = root.querySelector<HTMLElement>(".tb-table-warning")!;
    expect(warning.hidden).toBe(false);
    expect(warning.textContent).toBe("The answer reached the model's length limit, so the table may be incomplete.");
    h.push(snapshot({ locale: "zh-Hans", props: { ...done(ANSWER), truncated: true } }));
    expect(warning.textContent).toBe("回答达到了模型的长度上限，表格可能不完整。");
    h.push(snapshot({ props: done(ANSWER) }));
    expect(warning.hidden).toBe(true);
  });

  it("highlights text the model could not read, and explains the mark", () => {
    const h = mount();
    h.push(snapshot({ props: done("| a | b |\n|---|---|\n| 12[?]5 | [?] |") }));
    expect([...root.querySelectorAll(".tb-unreadable")].map((s) => s.textContent)).toEqual(["[?]", "[?]"]);
    expect(cells()).toEqual(["12[?]5", "[?]"]);
    expect(root.querySelector<HTMLElement>(".tb-hint")?.hidden).toBe(false);
    h.push(snapshot({ props: done(ANSWER) }));
    expect(root.querySelector<HTMLElement>(".tb-hint")?.hidden).toBe(true);
  });

  it("asks the host for the screenshot and toggles it from the toolbar", async () => {
    const h = mount();
    const image = { id: "img-1", mime: "image/png", width: 10, height: 10 };
    h.push(snapshot({ props: done(ANSWER, { image }) }));
    expect(h.sent.find((m) => m.type === "image")).toMatchObject({ type: "image", image, maxEdge: 800 });
    h.answer("image", { url: "data:image/png;base64,AAAA" });
    await tick();
    const block = root.querySelector<HTMLElement>(".tb-source-image")!;
    expect(block.hidden).toBe(true);
    cmd("toggle-image")!.click();
    expect(block.hidden).toBe(false);
    expect(block.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    cmd("toggle-image")!.click();
    expect(block.hidden).toBe(true);
  });

  it("declares cancel while running, then retry, copy (primary) and close; Escape closes", () => {
    const h = mount();
    h.push(snapshot({ status: "running", props: { tables: null, draft: "" } }));
    expect(h.commands()?.commands.map((c) => c.id)).toEqual(["cancel", "copy", "close"]);
    h.push(snapshot({ props: done(ANSWER) }));
    const declared = h.commands()!.commands;
    expect(declared.map((c) => c.id)).toEqual(["retry", "copy", "close"]);
    expect(declared.filter((c) => c.toolbar !== false).map((c) => c.id)).toEqual(["copy"]);
    key("Escape");
    expect(h.actions("close")).toHaveLength(1);
  });

  it("marks the cells a follow-up revision changed, honours markRevisions, and goes back on undo", () => {
    const h = mount();
    const conversation: FollowUpState = { placeholder: null, available: true, turns: [], pending: null, undoable: 0 };
    h.push(snapshot({ runId: "run-1", props: done(ANSWER), followUp: conversation }));
    expect(marked()).toEqual([]);
    const pending = { instruction: "add a total row; the second price is 0,59 €", status: "running" as const, kind: "revision" as const };
    const revised = `${ANSWER.replace("0,95 €", "0,59 €")}\n| Total | 15 | |`;
    h.push(snapshot({ runId: "run-2", status: "running", props: { tables: null, draft: revised.slice(0, 40) }, followUp: { ...conversation, pending } }));
    expect(marked()).toEqual([]);
    const turns = [{ kind: "revision" as const, instruction: pending.instruction, note: null }];
    const after = { ...conversation, turns, undoable: 1 };
    h.push(snapshot({ runId: "run-2", props: done(revised), followUp: after }));
    expect(cells()).toEqual(["Apples", "3", "1,20 €", "Pears\n(Conference)", "12", "0,59 €", "Total", "15", ""]);
    // The changed price, and the new row's cells.
    expect(marked()).toEqual(["0,59", "Total", "15"]);
    expect(root.querySelector("tbody tr:nth-child(2) mark")?.getAttribute("title")).toBe("Removed: 0,95");
    // An answer to a question changes no marks.
    h.push(snapshot({ runId: "run-2", props: done(revised), followUp: { ...after, turns: [...turns, { kind: "answer", instruction: "Why?", text: "Because." }] } }));
    expect(marked()).toEqual(["0,59", "Total", "15"]);
    expect(root.querySelector(".tb-thread-answer:not([hidden])")?.textContent?.trim()).toBe("Because.");
    // Turned off in Settings.
    h.push(snapshot({ runId: "run-2", props: done(revised), followUp: after, markRevisions: false }));
    expect(marked()).toEqual([]);
    // Undo: the first version, unmarked.
    h.push(snapshot({ runId: "run-1", props: done(ANSWER), followUp: { ...conversation, turns: [{ ...turns[0]!, undone: true }] } }));
    expect(cells()).toContain("0,95 €");
    expect(marked()).toEqual([]);
  });

  it("marks the cells of a split column, and a cell that was emptied with a bar", () => {
    const h = mount();
    const conversation: FollowUpState = { placeholder: null, available: true, turns: [], pending: null, undoable: 0 };
    const first = "| Name | Age |\n|---|---|\n| Ada Lovelace | 36 |\n| Alan Turing | 41 |";
    h.push(snapshot({ runId: "run-1", props: done(first), followUp: conversation }));
    h.push(snapshot({ runId: "run-2", status: "running", props: { tables: null, draft: "" }, followUp: { ...conversation, pending: { instruction: "split the name", status: "running", kind: "revision" } } }));
    const split = "| First | Last | Age |\n|---|---|---|\n| Ada | Lovelace | 36 |\n| Alan | Turing | |";
    h.push(snapshot({ runId: "run-2", props: done(split), followUp: { ...conversation, turns: [{ kind: "revision", instruction: "split the name", note: null }], undoable: 1 } }));
    // The new column is marked whole; in the renamed one, the removed surname is a bar after the first name.
    expect(marked()).toEqual(["First", "Last", "Lovelace", "Turing"]);
    expect(root.querySelector("tbody tr:nth-child(1) td:nth-child(1) .tb-rev-del")?.getAttribute("title")).toBe("Removed: Lovelace");
    expect(root.querySelector("tbody tr:nth-child(2) td:nth-child(3) .tb-rev-del")?.getAttribute("title")).toBe("Removed: 41");
  });
});

describe("pairing a revision with the version before", () => {
  it("pairs equal items along the longest common sequence, and the rest of each gap in order", () => {
    expect(pairItems(["a", "b", "c"], ["a", "b", "c"])).toEqual([0, 1, 2]);
    expect(pairItems(["a", "b", "c"], ["a", "x", "b", "c"])).toEqual([0, null, 1, 2]);
    expect(pairItems(["a", "b", "c"], ["a", "B", "c"])).toEqual([0, 1, 2]);
    expect(pairItems(["a", "b"], ["x", "y", "a", "b"])).toEqual([null, null, 0, 1]);
    expect(pairItems(["name", "age"], ["first", "last", "age"])).toEqual([0, null, 1]);
    expect(pairItems([], ["a"])).toEqual([null]);
  });

  it("gives each cell its earlier text, or null when it is new", () => {
    const before: Table[] = [{ header: ["a", "b"], rows: [["1", "2"]], align: [null, null] }];
    const after: Table[] = [
      { header: ["a", "c", "b"], rows: [["1", "x", "3"], ["4", "5", "6"]], align: [null, null, null] },
      { header: ["z"], rows: [], align: [null] },
    ];
    expect(previousCells(before, after)).toEqual([
      [
        ["a", null, "b"],
        ["1", null, "2"],
        [null, null, null],
      ],
      [[null]],
    ]);
  });
});
