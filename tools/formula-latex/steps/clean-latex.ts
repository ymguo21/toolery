/**
 * Step `./steps/clean-latex.ts`: turns the model's reply into plain
 * LaTeX source for the preview.
 *
 * Input  { text: string }            the model's reply
 * Output { latex: string, formulas: string[] }
 *
 * Models are asked for bare LaTeX but often add a preamble ("Here is the
 * LaTeX:"), a code fence, math delimiters, a closing explanation, or a whole
 * document. In order:
 *
 *   1. a leading <think>…</think> block is removed (an unclosed one removes everything);
 *   2. document scaffolding is removed (only the body of \begin{document} is kept);
 *   3. if there are code fences, only their contents count (latex/tex/math/katex
 *      or unlabeled fences are preferred); an unclosed final fence counts too;
 *   4. otherwise, if the reply contains delimited math ($$…$$, \[…\], \(…\), $…$),
 *      only the delimited pieces count;
 *   5. otherwise prose lines are dropped from the start and the end;
 *   6. outer delimiters are stripped from every piece;
 *   7. several pieces are stacked in a gathered environment (or joined by blank
 *      lines when a piece already has its own environment).
 *
 * An empty result fails with "step_failed", so the view offers a retry.
 */

import { defineStep, TooleryError, type JsonObject } from "@toolery/protocol";

export interface CleanResult {
  latex: string;
  /** The individual formulas found, after clean-up. */
  formulas: string[];
}

const THINK_TAGS = ["think", "thinking", "reasoning", "thought"];
const MATH_FENCE_LANGUAGES = new Set(["latex", "tex", "math", "katex", ""]);

/** Cleans a model reply. Pure; never throws. */
export function cleanLatex(reply: string): CleanResult {
  let text = stripThinking(reply.replace(/\r\n?/g, "\n")).trim();
  text = stripDocument(text);

  let pieces = fencedPieces(text);
  if (pieces === null) pieces = delimitedPieces(text);
  if (pieces === null) pieces = [stripProse(text)];

  const formulas = pieces.map((piece) => tidy(stripDelimiters(piece))).filter((piece) => piece !== "");
  let latex: string;
  if (formulas.length <= 1) latex = formulas[0] ?? "";
  else if (formulas.some((f) => /\\begin\{/.test(f))) latex = formulas.join("\n\n");
  else latex = `\\begin{gathered}\n${formulas.join(" \\\\\n")}\n\\end{gathered}`;
  return { latex, formulas };
}

function stripThinking(text: string): string {
  const leading = text.trimStart();
  for (const tag of THINK_TAGS) {
    const open = `<${tag}>`;
    if (!leading.toLowerCase().startsWith(open)) continue;
    const close = leading.toLowerCase().indexOf(`</${tag}>`, open.length);
    return close < 0 ? "" : leading.slice(close + tag.length + 3);
  }
  return text;
}

function stripDocument(text: string): string {
  const body = /\\begin\{document\}([\s\S]*?)(?:\\end\{document\}|$)/.exec(text);
  const inner = body ? body[1]! : text;
  return inner
    .split("\n")
    .filter((line) => !/^\s*\\(?:documentclass|usepackage|maketitle|pagestyle)\b/.test(line))
    .join("\n")
    .trim();
}

/** Contents of code fences, or null when there are none. */
function fencedPieces(text: string): string[] | null {
  const fences: { language: string; body: string }[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const open = /^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[i]!);
    if (!open) continue;
    const marker = open[1]!;
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      const close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(lines[j]!);
      if (close && close[1]![0] === marker[0] && close[1]!.length >= marker.length) break;
      body.push(lines[j]!);
    }
    fences.push({ language: open[2]!.toLowerCase(), body: body.join("\n") });
    i = j;
  }
  if (fences.length === 0) return null;
  const preferred = fences.filter((fence) => MATH_FENCE_LANGUAGES.has(fence.language));
  return (preferred.length ? preferred : fences).map((fence) => fence.body);
}

/** Delimited formulas, or null when there are none. Escaped `\$` is not a delimiter. */
function delimitedPieces(text: string): string[] | null {
  const pieces: string[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    const next = text[i + 1];
    let close: string | null = null;
    let open = 0;
    if (c === "\\" && (next === "[" || next === "(")) {
      close = next === "[" ? "\\]" : "\\)";
      open = 2;
    } else if (c === "\\") {
      i += 2;
      continue;
    } else if (c === "$" && next === "$") {
      close = "$$";
      open = 2;
    } else if (c === "$" && next !== undefined && !/\s/.test(next)) {
      close = "$";
      open = 1;
    }
    if (close === null) {
      i++;
      continue;
    }
    const end = findClose(text, i + open, close);
    if (end < 0) {
      i += open;
      continue;
    }
    const body = text.slice(i + open, end);
    if (body.trim()) pieces.push(body);
    i = end + close.length;
  }
  return pieces.length ? pieces : null;
}

function findClose(text: string, from: number, close: string): number {
  for (let j = from; j < text.length; j++) {
    if (close.startsWith("\\")) {
      if (text[j] === "\\") {
        if (text.startsWith(close, j)) return j;
        j++;
      }
      continue;
    }
    if (text[j] === "\\") {
      j++;
      continue;
    }
    if (close === "$") {
      // A single `$` formula stays on one line, and the first `$` decides: it closes
      // when it follows a non-space and is not followed by a digit or `$`;
      // otherwise the opener was a price and is given up.
      if (text[j] === "\n") return -1;
      if (text[j] !== "$") continue;
      return /\s/.test(text[j - 1] ?? "") || /[\d$]/.test(text[j + 1] ?? "") ? -1 : j;
    }
    if (text.startsWith(close, j)) return j;
  }
  return -1;
}

/** A line of explanation rather than LaTeX: words, no TeX syntax. */
export function isProse(line: string): boolean {
  const plain = line.replace(/^[\s#>*_-]+|[\s*_]+$/g, "").trim();
  if (!plain) return false;
  if (/[\\^_{}]/.test(plain)) return false;
  if (/[:：]$/.test(plain)) return true;
  if (/[぀-ヿ㐀-鿿가-힯]{2,}/.test(plain)) return true;
  return /[A-Za-z]{2,}[,;]?\s+[A-Za-z]{2,}/.test(plain);
}

function stripProse(text: string): string {
  const lines = text.split("\n");
  let start = 0;
  let end = lines.length;
  while (start < end && (lines[start]!.trim() === "" || isProse(lines[start]!))) start++;
  while (end > start && (lines[end - 1]!.trim() === "" || isProse(lines[end - 1]!))) end--;
  return lines.slice(start, end).join("\n");
}

const DELIMITERS: [string, string][] = [
  ["$$", "$$"],
  ["\\[", "\\]"],
  ["\\(", "\\)"],
  ["$", "$"],
];

function stripDelimiters(piece: string): string {
  let out = piece.trim();
  for (let round = 0; round < 3; round++) {
    const pair = DELIMITERS.find(([open, close]) => out.startsWith(open) && out.endsWith(close) && out.length >= open.length + close.length);
    if (!pair) break;
    out = out.slice(pair[0].length, out.length - pair[1].length).trim();
  }
  return out;
}

function tidy(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export default defineStep<JsonObject, JsonObject>({
  name: "formula-latex/clean-latex",
  run(input) {
    const reply = input.text;
    if (typeof reply !== "string") {
      throw new TooleryError({ code: "step_failed", message: "clean-latex: input.text must be a string" });
    }
    const { latex, formulas } = cleanLatex(reply);
    if (!latex) {
      throw new TooleryError({ code: "step_failed", message: "clean-latex: the model returned no LaTeX", retryable: true });
    }
    return { latex, formulas };
  },
});
