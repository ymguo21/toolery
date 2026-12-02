/**
 * The AI side of a follow-up, shared by `core/llm` and a tool's own steps so
 * that both behave the same: the request (`followUpRequest`), the reading of
 * the reply as it streams (`parseFollowUpReply`), and the whole exchange
 * (`answerFollowUp`).
 *
 * The model decides per message: to change the result it replies with the
 * complete new result between `<revised_result>` tags (and may add a short
 * note after them); anything else is an answer.
 */

import type { AiMessage, AiRequest } from "./ai.ts";
import { TooleryError, type JsonObject } from "./core.ts";
import type { FollowUpResult, StepContext, StepFollowUp } from "./tool.ts";

export const REVISED_RESULT_OPEN = "<revised_result>";
export const REVISED_RESULT_CLOSE = "</revised_result>";

/** Added to the system prompt of a follow-up, after the tool's own and a blank line. */
export const FOLLOW_UP_NOTE = [
  "You completed the task above for the user; your result is your first reply in this conversation. The user now continues the conversation about that result. Decide from each message whether it asks to change the result or asks about it.",
  `To change the result (for example "more formal", "use this word there", "fix the second line"): start your reply with ${REVISED_RESULT_OPEN} on a line of its own, then the complete revised result, then ${REVISED_RESULT_CLOSE} on a line of its own. Inside the tags, follow every rule given for the task's result and keep exactly the format of your first reply. Change only what the request calls for and keep everything else as it is. Earlier requests still apply; where requests conflict, the later one wins. After the closing tag you may add one short sentence saying what you changed, in the user's language, or nothing.`,
  "For anything else (a question, a request to explain or to suggest alternatives): answer directly and concisely, using Markdown where it helps, without the tags. The task's formatting rules do not apply to these answers. Do not change the result unless the user asks for a change.",
  `The current result is your first reply, or the content of your latest ${REVISED_RESULT_OPEN}, unless a message says otherwise.`,
].join("\n\n");

/** Opens the new message when the user went back to an earlier version, before the restated result. */
export const UNDONE_PREFIX = "I went back to an earlier version of the result, so it is now this:";

export interface FollowUpOptions {
  /** A tool's own sentence(s), added to the follow-up note as a paragraph of their own. */
  note?: string;
}

function failed(message: string): TooleryError {
  return new TooleryError({ code: "step_failed", message: `follow-up: ${message}` });
}

function textOf(output: JsonObject, what: string): string {
  const value = output.text;
  if (typeof value !== "string" || value.trim() === "") {
    throw failed(`${what} has no text (its "text" is ${typeof value === "string" ? "empty" : value === undefined ? "missing" : typeof value})`);
  }
  return value;
}

function tagged(text: string): string {
  return `${REVISED_RESULT_OPEN}\n${text}\n${REVISED_RESULT_CLOSE}`;
}

/**
 * The request of a follow-up, from the request of an ordinary run (`base`:
 * its system prompt, its first user message and its temperature).
 *
 *   system      the tool's system prompt, a blank line, FOLLOW_UP_NOTE (and `options.note`)
 *   messages    the first user message; the first result (`original.text`); each
 *               turn as it happened (the instruction, then the answer, or the
 *               revised result in tags followed by its note); the new instruction,
 *               opened with the current result when the user undid something
 *
 * `maxTokens` and `responseFormat` are not sent: a reply may be an answer,
 * and a JSON mode would forbid the tags. Throws "step_failed" when a result
 * the transcript needs has no text.
 */
export function followUpRequest(followUp: StepFollowUp, base: AiRequest, options: FollowUpOptions = {}): AiRequest {
  const first = base.messages[0];
  if (!first) throw failed("the request has no first message");
  const messages: AiMessage[] = [first, { role: "assistant", content: textOf(followUp.original, "the first result") }];
  let last = textOf(followUp.original, "the first result");
  followUp.turns.forEach((turn, index) => {
    messages.push({ role: "user", content: turn.instruction });
    if (turn.kind === "answer") {
      messages.push({ role: "assistant", content: turn.text });
    } else {
      last = textOf(turn.output, `revision ${index + 1}`);
      messages.push({ role: "assistant", content: turn.note ? `${tagged(last)}\n${turn.note}` : tagged(last) });
    }
  });
  const current = textOf(followUp.current, "the current result");
  messages.push({
    role: "user",
    content: current === last ? followUp.instruction : `${UNDONE_PREFIX}\n${tagged(current)}\n\n${followUp.instruction}`,
  });
  const note = options.note ? `${FOLLOW_UP_NOTE}\n\n${options.note}` : FOLLOW_UP_NOTE;
  const request: AiRequest = { system: base.system === undefined ? note : `${base.system}\n\n${note}`, messages };
  if (base.temperature !== undefined) request.temperature = base.temperature;
  return request;
}

/** What a reply says so far: nothing yet (`kind: null`), an answer, or a revision. */
export type ParsedFollowUpReply =
  | { kind: null }
  | { kind: "answer"; text: string }
  | { kind: "revision"; text: string; note: string | null };

/** The length of the longest end of `text` that `tag` starts with, so a tag cut in two is not shown. */
function partialTag(text: string, tag: string): number {
  for (let length = Math.min(text.length, tag.length - 1); length > 0; length--) {
    if (tag.startsWith(text.slice(text.length - length))) return length;
  }
  return 0;
}

/**
 * Reads a follow-up reply, as far as it has arrived (`done` false) or whole.
 * A reply is a revision exactly when it starts with `<revised_result>`
 * (leading whitespace allowed); its text runs to `</revised_result>` (the
 * newlines next to the tags removed; to the end when the closing tag never
 * comes), and what follows the closing tag is the note. Anything else is an
 * answer, as written. While what has arrived could still be the start of the
 * opening tag, it says nothing; a partial closing tag at the end is held back.
 */
export function parseFollowUpReply(reply: string, done: boolean): ParsedFollowUpReply {
  const start = reply.replace(/^\s+/, "");
  if (!start.startsWith(REVISED_RESULT_OPEN)) {
    if (!done && REVISED_RESULT_OPEN.startsWith(start)) return { kind: null };
    return { kind: "answer", text: reply };
  }
  const body = start.slice(REVISED_RESULT_OPEN.length);
  const close = body.indexOf(REVISED_RESULT_CLOSE);
  let text: string;
  let note: string | null = null;
  if (close >= 0) {
    text = body.slice(0, close);
    note = body.slice(close + REVISED_RESULT_CLOSE.length).trim() || null;
  } else {
    text = done ? body : body.slice(0, body.length - partialTag(body, REVISED_RESULT_CLOSE));
  }
  text = text.replace(/^[ \t]*\r?\n/, "");
  if (close >= 0 || done) text = text.replace(/\r?\n[ \t]*$/, "");
  return { kind: "revision", text, note };
}

/**
 * The whole follow-up exchange of an AI step, for `core/llm` and for a
 * tool's own step: builds the request from `base` (the request of an
 * ordinary run) with `followUpRequest`, sends it, publishes partials with
 * `context.progress` in the shape of the result, and returns the step's
 * follow-up result. A revision's `output` is `{ text, reasoning, finishReason }`,
 * the shape of `core/llm`'s output. Fails with "step_failed" outside a
 * follow-up, for an empty reply and for an empty revised result.
 */
export async function answerFollowUp(context: StepContext, base: AiRequest, options: FollowUpOptions = {}): Promise<FollowUpResult> {
  const followUp = context.followUp;
  if (!followUp) throw failed("the step is not running for a follow-up");
  const request = followUpRequest(followUp, base, options);
  let streamed = "";
  let reasoning = "";
  const publish = (): void => {
    const parsed = parseFollowUpReply(streamed, false);
    if (parsed.kind === "answer") context.progress({ kind: "answer", text: parsed.text });
    else if (parsed.kind === "revision") {
      context.progress({ kind: "revision", output: { text: parsed.text, reasoning: reasoning || null, finishReason: null }, note: parsed.note });
    }
  };
  const result = await context.host.ai.complete(request, {
    cancel: context.cancel,
    onEvent: (event) => {
      if (event.type === "text") streamed += event.delta;
      else reasoning += event.delta;
      publish();
    },
  });
  const parsed = parseFollowUpReply(result.text, true);
  if (parsed.kind === "revision") {
    if (parsed.text.trim() === "") throw failed("the revised result is empty");
    const output: JsonObject = { text: parsed.text, reasoning: result.reasoning ? result.reasoning : null, finishReason: result.finishReason };
    return { kind: "revision", output, note: parsed.note };
  }
  if (parsed.kind !== "answer" || parsed.text.trim() === "") throw failed("the reply is empty");
  return { kind: "answer", text: parsed.text };
}

