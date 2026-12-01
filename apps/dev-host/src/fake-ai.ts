/**
 * A scripted AiClient: deterministic answers per tool, streamed in small
 * pieces, so every interaction can be shown and tested without credentials.
 */

import {
  TooleryError,
  type AiCallOptions,
  type AiClient,
  type AiFinishReason,
  type AiMessage,
  type AiRequest,
  type AiResult,
  type HostTimers,
} from "@toolery/protocol";

export const FAKE_PROVIDER = "fake";

/** The answer of the translate tool, whatever the input. */
export const FAKE_TRANSLATION = "这是开发宿主的假译文。\n\n它总是相同的，用来演示流式输出、复制和写回。";

/** The reply of the formula tool: fenced and delimited, so the clean-up step has work to do. */
export const FAKE_LATEX_REPLY = "Here is the LaTeX:\n\n```latex\n$$\\int_0^1 x^2 \\, dx = \\frac{1}{3}$$\n```";

/** What the clean-up step should make of {@link FAKE_LATEX_REPLY}. */
export const FAKE_LATEX = "\\int_0^1 x^2 \\, dx = \\frac{1}{3}";

/** The answer to an `explain` event. The first line is the badge the review view understands. */
export const FAKE_EXPLANATION = "[required]\nThis is a fixed explanation from the development host. A real model would explain why the edit is needed.";

/** Any other request. */
export const FAKE_GENERIC = "This is a fixed answer from the development host's fake AI.";

/**
 * Replacements the fake grammar fix makes, in order. Latin words match whole
 * words only.
 */
export const GRAMMAR_REPLACEMENTS: readonly { from: RegExp; to: string }[] = [
  { from: /\bteh\b/g, to: "the" },
  { from: /\bdont\b/g, to: "don't" },
  { from: /\brecieve\b/g, to: "receive" },
  { from: /\balot\b/g, to: "a lot" },
  { from: /\btheir is\b/g, to: "there is" },
  { from: /的的/g, to: "的" },
];

/** Applies {@link GRAMMAR_REPLACEMENTS}. */
export function fakeGrammarFix(text: string): string {
  let out = text;
  for (const { from, to } of GRAMMAR_REPLACEMENTS) out = out.replace(from, to);
  return out;
}

function messageText(message: AiMessage | undefined): string {
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

const PROOFREAD = /<proofread_source>([\s\S]*?)<\/proofread_source>/;

/** What `core/llm` asks for on a revise follow-up (`reviseRequest` in the protocol package; Formula to LaTeX adds a note after the first paragraph). */
const REVISE = /^Revise your previous reply as requested below\.[\s\S]*\nRequest: ([\s\S]*)$/;

/** The fake's version of a revised reply: the previous one, with the request noted below it. */
export function fakeRevision(previous: string, request: string): string {
  return `${previous}\n\n[Revised as asked: ${request.trim()}]`;
}

/** The fake's answer to the `n`th follow-up question about a result. */
export function fakeFollowUpAnswer(question: string, n: number): string {
  return `A fixed answer from the development host's fake AI to follow-up question ${n}: “${question.trim()}”. A real model would answer it from the result above.`;
}

/**
 * A request with earlier turns (a follow-up): the last message is the new
 * request, the one before it the model's previous reply. A revise request
 * gets the previous reply back with the request noted; a question gets a
 * fixed answer that names it.
 */
function followUpAnswer(request: AiRequest): string {
  const messages = request.messages;
  const last = messageText(messages[messages.length - 1]);
  const revise = REVISE.exec(last);
  if (revise) return fakeRevision(messageText(messages[messages.length - 2]), revise[1]!);
  const questions = messages.filter((message) => message.role === "user").length - 1;
  return fakeFollowUpAnswer(last, questions);
}

/** The scripted answer for one request of one tool. */
export function fakeAnswer(toolId: string, request: AiRequest): string {
  if (request.messages.length > 1) return followUpAnswer(request);
  const prompt = messageText(request.messages[request.messages.length - 1]);
  switch (toolId) {
    case "translate":
      return FAKE_TRANSLATION;
    case "grammar-review": {
      const source = PROOFREAD.exec(prompt);
      return source ? `<result>${fakeGrammarFix(source[1]!)}</result>` : FAKE_EXPLANATION;
    }
    case "formula-latex":
      return FAKE_LATEX_REPLY;
    default:
      return FAKE_GENERIC;
  }
}

export interface FakeAiOptions {
  timers: HostTimers;
  /** Characters per streamed piece. Default 4. */
  chunkSize?: number;
  /** Pause between pieces. Default 25 ms; 0 still yields between pieces. */
  delayMs?: number;
  /** Ends every answer this way. "length" also cuts the answer in half, as a truncated reply would be. */
  finishReason?: AiFinishReason;
  /** Overrides the scripted answer; return undefined to keep it. */
  answer?: (toolId: string, request: AiRequest) => string | undefined;
}

/** A fake AiClient for one tool. */
export function createFakeAi(toolId: string, options: FakeAiOptions): AiClient {
  const chunkSize = Math.max(1, options.chunkSize ?? 4);
  const delayMs = Math.max(0, options.delayMs ?? 25);
  const pause = (cancel: AiCallOptions["cancel"]): Promise<void> =>
    new Promise((resolve, reject) => {
      let unsubscribe = (): void => {};
      const handle = options.timers.setTimeout(() => {
        unsubscribe();
        resolve();
      }, delayMs);
      if (cancel) {
        unsubscribe = cancel.onCancel(() => {
          options.timers.clearTimeout(handle);
          reject(new TooleryError({ code: "cancelled", message: "Cancelled", provider: FAKE_PROVIDER }));
        });
      }
    });

  return {
    async complete(request: AiRequest, callOptions: AiCallOptions = {}): Promise<AiResult> {
      const { cancel, onEvent } = callOptions;
      cancel?.throwIfCancelled();
      let text = options.answer?.(toolId, request) ?? fakeAnswer(toolId, request);
      const finishReason = options.finishReason ?? "stop";
      const characters = Array.from(text);
      if (finishReason === "length") text = characters.slice(0, Math.ceil(characters.length / 2)).join("");
      const pieces = Array.from(text);
      for (let i = 0; i < pieces.length; i += chunkSize) {
        await pause(cancel);
        onEvent?.({ type: "text", delta: pieces.slice(i, i + chunkSize).join("") });
      }
      await pause(cancel);
      const input = (request.system ?? "").length + request.messages.reduce((sum, m) => sum + messageText(m).length, 0);
      return {
        text,
        finishReason,
        usage: { inputTokens: Math.ceil(input / 4), outputTokens: Math.ceil(text.length / 4) },
        provider: FAKE_PROVIDER,
        model: FAKE_PROVIDER,
      };
    },
  };
}
