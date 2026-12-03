import { pickStrings } from "@toolery/view-kit/page";

/** The strings of this view; the shared ones (Copy, Cancel, errors…) come from view-kit's `t`. */
const en = {
  table: "Table",
  tables: "Tables",
  size: (rows: number, columns: number) => `${rows} ${rows === 1 ? "row" : "rows"} × ${columns} ${columns === 1 ? "column" : "columns"}`,
  count: (n: number) => `${n} tables`,
  copyAs: "Copy as",
  formatTsv: "Spreadsheet (TSV)",
  formatMarkdown: "Markdown",
  formatCsv: "CSV",
  formatLatex: "LaTeX",
  noTable: "No table was found.",
  truncated: "The answer reached the model's length limit, so the table may be incomplete.",
  unreadable: "[?] marks text that could not be read.",
  sourceImage: "Screenshot",
  showSourceImage: "Source image",
  hideSourceImage: "Hide image",
};

const zh: typeof en = {
  table: "表格",
  tables: "表格",
  size: (rows: number, columns: number) => `${rows} 行 × ${columns} 列`,
  count: (n: number) => `${n} 个表格`,
  copyAs: "复制为",
  formatTsv: "表格软件（TSV）",
  formatMarkdown: "Markdown",
  formatCsv: "CSV",
  formatLatex: "LaTeX",
  noTable: "没有找到表格。",
  truncated: "回答达到了模型的长度上限，表格可能不完整。",
  unreadable: "[?] 表示无法辨认的文字。",
  sourceImage: "截图",
  showSourceImage: "原图",
  hideSourceImage: "隐藏原图",
};

/** This view's strings in `locale`: Simplified Chinese for any Chinese tag, else English. */
export function strings(locale: string): typeof en {
  return pickStrings(locale, { en, zh });
}
