import { describe, expect, it } from "vitest";
import { displayAligns, escapeLatex, formatTables, parseAnswer, toCsv, toLatex, toMarkdown, toTsv, type Table } from "../lib/table.ts";

const simple = "| Item | Qty |\n| --- | ---: |\n| Apples | 3 |\n| Pears | 12 |";
const SIMPLE: Table = { header: ["Item", "Qty"], rows: [["Apples", "3"], ["Pears", "12"]], align: [null, "right"] };

describe("parseAnswer", () => {
  it("reads a GFM pipe table", () => {
    expect(parseAnswer(simple, "stop")).toEqual({ tables: [SIMPLE], note: null, truncated: false });
  });

  it("ignores a code fence around the table", () => {
    expect(parseAnswer("```markdown\n" + simple + "\n```", "stop")).toEqual({ tables: [SIMPLE], note: null, truncated: false });
    expect(parseAnswer("~~~\n" + simple + "\n~~~\n", "stop").tables).toEqual([SIMPLE]);
  });

  it("makes a sentence before or after the table the note", () => {
    expect(parseAnswer(`Here is the table:\n\n${simple}\n\nValues in euros.`, "stop")).toEqual({
      tables: [SIMPLE],
      note: "Here is the table:\nValues in euros.",
      truncated: false,
    });
    // Without a blank line, a line without a pipe still ends the table.
    expect(parseAnswer(`${simple}\nValues in euros.`, "stop")).toMatchObject({ tables: [SIMPLE], note: "Values in euros." });
  });

  it("reads rows without outer pipes", () => {
    expect(parseAnswer("Item | Qty\n--- | ---:\nApples | 3\nPears | 12", "stop").tables).toEqual([SIMPLE]);
  });

  it("pads short rows and cuts long ones to the header's width", () => {
    const { tables } = parseAnswer("| a | b | c |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 | 4 |\n| | 2 |", "stop");
    expect(tables[0]!.rows).toEqual([
      ["1", "", ""],
      ["1", "2", "3"],
      ["", "2", ""],
    ]);
  });

  it("unescapes pipes and turns <br> into line breaks", () => {
    const { tables } = parseAnswer("| Expr | Note |\n|---|---|\n| a \\| b | first<br>second<br/>third <BR /> fourth |", "stop");
    expect(tables[0]!.rows).toEqual([["a | b", "first\nsecond\nthird\nfourth"]]);
  });

  it("reads alignment rows with or without colons and spaces", () => {
    const { tables } = parseAnswer("| a | b | c | d |\n| :--- | :-: | --: | - |\n| 1 | 2 | 3 | 4 |", "stop");
    expect(tables[0]!.align).toEqual(["left", "center", "right", null]);
    expect(parseAnswer("|a|b|\n|: -- :|---|\n|1|2|", "stop").tables[0]!.align).toEqual(["center", null]);
    // An alignment row narrower than the header is padded.
    expect(parseAnswer("| a | b |\n| ---: |\n| 1 | 2 |", "stop").tables[0]!.align).toEqual(["right", null]);
  });

  it("reads several tables, separated by blank lines or not at all", () => {
    const second = "| Name | City |\n| --- | --- |\n| Ana | Porto |";
    const SECOND: Table = { header: ["Name", "City"], rows: [["Ana", "Porto"]], align: [null, null] };
    expect(parseAnswer(`${simple}\n\n${second}`, "stop").tables).toEqual([SIMPLE, SECOND]);
    expect(parseAnswer(`${simple}\n${second}`, "stop").tables).toEqual([SIMPLE, SECOND]);
    expect(parseAnswer(`Table 1\n\n${simple}\n\nTable 2\n\n${second}`, "stop")).toMatchObject({ tables: [SIMPLE, SECOND], note: "Table 1\nTable 2" });
  });

  it("keeps a reply without a table as the note", () => {
    expect(parseAnswer("The image contains no table.", "stop")).toEqual({ tables: [], note: "The image contains no table.", truncated: false });
    expect(parseAnswer("图片中没有表格。\n", "stop")).toEqual({ tables: [], note: "图片中没有表格。", truncated: false });
    // A pipe without an alignment row below it is no table.
    expect(parseAnswer("Use a | b for either.", "stop")).toEqual({ tables: [], note: "Use a | b for either.", truncated: false });
    expect(parseAnswer("", "stop")).toEqual({ tables: [], note: null, truncated: false });
  });

  it("keeps the rows of an answer cut off at the token limit, and says so", () => {
    expect(parseAnswer(`${simple}\n| Plums | 4`, "length")).toEqual({ tables: [SIMPLE], note: null, truncated: true });
    // A last row that is complete is kept.
    expect(parseAnswer(`${simple}\n| Plums | 4 |`, "length").tables[0]!.rows).toHaveLength(3);
    // A finished answer keeps its last row even without a closing pipe.
    expect(parseAnswer(`${simple}\n| Plums | 4`, "stop").tables[0]!.rows).toEqual([...SIMPLE.rows, ["Plums", "4"]]);
  });

  it("shows rows as they stream in, without half-written rows or a header waiting for its alignment row", () => {
    expect(parseAnswer("| Item | Qty |", null)).toEqual({ tables: [], note: null, truncated: false });
    expect(parseAnswer("| Item | Qty |\n| --- | -", null)).toEqual({ tables: [], note: null, truncated: false });
    expect(parseAnswer("| Item | Qty |\n| --- | ---: |\n| Apples | 3 |\n| Pe", null).tables).toEqual([{ ...SIMPLE, rows: [["Apples", "3"]] }]);
    expect(parseAnswer("```markdown\n| Item | Qty |\n", null)).toEqual({ tables: [], note: null, truncated: false });
    expect(parseAnswer("The image has no ta", null)).toEqual({ tables: [], note: null, truncated: false });
  });

  it("accepts CRLF line endings", () => {
    expect(parseAnswer(simple.replace(/\n/g, "\r\n"), "stop").tables).toEqual([SIMPLE]);
  });
});

describe("formats", () => {
  const tricky: Table = {
    header: ["Name", "Note", "Amount"],
    rows: [
      ["Smith, J.", 'says "hi"', "1,250.00"],
      ["a\tb", "two\nlines", "-3 %"],
      ["x | y", "", "$5_000 & #1 {~^\\}"],
    ],
    align: ["left", "center", "right"],
  };

  it("TSV: tabs between cells, cells with a tab, quote or line break quoted as spreadsheets do", () => {
    expect(toTsv([SIMPLE])).toBe("Item\tQty\nApples\t3\nPears\t12");
    expect(toTsv([tricky])).toBe(
      ["Name\tNote\tAmount", 'Smith, J.\t"says ""hi"""\t1,250.00', '"a\tb"\t"two\nlines"\t-3 %', "x | y\t\t$5_000 & #1 {~^\\}"].join("\n"),
    );
  });

  it("CSV: RFC 4180 quoting and CRLF between records", () => {
    expect(toCsv([SIMPLE])).toBe("Item,Qty\r\nApples,3\r\nPears,12");
    expect(toCsv([tricky])).toBe(
      ["Name,Note,Amount", '"Smith, J.","says ""hi""","1,250.00"', 'a\tb,"two\nlines",-3 %', "x | y,,$5_000 & #1 {~^\\}"].join("\r\n"),
    );
  });

  it("Markdown: pipes escaped, line breaks as <br>, the alignment row from align", () => {
    expect(toMarkdown([SIMPLE])).toBe("| Item | Qty |\n| --- | ---: |\n| Apples | 3 |\n| Pears | 12 |");
    expect(toMarkdown([tricky])).toBe(
      [
        "| Name | Note | Amount |",
        "| :--- | :---: | ---: |",
        '| Smith, J. | says "hi" | 1,250.00 |',
        "| a\tb | two<br>lines | -3 % |",
        "| x \\| y |  | $5_000 & #1 {~^\\} |",
      ].join("\n"),
    );
  });

  it("Markdown round-trips through the parser", () => {
    expect(parseAnswer(toMarkdown([tricky, SIMPLE]), "stop").tables).toEqual([tricky, SIMPLE]);
  });

  it("LaTeX: a tabular with the column spec from align, special characters escaped, line breaks as a nested tabular", () => {
    expect(toLatex([SIMPLE])).toBe(["\\begin{tabular}{lr}", "\\hline", "Item & Qty \\\\", "\\hline", "Apples & 3 \\\\", "Pears & 12 \\\\", "\\hline", "\\end{tabular}"].join("\n"));
    const latex = toLatex([tricky]);
    expect(latex.split("\n")[0]).toBe("\\begin{tabular}{lcr}");
    expect(latex).toContain("Smith, J. & says \"hi\" & 1,250.00 \\\\");
    expect(latex).toContain("a\tb & \\begin{tabular}[t]{@{}c@{}}two \\\\ lines\\end{tabular} & -3 \\% \\\\");
    expect(latex).toContain("x | y &  & \\$5\\_000 \\& \\#1 \\{\\textasciitilde{}\\textasciicircum{}\\textbackslash{}\\} \\\\");
    expect(escapeLatex("100% of $x_1")).toBe("100\\% of \\$x\\_1");
  });

  it("joins several tables with a blank line in every format", () => {
    const one: Table = { header: ["a"], rows: [["1"]], align: [null] };
    expect(toTsv([one, one])).toBe("a\n1\n\na\n1");
    expect(toCsv([one, one])).toBe("a\r\n1\r\n\r\na\r\n1");
    expect(toMarkdown([one, one])).toBe("| a |\n| --- |\n| 1 |\n\n| a |\n| --- |\n| 1 |");
    expect(toLatex([one, one]).split("\n\n")).toHaveLength(2);
  });

  it("formatTables picks the format", () => {
    expect(formatTables([SIMPLE], "tsv")).toBe(toTsv([SIMPLE]));
    expect(formatTables([SIMPLE], "csv")).toBe(toCsv([SIMPLE]));
    expect(formatTables([SIMPLE], "markdown")).toBe(toMarkdown([SIMPLE]));
    expect(formatTables([SIMPLE], "latex")).toBe(toLatex([SIMPLE]));
  });
});

describe("displayAligns", () => {
  const column = (values: string[], align: Table["align"][number] = null): Table["align"][number] =>
    displayAligns({ header: ["h"], rows: values.map((value) => [value]), align: [align] })[0]!;

  it("puts numbers on the right, however they are written", () => {
    for (const value of ["3", "-3", "−3.5", "1,204.50", "1 204,50", "1’204", ".5", "$12", "12 €", "+4%", "(1,200)", "¥ 300"]) {
      expect(column([value]), value).toBe("right");
    }
    expect(column(["3", "", "—", "[?]", "12"])).toBe("right");
  });

  it("leaves text, mixed and empty columns, and what the answer aligned itself", () => {
    for (const values of [["a"], ["3", "three"], ["3 kg"], ["v1.2"], ["12[?]5"], ["", "—"], []]) expect(column(values), values.join()).toBeNull();
    expect(column(["3"], "left")).toBe("left");
    expect(column(["3"], "center")).toBe("center");
  });
});
