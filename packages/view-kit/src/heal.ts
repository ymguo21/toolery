import remend from "remend";

/**
 * Makes the tail of a streaming Markdown text renderable without flashing
 * half-written syntax. Runs on text in which math has already been replaced
 * by placeholders, so nothing here has to understand TeX.
 *
 * Emphasis, inline code, links, images, trailing half HTML tags and setext
 * headings are completed by remend. Its math completion is off (the scanner
 * owns math) and so are the two rewrites that would change text away from the
 * tail. A table whose delimiter row has not been finished is held back here.
 */
export function healStreamingMarkdown(text: string): string {
  return holdBackTableHeader(
    remend(text, {
      katex: false,
      inlineKatex: false,
      singleTilde: false,
      comparisonOperators: false,
      linkMode: "text-only",
    }),
  );
}

const TABLE_ROW = /^\s{0,3}\|/;
const DELIMITER_ROW_PREFIX = /^\s{0,3}\|?[\s|:-]*$/;

/**
 * A table header followed by an unfinished delimiter row first renders as a
 * paragraph and then jumps into a table. Until the delimiter row is followed
 * by a newline, drop the header (and the partial delimiter row) from the tail.
 */
export function holdBackTableHeader(text: string): string {
  const lines = text.split("\n");
  const last = lines.length - 1;
  const lastLine = lines[last]!;
  const prev = last >= 1 ? lines[last - 1]! : "";
  const beforePrev = last >= 2 ? lines[last - 2]! : "";

  // "| a | b" with no table above it: the header is still being written.
  if (TABLE_ROW.test(lastLine) && !TABLE_ROW.test(prev)) return lines.slice(0, last).join("\n");
  // "| a | b |" then "|---|-": the delimiter row is still being written.
  if (
    lastLine.trim() !== "" &&
    DELIMITER_ROW_PREFIX.test(lastLine) &&
    /[-|]/.test(lastLine) &&
    TABLE_ROW.test(prev) &&
    !TABLE_ROW.test(beforePrev)
  ) {
    return lines.slice(0, last - 1).join("\n");
  }
  return text;
}
