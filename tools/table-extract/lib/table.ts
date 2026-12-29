/**
 * Tables: reading the model's answer, and writing tables in the formats the
 * user copies. Shared by the `parse` step and the view, which also parses
 * the answer while it streams. Pure functions on the ECMAScript standard
 * library only, so the step runs in JavaScriptCore.
 *
 * The model answers with GitHub-flavoured Markdown pipe tables. Cell text is
 * kept as plain text: `\|` becomes `|` and `<br>` a line break ("\n").
 */

export type Align = "left" | "center" | "right" | null;

/** A type rather than an interface, so a table is a JSON value for step outputs and props. */
export type Table = {
  header: string[];
  /** Every row has as many cells as `header`. */
  rows: string[][];
  /** One entry per column. */
  align: Align[];
};

export type ParsedAnswer = {
  tables: Table[];
  /** The text around the tables (or the whole reply when there is no table), or null when there is none. */
  note: string | null;
  /** The answer was cut off at the token limit: the last table may be incomplete. */
  truncated: boolean;
};

export type CopyFormat = "tsv" | "markdown" | "csv" | "latex";

export const COPY_FORMATS: readonly CopyFormat[] = ["tsv", "markdown", "csv", "latex"];

// ───────────────────────────── parsing ─────────────────────────────

const FENCE = /^\s{0,3}(?:`{3,}|~{3,})[^`]*$/;
const DELIMITER_CELL = /^:?-+:?$/;
const LINE_BREAK = /<br\s*\/?>/gi;

/** Whether a line has a `|` that is not escaped, so it can be a table row. */
function hasPipe(line: string): boolean {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === "|") return true;
  }
  return false;
}

/** The raw cells of a row: split at unescaped pipes, without the outer pipes, trimmed. */
function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "\\" && line[i + 1] === "|") {
      cell += "\\|";
      i++;
    } else if (c === "|") {
      cells.push(cell);
      cell = "";
    } else cell += c;
  }
  cells.push(cell);
  const trimmed = line.trim();
  if (trimmed.startsWith("|")) cells.shift();
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|") && cells.length > 0) cells.pop();
  return cells.map((text) => text.trim());
}

/** A cell's text as the user sees it: `\|` as `|`, `<br>` as a line break. */
function cellText(raw: string): string {
  return raw
    .replace(/\\\|/g, "|")
    .replace(LINE_BREAK, "\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n");
}

function delimiterAligns(line: string): Align[] | null {
  if (!hasPipe(line)) return null;
  const cells = splitRow(line);
  if (cells.length === 0 || !cells.every((cell) => DELIMITER_CELL.test(cell.replace(/\s+/g, "")))) return null;
  return cells.map((cell) => {
    const c = cell.replace(/\s+/g, "");
    const left = c.startsWith(":");
    const right = c.endsWith(":");
    return left && right ? "center" : right ? "right" : left ? "left" : null;
  });
}

/** `cells` padded with empty cells, or cut, to `width`. */
function fit<T>(cells: T[], width: number, empty: T): T[] {
  return cells.length >= width ? cells.slice(0, width) : [...cells, ...Array<T>(width - cells.length).fill(empty)];
}

/**
 * Whether the last line of `text` may be unfinished: the text is still
 * streaming or was cut off, the line has no line break after it and does
 * not end with a closing pipe.
 */
function lastLineUnfinished(text: string): boolean {
  if (text.endsWith("\n")) return false;
  const last = text.slice(text.lastIndexOf("\n") + 1).trimEnd();
  return !(last.endsWith("|") && !last.endsWith("\\|"));
}

/**
 * Reads the model's answer.
 *
 * - Code fence lines are dropped; their content counts like any other line.
 * - A table is a row (a line with an unescaped `|`; outer pipes optional)
 *   followed by an alignment row (`---`, `:--`, `--:`, `:-:` per cell). Its
 *   body is the rows that follow, up to the first line without a pipe (a
 *   blank line, a sentence) or the next header and alignment row. Rows are
 *   padded or cut to the header's width.
 * - Every other non-blank line belongs to the note, in order, joined by line breaks.
 *
 * `finishReason` is that of the AI step: null while the answer is still
 * streaming. While streaming or after a cut-off ("length") an unfinished last
 * line is left out, so a half-written row does not show, and so is a last
 * row still waiting for its alignment row; "length" also sets `truncated`.
 */
export function parseAnswer(answer: string, finishReason: string | null): ParsedAnswer {
  let text = answer.replace(/\r\n?/g, "\n");
  const partial = finishReason === null || finishReason === "length";
  if (partial && lastLineUnfinished(text)) text = text.slice(0, text.lastIndexOf("\n") + 1);
  const lines = text.split("\n").filter((line) => !FENCE.test(line));

  const tables: Table[] = [];
  const note: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const aligns = hasPipe(line) && i + 1 < lines.length ? delimiterAligns(lines[i + 1]!) : null;
    if (!aligns) {
      // While streaming, a row at the end may be a header whose alignment row has not arrived yet.
      const waiting = partial && hasPipe(line) && lines.slice(i + 1).every((rest) => rest.trim() === "");
      if (line.trim() !== "" && !waiting) note.push(line.trim());
      i++;
      continue;
    }
    const header = splitRow(line).map(cellText);
    const width = header.length;
    const rows: string[][] = [];
    i += 2;
    while (i < lines.length && hasPipe(lines[i]!)) {
      // A row followed by an alignment row starts the next table.
      if (i + 1 < lines.length && delimiterAligns(lines[i + 1]!)) break;
      rows.push(fit(splitRow(lines[i]!).map(cellText), width, ""));
      i++;
    }
    tables.push({ header, rows, align: fit(aligns, width, null) });
  }
  return { tables, note: note.length ? note.join("\n") : null, truncated: finishReason === "length" };
}

// ───────────────────────────── display ─────────────────────────────

/** A number as tables print it: a sign or brackets, a currency sign, separators, a percent sign. */
const NUMBER = /^\(?[+\-−±]?\s*\p{Sc}?\s*[+\-−]?\s*\.?\d[\d.,'’\s]*(?:[%‰]|\p{Sc})?\)?$/u;
/** What stands in a cell without a value: a dash, or the mark for unreadable text. */
const NO_VALUE = /^(?:[-–—−/]|\[\?\])?$/;

/**
 * How to align the columns on screen: as the answer says, and a column it
 * says nothing about to the right when all its values are numbers. Only for
 * display; what is copied keeps the alignment of the answer.
 */
export function displayAligns(table: Table): Align[] {
  return table.align.map((align, column) => {
    if (align !== null) return align;
    const values = table.rows.map((row) => (row[column] ?? "").trim()).filter((value) => !NO_VALUE.test(value));
    return values.length > 0 && values.every((value) => NUMBER.test(value)) ? "right" : null;
  });
}

// ───────────────────────────── formats ─────────────────────────────

/** All rows of a table, the header first. */
function allRows(table: Table): string[][] {
  return [table.header, ...table.rows];
}

/**
 * Tab-separated values, as spreadsheets put them on the clipboard: tabs
 * between cells, a line break between rows. A cell that contains a tab, a
 * double quote or a line break is put in double quotes, with its double
 * quotes doubled, as Numbers, Excel and Google Sheets read it.
 */
export function toTsv(tables: readonly Table[]): string {
  const cell = (text: string): string => (/[\t"\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  return tables.map((table) => allRows(table).map((row) => row.map(cell).join("\t")).join("\n")).join("\n\n");
}

/**
 * Comma-separated values (RFC 4180): records end with CRLF; a field that
 * contains a comma, a double quote or a line break is quoted, with its
 * double quotes doubled. Line breaks inside a field are kept as they are.
 */
export function toCsv(tables: readonly Table[]): string {
  const field = (text: string): string => (/[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  return tables.map((table) => allRows(table).map((row) => row.map(field).join(",")).join("\r\n")).join("\r\n\r\n");
}

/** A GitHub-flavoured Markdown pipe table: `|` escaped, line breaks as `<br>`, the alignment row from `align`. */
export function toMarkdown(tables: readonly Table[]): string {
  const cell = (text: string): string => text.replace(/\|/g, "\\|").replace(/\n/g, "<br>");
  const row = (cells: string[]): string => `| ${cells.map(cell).join(" | ")} |`;
  const rule = (align: Align): string => (align === "center" ? ":---:" : align === "right" ? "---:" : align === "left" ? ":---" : "---");
  return tables.map((table) => [row(table.header), `| ${table.align.map(rule).join(" | ")} |`, ...table.rows.map(row)].join("\n")).join("\n\n");
}

const LATEX_SPECIALS: { [char: string]: string } = {
  "\\": "\\textbackslash{}",
  "&": "\\&",
  "%": "\\%",
  $: "\\$",
  "#": "\\#",
  _: "\\_",
  "{": "\\{",
  "}": "\\}",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

/** Text with LaTeX's special characters escaped. */
export function escapeLatex(text: string): string {
  return text.replace(/[\\&%$#_{}~^]/g, (c) => LATEX_SPECIALS[c]!);
}

/**
 * A LaTeX `tabular` per table, with a column spec from `align` (`l` when
 * none), a rule above and below the header and at the end. A cell with line
 * breaks becomes a one-column `tabular` of its lines, aligned like its
 * column, which needs no package and works in any column type.
 */
export function toLatex(tables: readonly Table[]): string {
  const letter = (align: Align): string => (align === "center" ? "c" : align === "right" ? "r" : "l");
  return tables
    .map((table) => {
      const cell = (text: string, column: number): string => {
        const lines = text.split("\n").map(escapeLatex);
        return lines.length === 1 ? lines[0]! : `\\begin{tabular}[t]{@{}${letter(table.align[column] ?? null)}@{}}${lines.join(" \\\\ ")}\\end{tabular}`;
      };
      const row = (cells: string[]): string => `${cells.map(cell).join(" & ")} \\\\`;
      return [
        `\\begin{tabular}{${table.align.map(letter).join("")}}`,
        "\\hline",
        row(table.header),
        "\\hline",
        ...table.rows.map(row),
        "\\hline",
        "\\end{tabular}",
      ].join("\n");
    })
    .join("\n\n");
}

/** The tables in one of the copy formats. */
export function formatTables(tables: readonly Table[], format: CopyFormat): string {
  switch (format) {
    case "tsv":
      return toTsv(tables);
    case "csv":
      return toCsv(tables);
    case "markdown":
      return toMarkdown(tables);
    case "latex":
      return toLatex(tables);
  }
}
