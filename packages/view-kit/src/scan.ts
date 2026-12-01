/**
 * Finds math in model output before Markdown sees it.
 *
 * One left-to-right pass. At every position the first matching rule wins:
 * code fences, bare environments at line start, inline code, links, backslash
 * delimiters, `$$`, single `$`. The rules are listed in README.md.
 */

/** A closed formula found in the text. */
export interface MathSpan {
  /** Rendered as display math (own block) rather than inline. */
  display: boolean;
  /** TeX to render: delimiters and nested delimiters removed, trimmed. */
  tex: string;
  /** Source slice including the delimiters, for copying and error display. */
  raw: string;
  start: number;
  end: number;
}

/** A formula whose closing delimiter has not arrived yet (streaming only). It always runs to the end of the text. */
export interface PendingMath {
  display: boolean;
  tex: string;
  raw: string;
  start: number;
}

export interface ScanResult {
  spans: MathSpan[];
  pending: PendingMath | null;
  /** Positions of `$` characters outside code that are plain text (prices, shell variables). */
  literalDollars: number[];
  /** True when the text ends inside a code fence that has not been closed. */
  openFence: boolean;
}

export interface ScanOptions {
  /** The text is still growing: unclosed unambiguous delimiters become `pending`. */
  streaming?: boolean;
  /** Recognise `$…$`. Default true. */
  singleDollar?: boolean;
}

/** Environments recognised without delimiters when they start a line. */
export const BARE_ENVIRONMENTS: ReadonlySet<string> = new Set([
  "equation",
  "equation*",
  "align",
  "align*",
  "aligned",
  "alignat",
  "alignat*",
  "gather",
  "gather*",
  "gathered",
  "multline",
  "multline*",
  "eqnarray",
  "eqnarray*",
]);

/** Code fence languages whose content is display math. */
const MATH_FENCE_LANGUAGES = new Set(["math"]);

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([^\n]*)/;
const ENV_OPEN = /^ {0,3}\\begin\{([A-Za-z*]+)\}/;
const BLANK_LINE_AHEAD = /^\n[ \t]*\n/;
const AUTOLINK = /^<(?:https?:\/\/|mailto:)[^\s>]*>/;

/** True when `\begin` or `\tag` appears as a command (not after an escaping backslash). */
export function hasDisplayCommand(tex: string): boolean {
  for (let i = 0; i < tex.length; i++) {
    if (tex[i] !== "\\") continue;
    const next = tex[i + 1];
    if (next === "\\") {
      i++;
      continue;
    }
    if (/^(?:begin|tag)(?![A-Za-z])/.test(tex.slice(i + 1, i + 7))) return true;
    i++;
  }
  return false;
}

/** Removes `\(` `\)` `\[` `\]` inside a formula (pairing backslashes first) and trims. */
export function stripNestedDelimiters(tex: string): string {
  let out = "";
  for (let i = 0; i < tex.length; i++) {
    const c = tex[i]!;
    if (c === "\\" && i + 1 < tex.length) {
      const next = tex[i + 1]!;
      if (next === "(" || next === ")" || next === "[" || next === "]") {
        i++;
        continue;
      }
      out += c + next;
      i++;
      continue;
    }
    out += c;
  }
  return out.trim();
}

function isAsciiAlnum(c: string | undefined): boolean {
  return c !== undefined && /^[A-Za-z0-9]$/.test(c);
}

function isSpace(c: string | undefined): boolean {
  return c !== undefined && /^\s$/.test(c);
}

function isDigit(c: string | undefined): boolean {
  return c !== undefined && c >= "0" && c <= "9";
}

function lineStart(text: string, i: number): number {
  return text.lastIndexOf("\n", i - 1) + 1;
}

function lineEnd(text: string, i: number): number {
  const j = text.indexOf("\n", i);
  return j < 0 ? text.length : j;
}

/** The delimiters occupy their own lines: only whitespace before the opener and after the closer. */
function ownsLines(text: string, start: number, end: number): boolean {
  return text.slice(lineStart(text, start), start).trim() === "" && text.slice(end, lineEnd(text, end)).trim() === "";
}

function blankLineAt(text: string, i: number): boolean {
  return text[i] === "\n" && BLANK_LINE_AHEAD.test(text.slice(i, i + 64));
}

function hasBlankLine(text: string): boolean {
  return /\n[ \t]*\n/.test(text);
}

/**
 * Scans `text` for math. Line endings must already be `\n` (see `normalizeNewlines`).
 * Never throws; malformed input produces fewer spans, not errors.
 */
export function scanMath(text: string, options: ScanOptions = {}): ScanResult {
  const streaming = options.streaming ?? false;
  const singleDollar = options.singleDollar ?? true;
  const n = text.length;
  const spans: MathSpan[] = [];
  const literalDollars: number[] = [];
  let pending: PendingMath | null = null;
  let openFence = false;
  /** Inside a link label up to this index: `\(` and `\[` there are escaped brackets. */
  let noBackslashMathUntil = -1;

  const add = (display: boolean, content: string, start: number, end: number): void => {
    spans.push({ display, tex: stripNestedDelimiters(content), raw: text.slice(start, end), start, end });
  };
  const setPending = (display: boolean, content: string, start: number): void => {
    pending = { display, tex: stripNestedDelimiters(content), raw: text.slice(start), start };
  };
  const done = (): ScanResult => ({ spans, pending, literalDollars, openFence });

  let i = 0;
  while (i < n) {
    const c = text[i]!;
    const atLineStart = i === 0 || text[i - 1] === "\n";

    if (atLineStart) {
      // R1 code fence
      const fence = FENCE_OPEN.exec(text.slice(i, lineEnd(text, i)));
      if (fence && !(fence[1]![0] === "`" && fence[2]!.includes("`"))) {
        const marker = fence[1]!;
        const info = fence[2]!.trim();
        const lang = info ? info.split(/\s+/)[0]!.toLowerCase() : "";
        const bodyStart = Math.min(lineEnd(text, i) + 1, n);
        let j = bodyStart;
        let closeStart = -1;
        let closeEnd = -1;
        while (j < n) {
          const le = lineEnd(text, j);
          const line = text.slice(j, le);
          const stripped = line.replace(/^ +/, "");
          if (line.length - stripped.length <= 3) {
            let run = 0;
            while (stripped[run] === marker[0]) run++;
            if (run >= marker.length && stripped.slice(run).trim() === "") {
              closeStart = j;
              closeEnd = le;
              break;
            }
          }
          j = le + 1;
        }
        const isMath = MATH_FENCE_LANGUAGES.has(lang);
        if (closeStart >= 0) {
          const body = text.slice(bodyStart, Math.max(bodyStart, closeStart)).replace(/\n$/, "");
          if (isMath && body.trim()) {
            spans.push({ display: true, tex: body.trim(), raw: text.slice(i, closeEnd), start: i, end: closeEnd });
          }
          i = closeEnd;
          continue;
        }
        const body = text.slice(bodyStart);
        if (isMath && body.trim()) {
          if (streaming) pending = { display: true, tex: body.trim(), raw: text.slice(i), start: i };
          else spans.push({ display: true, tex: body.trim(), raw: text.slice(i), start: i, end: n });
        } else {
          openFence = true;
        }
        return done();
      }

      // R2 bare environment
      const env = ENV_OPEN.exec(text.slice(i, lineEnd(text, i)));
      if (env && BARE_ENVIRONMENTS.has(env[1]!)) {
        const name = env[1]!;
        const start = i + env[0].indexOf("\\");
        const token = new RegExp(`\\\\\\\\|\\\\(begin|end)\\{${name.replace("*", "\\*")}\\}`, "g");
        token.lastIndex = start;
        let depth = 0;
        let end = -1;
        for (let m = token.exec(text); m; m = token.exec(text)) {
          if (m[1] === "begin") depth++;
          else if (m[1] === "end" && --depth === 0) {
            end = m.index + m[0].length;
            break;
          }
        }
        if (end >= 0) {
          spans.push({ display: true, tex: text.slice(start, end).trim(), raw: text.slice(start, end), start, end });
          i = end;
          continue;
        }
        if (streaming) {
          pending = { display: true, tex: text.slice(start).trim(), raw: text.slice(start), start };
          return done();
        }
        // Final output: the unclosed environment is plain text; keep scanning.
      }
    }

    // R3 inline code
    if (c === "`") {
      let run = 0;
      while (text[i + run] === "`") run++;
      let j = i + run;
      let found = -1;
      while (j < n) {
        if (text[j] === "`") {
          let r2 = 0;
          while (text[j + r2] === "`") r2++;
          if (r2 === run) {
            found = j + r2;
            break;
          }
          j += r2;
          continue;
        }
        if (blankLineAt(text, j)) break;
        j++;
      }
      if (found >= 0) {
        i = found;
        continue;
      }
      if (streaming && !hasBlankLine(text.slice(i))) return done();
      i += run;
      continue;
    }

    // R4 links
    if (c === "[") {
      let j = i + 1;
      let depth = 1;
      let close = -1;
      while (j < n && text[j] !== "\n") {
        if (text[j] === "\\") {
          j += 2;
          continue;
        }
        if (text[j] === "[") depth++;
        else if (text[j] === "]" && --depth === 0) {
          close = j;
          break;
        }
        j++;
      }
      if (close >= 0 && text[close + 1] === "(") noBackslashMathUntil = close;
      i++;
      continue;
    }
    if (c === "]" && text[i + 1] === "(") {
      let j = i + 2;
      let depth = 1;
      while (j < n && text[j] !== "\n") {
        if (text[j] === "\\") {
          j += 2;
          continue;
        }
        if (text[j] === "(") depth++;
        else if (text[j] === ")" && --depth === 0) break;
        j++;
      }
      i = j + 1;
      continue;
    }
    if (c === "<") {
      const auto = AUTOLINK.exec(text.slice(i, i + 2048));
      if (auto) {
        i += auto[0].length;
        continue;
      }
    }

    // R5 backslash
    if (c === "\\") {
      const next = text[i + 1];
      if ((next === "(" || next === "[") && i > noBackslashMathUntil) {
        const closer = next === "(" ? ")" : "]";
        let j = i + 2;
        let end = -1;
        while (j < n) {
          if (text[j] === "\\") {
            if (text[j + 1] === closer) {
              end = j;
              break;
            }
            j += 2;
            continue;
          }
          if (next === "(" && blankLineAt(text, j)) break;
          j++;
        }
        if (end >= 0) {
          const content = text.slice(i + 2, end);
          if (stripNestedDelimiters(content)) {
            const display =
              next === "[" &&
              (ownsLines(text, i, end + 2) || content.trim().includes("\n") || hasDisplayCommand(content));
            add(display, content, i, end + 2);
          }
          i = end + 2;
          continue;
        }
        if (streaming && (next === "[" || !hasBlankLine(text.slice(i)))) {
          setPending(next === "[", text.slice(i + 2), i);
          return done();
        }
        i += 2;
        continue;
      }
      i += 2;
      continue;
    }

    // R6 / R7 dollars
    if (c === "$") {
      if (text[i + 1] === "$") {
        let j = i + 2;
        let end = -1;
        while (j < n - 1) {
          if (text[j] === "\\") {
            j += 2;
            continue;
          }
          if (text[j] === "$" && text[j + 1] === "$") {
            end = j;
            break;
          }
          j++;
        }
        if (end >= 0) {
          const content = text.slice(i + 2, end);
          const own = ownsLines(text, i, end + 2);
          const flanked = !isSpace(content[0]) && !isSpace(content[content.length - 1]);
          if (content.trim() && (own || content.includes("\n") || flanked)) {
            add(own || content.trim().includes("\n") || hasDisplayCommand(content), content, i, end + 2);
            i = end + 2;
            continue;
          }
          literalDollars.push(i, i + 1);
          i += 2;
          continue;
        }
        if (streaming) {
          setPending(true, text.slice(i + 2), i);
          return done();
        }
        literalDollars.push(i, i + 1);
        i += 2;
        continue;
      }
      if (!singleDollar) {
        literalDollars.push(i);
        i++;
        continue;
      }
      const prev = i > 0 ? text[i - 1] : undefined;
      const next = text[i + 1];
      if (next === undefined || isSpace(next) || isAsciiAlnum(prev)) {
        literalDollars.push(i);
        i++;
        continue;
      }
      let j = i + 1;
      let end = -1;
      while (j < n && text[j] !== "\n") {
        if (text[j] === "\\") {
          j += 2;
          continue;
        }
        if (text[j] === "$") {
          const after = text[j + 1];
          if (j > i + 1 && !isSpace(text[j - 1]) && !isDigit(after) && after !== "$") end = j;
          break; // a valid closer, or a `$` that looks like a new opener: either way stop here
        }
        j++;
      }
      if (end >= 0) {
        add(false, text.slice(i + 1, end), i, end + 1);
        i = end + 1;
        continue;
      }
      literalDollars.push(i);
      i++;
      continue;
    }

    i++;
  }
  return done();
}

/** Converts `\r\n` and lone `\r` to `\n`. */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}
