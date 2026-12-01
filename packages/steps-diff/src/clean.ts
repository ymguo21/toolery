/**
 * Cleans a model's rewrite of a text before it is diffed against the original.
 * Every rule is conservative: it only fires when the shape is unmistakable and
 * the original itself does not have that shape. When in doubt, nothing changes.
 */

import { TooleryError } from "@toolery/protocol";
import { TUNING } from "./tuning.ts";

/** Names of the cleanups that were applied, in order. Shown to the user as a hint. */
export type CleanupName =
  | "result-tag"
  | "no-change-reply"
  | "preamble"
  | "trailing-note"
  | "code-fence"
  | "quotes"
  | "line-endings"
  | "whitespace";

export interface CleanResult {
  text: string;
  cleaned: CleanupName[];
}

const OPEN = "<result>";
const CLOSE = "</result>";

const NO_CHANGE_REPLY = new RegExp(
  "^(?:" +
    [
      "no (?:changes?|corrections?|edits?|errors?)(?: (?:are |were )?(?:needed|necessary|required|found|to make))?",
      "(?:the )?(?:text|sentence|input) (?:is|looks|seems) (?:already )?(?:correct|fine|good|error-free)(?: as it is)?",
      "nothing to (?:correct|change|fix)",
      "无需(?:修改|更正|改动)",
      "不需要(?:修改|更正|改动)",
      "没有(?:需要|要)(?:修改|更正)的地方",
      "没有发现(?:任何)?(?:错误|问题)",
      "原文(?:无误|没有错误|正确)",
    ].join("|") +
    ")[.!。！]?$",
  "i",
);

const PREAMBLE = new RegExp(
  "^(?:(?:sure|certainly|okay|ok|of course|absolutely)\\b[^\\n]*" +
    "|(?:here(?:'s| is| are)|below is|the (?:corrected|revised|proofread|fixed|updated)|(?:corrected|revised|proofread|fixed|updated) (?:text|version))\\b[^\\n]*" +
    "|(?:好的|当然|以下是|下面是|这是|修改后|修正后|校对后|纠正后|润色后|更正后)[^\\n]*)[:：]$",
  "i",
);

const NOTE_LABEL =
  /^(?:\*\*|__)?(?:notes?|changes(?: made)?|explanation|corrections?(?: made)?|edits(?: made)?|summary of changes|说明|注|注意|修改说明|修改内容|改动说明|更正说明)(?:\*\*|__)?\s*[:：]/i;

const FENCE = /^```[\w+.-]*[ \t]*\n([\s\S]*?)\n[ \t]*```$/;

const QUOTE_PAIRS: Array<[string, string]> = [
  ['"', '"'],
  ["“", "”"],
  ["‘", "’"],
  ["「", "」"],
  ["『", "』"],
  ["'", "'"],
  ["`", "`"],
];

/**
 * Cleans `reply` (the model's rewrite of `original`).
 * Throws TooleryError "step_failed" when the reply was cut off (`finishReason`
 * "length") or is empty, and "content_filter" when the provider filtered it:
 * a partial text must never be diffed, or the missing tail would show up as
 * one large deletion.
 */
export function cleanRewrite(original: string, reply: string, finishReason?: string | null): CleanResult {
  if (finishReason === "length") {
    throw new TooleryError({
      code: "step_failed",
      message: "The model's output was cut off by its token limit; the partial text is not used for the review.",
      retryable: true,
      detail: { finishReason: "length" },
    });
  }
  if (finishReason === "content_filter") {
    throw new TooleryError({ code: "content_filter", message: "The provider's content filter stopped the output." });
  }

  const cleaned: CleanupName[] = [];
  let text = extractResult(reply, original);
  if (text !== reply) cleaned.push("result-tag");

  if (text.trim() === "") {
    if (original.trim() === "") return { text: original, cleaned };
    throw new TooleryError({ code: "step_failed", message: "The model returned an empty text.", retryable: true });
  }

  const trimmed = text.trim();
  if (trimmed.length <= TUNING.NO_CHANGE_REPLY_MAX_LENGTH && NO_CHANGE_REPLY.test(trimmed) && !NO_CHANGE_REPLY.test(original.trim())) {
    return { text: original, cleaned: [...cleaned, "no-change-reply"] };
  }

  const steps: Array<[CleanupName, (value: string) => string]> = [
    ["preamble", (value) => stripPreamble(value, original)],
    ["trailing-note", (value) => stripTrailingNote(value, original)],
    ["code-fence", (value) => stripFence(value, original)],
    ["quotes", (value) => stripQuotes(value, original)],
    ["line-endings", (value) => matchLineEndings(value, original)],
    ["whitespace", (value) => restoreOuterWhitespace(value, original)],
  ];
  for (const [name, step] of steps) {
    const next = step(text);
    if (next !== text) {
      cleaned.push(name);
      text = next;
    }
  }
  return { text, cleaned };
}

/** The answer inside <result> tags: the last closed, non-empty block. Without tags, the reply as is. */
function extractResult(reply: string, original: string): string {
  const sourceHasTag = original.includes(OPEN) || original.includes(CLOSE);
  const start = reply.indexOf(OPEN);
  if (start < 0) {
    return sourceHasTag ? reply : reply.replace(/<\/result>\s*$/, "");
  }
  const body = reply.slice(start + OPEN.length);
  if (sourceHasTag) {
    const end = body.lastIndexOf(CLOSE);
    return trimBlock(end >= 0 ? body.slice(0, end) : body);
  }
  const blocks = body.split(OPEN).map((part) => {
    const end = part.indexOf(CLOSE);
    return end < 0 ? { closed: false, text: trimBlock(part) } : { closed: true, text: trimBlock(part.slice(0, end)) };
  });
  const nonEmpty = blocks.filter((block) => block.text.trim() !== "").reverse();
  return nonEmpty.find((block) => block.closed)?.text ?? nonEmpty[0]?.text ?? "";
}

/** Drops leading blank lines and trailing whitespace; the first line keeps its indentation. */
function trimBlock(text: string): string {
  return text.replace(/^(?:[ \t]*\r?\n)+/, "").replace(/\s+$/, "");
}

function firstLine(text: string): string {
  const index = text.search(/\r?\n/);
  return (index < 0 ? text : text.slice(0, index)).trim();
}

function stripPreamble(text: string, original: string): string {
  const lines = text.trimStart().split(/\r?\n/);
  const head = (lines[0] ?? "").trim();
  if (lines.length < 2 || head.length > TUNING.PREAMBLE_MAX_LENGTH || !PREAMBLE.test(head)) return text;
  if (PREAMBLE.test(firstLine(original))) return text;
  const rest = lines.slice(1);
  while (rest.length && (rest[0] ?? "").trim() === "") rest.shift();
  return rest.length ? rest.join("\n") : text;
}

function stripTrailingNote(text: string, original: string): string {
  const match = /\n[ \t]*\n(?![\s\S]*\n[ \t]*\n)/.exec(text);
  if (!match) return text;
  const last = text.slice(match.index + match[0].length);
  if (!NOTE_LABEL.test(last.trim())) return text;
  const originalHasNote = original.split(/\n/).some((line) => NOTE_LABEL.test(line.trim()));
  if (originalHasNote) return text;
  const kept = text.slice(0, match.index);
  return kept.trim() ? kept : text;
}

function stripFence(text: string, original: string): string {
  const trimmed = text.trim();
  if (original.trimStart().startsWith("```")) return text;
  const match = FENCE.exec(trimmed);
  return match ? (match[1] ?? text) : text;
}

function stripQuotes(text: string, original: string): string {
  const trimmed = text.trim();
  const source = original.trim();
  for (const [open, close] of QUOTE_PAIRS) {
    if (trimmed.length < open.length + close.length + 1) continue;
    if (!trimmed.startsWith(open) || !trimmed.endsWith(close)) continue;
    const inner = trimmed.slice(open.length, trimmed.length - close.length);
    if (inner.includes(open) || inner.includes(close)) continue;
    if (source.startsWith(open) && source.endsWith(close)) continue;
    return inner;
  }
  return text;
}

function matchLineEndings(text: string, original: string): string {
  const crlf = (original.match(/\r\n/g) ?? []).length;
  const lf = (original.match(/\n/g) ?? []).length - crlf;
  if (crlf > 0 && crlf >= lf) return text.replace(/\r?\n/g, "\r\n");
  if (crlf === 0) return text.replace(/\r\n/g, "\n");
  return text;
}

/** Leading and trailing whitespace come from the original, which the model often drops or adds. */
function restoreOuterWhitespace(text: string, original: string): string {
  let lead = 0;
  while (lead < original.length && /\s/.test(original[lead] as string)) lead++;
  let trail = original.length;
  while (trail > lead && /\s/.test(original[trail - 1] as string)) trail--;
  return original.slice(0, lead) + text.trim() + original.slice(trail);
}
