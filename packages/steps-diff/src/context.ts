import { composeText } from "./compose.ts";
import { TUNING } from "./tuning.ts";
import type { ReviewChange } from "./types.ts";

export interface ChangeContext {
  /** The sentence around the change in the original text, trimmed. */
  context: string;
  /** The same sentence with only this change applied. */
  contextAfter: string;
}

/**
 * The sentence a change sits in, before and after applying only that change.
 * Sentences longer than `maxLength` are cut to a window around the change,
 * marked with "…" where text was cut.
 */
export function changeContext(
  original: string,
  changes: readonly ReviewChange[],
  change: ReviewChange,
  maxLength: number = TUNING.EXPLAIN_CONTEXT_MAX,
): ChangeContext {
  const only = composeText(original, changes, { [change.id]: "accepted" }, "reject");
  const delta = change.after.length - change.before.length;
  return {
    context: window(original, change.sentenceStart, change.sentenceEnd, change.beforeStart, change.beforeEnd, maxLength),
    contextAfter: window(
      only,
      change.sentenceStart,
      change.sentenceEnd + delta,
      change.beforeStart,
      change.beforeStart + change.after.length,
      maxLength,
    ),
  };
}

function window(text: string, s0: number, s1: number, c0: number, c1: number, maxLength: number): string {
  let start = s0;
  let end = Math.max(s1, c1);
  if (end - start > maxLength) {
    const room = Math.max(0, maxLength - (c1 - c0));
    start = Math.max(s0, c0 - Math.floor(room / 2));
    end = Math.min(end, Math.max(c1, start + maxLength));
  }
  const body = text.slice(start, end).trim();
  return `${start > s0 ? "…" : ""}${body}${end < Math.max(s1, c1) ? "…" : ""}`;
}

/**
 * What to show of a model reply while it is still streaming: the text after
 * the first <result> tag (when the prompt asked for one), without a partial
 * closing tag. Purely cosmetic; the final text comes from clean-rewrite.
 */
export function previewRewrite(partial: string): string {
  const open = partial.indexOf("<result>");
  let text = open >= 0 ? partial.slice(open + "<result>".length) : partial;
  const close = text.indexOf("</result>");
  if (close >= 0) text = text.slice(0, close);
  for (let n = "</result>".length - 1; n > 0; n--) {
    if (text.endsWith("</result>".slice(0, n))) {
      text = text.slice(0, -n);
      break;
    }
  }
  return text.replace(/^\s*\n/, "");
}
