import { normalizeNewlines, scanMath, type ScanOptions } from "./scan.ts";

/**
 * Rewrites every formula the scanner recognises with one delimiter style and
 * escapes every other `$`, so any `$`-based Markdown math parser reads the
 * result the same way we do:
 *
 *   inline            `$tex$`
 *   display, own line `$$` newline tex newline `$$` (the delimiters keep their own lines)
 *   display, in prose `$$tex$$`
 *   plain-text `$`    `\$`
 *
 * Line breaks inside inline formulas become spaces (TeX ignores them, and a
 * single `$` may not span lines). An inline formula glued to a preceding
 * letter or digit, or followed by a digit, keeps the `\(…\)` form, because a
 * `$` there would read as a price.
 *
 * Code fences, inline code, link destinations and already escaped `\$` are left
 * untouched, as are `math` fences and formulas that have not been closed yet.
 * Line endings become `\n`. `renderMarkdown` uses the same scanner directly.
 */
export function normalizeMathDelimiters(text: string, options: ScanOptions = {}): string {
  const source = normalizeNewlines(text);
  const { spans, literalDollars } = scanMath(source, options);
  type Edit = { start: number; end: number; replacement: string };
  const edits: Edit[] = [];
  for (const span of spans) {
    if (/^ {0,3}(`{3,}|~{3,})/.test(span.raw)) continue; // ```math fences are already unambiguous
    let replacement: string;
    if (!span.display) {
      const tex = span.tex.replace(/\s*\n\s*/g, " ");
      const glued = /[A-Za-z0-9]/.test(source[span.start - 1] ?? "") || /[0-9]/.test(source[span.end] ?? "");
      replacement = glued ? `\\(${tex}\\)` : `$${tex}$`;
    }
    else if (isOwnLine(source, span.start, span.end)) replacement = `$$\n${span.tex}\n$$`;
    else replacement = `$$${span.tex}$$`;
    edits.push({ start: span.start, end: span.end, replacement });
  }
  for (const position of literalDollars) edits.push({ start: position, end: position + 1, replacement: "\\$" });
  edits.sort((a, b) => a.start - b.start);

  let out = "";
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start < cursor) continue;
    out += source.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }
  return out + source.slice(cursor);
}

function isOwnLine(text: string, start: number, end: number): boolean {
  const before = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
  const lineEndIndex = text.indexOf("\n", end);
  const after = text.slice(end, lineEndIndex < 0 ? text.length : lineEndIndex);
  return before.trim() === "" && after.trim() === "";
}
