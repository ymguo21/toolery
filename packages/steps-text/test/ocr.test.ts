import { describe, expect, it } from "vitest";
import {
  decideRow,
  groupBands,
  groupRows,
  isLongRow,
  linesToRows,
  measureSection,
  mergeOcrLines,
  mergeSection,
  splitColumns,
  type Row,
} from "../src/index.ts";
import { ocr } from "./helpers.ts";

const W = 600;
function row(text: string, x: number, y: number, w: number, h = 14): Row {
  return { text, x: x / W, y: y / W, width: w / W, height: h / W };
}

describe("row grouping", () => {
  it("drops empty lines and invalid boxes", () => {
    const rows = linesToRows([
      { text: "  ", box: { x: 0, y: 0, width: 0.1, height: 0.02 }, confidence: 1 },
      { text: "ok", box: { x: 0, y: 0, width: 0.1, height: 0 }, confidence: 1 },
      { text: "kept", box: { x: 0, y: 0.1, width: 0.1, height: 0.02 }, confidence: 1 },
    ]);
    expect(rows.map((r) => r.text)).toEqual(["kept"]);
  });

  it("puts overlapping boxes on one row, left to right", () => {
    const rows = groupRows([row("Chen", 70, 21, 30), row("Name:", 20, 20, 35)]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.text).toBe("Name: Chen");
  });

  it("joins CJK pieces on one row without a space", () => {
    const rows = groupRows([row("中文", 20, 20, 28), row("文本", 60, 20, 28)]);
    expect(rows[0]?.text).toBe("中文文本");
  });

  it("keeps boxes that barely touch on separate rows", () => {
    const rows = groupRows([row("one", 20, 20, 30), row("two", 20, 32, 30)]);
    expect(rows).toHaveLength(2);
  });

  it("starts a new band after a gap of more than 1.45 line heights", () => {
    const bands = groupBands([row("a", 20, 20, 10), row("b", 20, 38, 10), row("c", 20, 80, 10)]);
    expect(bands.map((band) => band.map((r) => r.text))).toEqual([["a", "b"], ["c"]]);
  });

  it("splits two columns only when no row crosses the centre", () => {
    expect(splitColumns([row("left", 20, 20, 200), row("right", 320, 20, 200)])).toHaveLength(2);
    expect(splitColumns([row("wide title across", 100, 0, 400), row("left", 20, 20, 200), row("right", 320, 20, 200)])).toHaveLength(1);
    expect(splitColumns([row("only right", 320, 20, 200)])).toHaveLength(1);
  });
});

describe("long rows", () => {
  it("compares the free space with the next first word plus three characters", () => {
    const metrics = { right: 300 / W };
    const previous = row("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 20, 20, 266); // 38 chars of 7pt, ends at 286: 2 chars free
    expect(isLongRow(previous, row("ab cd", 20, 38, 35), metrics)).toBe(true); // 2 < 2 + 3
    expect(isLongRow(row("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 20, 20, 224), row("ab cd", 20, 38, 35), metrics)).toBe(false); // 8 free
  });

  it("treats a Latin row ending at the right edge as long", () => {
    const previous = row("The service retries failed requests up to", 20, 20, 287);
    const next = row("three times before reporting an error.", 20, 38, 266);
    expect(isLongRow(previous, next, { right: 307 / W })).toBe(true);
  });

  it("treats a row ending far from the edge as short", () => {
    const previous = row("Dear team,", 20, 20, 70);
    const next = row("Thanks for the quick turnaround on the review.", 20, 38, 322);
    expect(isLongRow(previous, next, { right: 342 / W })).toBe(false);
  });

  it("uses the CJK allowance for Chinese rows", () => {
    const previous = row("截图翻译会先识别图片中的文字，再把识", 20, 20, 252, 16); // 18 chars, ends at 272
    const next = row("别结果交给模型处理。", 20, 40, 140, 16);
    // One character (14pt) short of the edge: 1 < 1.6 + 0.7.
    expect(isLongRow(previous, next, { right: 286 / W })).toBe(true);
    // Three characters short: not long.
    expect(isLongRow(previous, next, { right: 314 / W })).toBe(false);
  });
});

describe("row decisions", () => {
  const paragraph = [
    row("Caching reduces latency for repeated", 20, 20, 252),
    row("queries against the same endpoint.", 20, 38, 238),
    row("Invalidation happens when the source", 20, 72, 252),
    row("data changes or the entry expires.", 20, 90, 238),
  ];

  it("names the rule behind each decision", () => {
    const { decisions } = mergeSection(paragraph);
    expect(decisions.map((d) => d.rule)).toEqual(["8-long-row", "4-big-gap", "8-long-row"]);
  });

  it("continues across a very big gap when a long row goes on in lower case", () => {
    const rows = [row("The results of the second experiment were", 20, 20, 294), row("consistent with the first one.", 20, 80, 210)];
    const metrics = measureSection(rows);
    expect(decideRow(rows[0] as Row, rows[1] as Row, metrics, false).join).toBe("join");
  });

  it("starts a paragraph when the box height changes", () => {
    const rows = [row("Overview", 20, 20, 120, 22), row("The tool reads the selection and sends it on.", 20, 46, 315)];
    const metrics = measureSection(rows);
    expect(decideRow(rows[0] as Row, rows[1] as Row, metrics, false)).toEqual({ join: "paragraph", rule: "2-font-size" });
  });

  it("does not compare heights of rows with too few letters", () => {
    const rows = [row("1.", 20, 20, 14, 22), row("Install the app from the release page.", 20, 46, 266)];
    const metrics = measureSection(rows);
    expect(decideRow(rows[0] as Row, rows[1] as Row, metrics, false).rule).not.toBe("2-font-size");
  });

  it("keeps three or more short rows such as an address on separate lines", () => {
    const text = mergeOcrLines(
      ocr([
        ["Example Street 12", 20, 20, 119],
        ["Springfield", 20, 38, 77],
        ["Countryland", 20, 56, 77],
      ]),
    );
    expect(text).toEqual(["Example Street 12\nSpringfield\nCountryland"]);
  });

  it("joins two short rows when the first is the widest (known limitation)", () => {
    // With only two rows, the wider one always reaches the section's right edge.
    expect(mergeOcrLines(ocr([["Example Street 12", 20, 20, 119], ["Springfield", 20, 38, 77]]))).toEqual([
      "Example Street 12 Springfield",
    ]);
  });
});

describe("mergeOcrLines", () => {
  it("returns the plain text when there are no usable lines", () => {
    expect(mergeOcrLines({ text: "fallback text", lines: [] })).toEqual(["fallback text"]);
    expect(mergeOcrLines({ text: "  ", lines: [] })).toEqual([]);
  });

  it("keeps every row on its own line when line merging is off", () => {
    const result = mergeOcrLines(
      ocr([
        ["The service retries failed requests up to", 20, 20, 287],
        ["three times before reporting an error.", 20, 38, 266],
      ]),
      { removeLineBreaks: false },
    );
    expect(result).toEqual(["The service retries failed requests up to\nthree times before reporting an error."]);
  });

  it("joins a sentence that continues from the left column into the right one", () => {
    const result = mergeOcrLines(
      ocr([
        ["The left column ends in the middle of a", 20, 20, 273],
        ["sentence that goes on to the right.", 320, 20, 245],
      ]),
    );
    expect(result).toEqual(["The left column ends in the middle of a sentence that goes on to the right."]);
  });

  it("separates bands by a paragraph", () => {
    const result = mergeOcrLines(
      ocr([
        ["Header text", 20, 20, 77],
        ["Body text far below", 20, 120, 133],
      ]),
    );
    expect(result).toEqual(["Header text", "Body text far below"]);
  });

  it("strips comment markers when every row has them", () => {
    const result = mergeOcrLines(
      ocr([
        ["// Retries the request when the server", 20, 20, 266],
        ["// answers with a temporary error.", 20, 38, 238],
      ]),
    );
    expect(result).toEqual(["Retries the request when the server answers with a temporary error."]);
  });

  it("leaves the markers when stripping is off", () => {
    const result = mergeOcrLines(
      ocr([
        ["// one", 20, 20, 42],
        ["// two", 20, 38, 42],
      ]),
      { stripCommentMarkers: false },
    );
    expect(result.join("\n")).toContain("// one");
  });

  it("merges Japanese rows without spaces", () => {
    const result = mergeOcrLines(
      ocr(
        [
          ["このツールは選択したテキストを翻訳し、結果", 20, 20, 294, 16],
          ["を元のアプリに書き戻します。", 20, 40, 196, 16],
        ],
      ),
    );
    expect(result).toEqual(["このツールは選択したテキストを翻訳し、結果を元のアプリに書き戻します。"]);
  });

  it("handles a single line", () => {
    expect(mergeOcrLines(ocr([["Just one line", 20, 20, 91]]))).toEqual(["Just one line"]);
  });
});
