/**
 * A scripted AiClient: deterministic answers per tool, streamed in small
 * pieces, so every interaction can be shown and tested without credentials.
 */

import {
  REVISED_RESULT_CLOSE,
  REVISED_RESULT_OPEN,
  TooleryError,
  UNDONE_PREFIX,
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

/** The reply of the table tool: a small GFM table with aligned columns and a line break in a cell. */
export const FAKE_TABLE_REPLY = "| Item | Qty | Price |\n| :--- | ---: | ---: |\n| Apples | 3 | 1,20 € |\n| Pears<br>(Conference) | 12 | 0,95 € |";

/** The answer to an `explain` event. The first line is the necessity the review view understands. */
export const FAKE_EXPLANATION = "[required]\nThis is a fixed explanation from the development host. A real model would explain why the edit is needed.";

/** The answer of the explain tool, whatever the input: short Markdown with a list, code and math, as the prompt asks for. */
export const FAKE_EXPLAIN_ANSWER =
  "This is a fixed explanation from the development host's fake AI.\n\n- A real model would say what the text is and what it means, starting with the answer.\n- It keeps names and `code` as they are, and writes math as $e^{i\\pi} + 1 = 0$.";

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

/**
 * The fake's revised result: the current one, with the request noted where
 * the tool shows it: inside `<result>` tags when the result has them, as
 * `\text{…}` after the formula for formula-latex (whose clean-up drops prose).
 */
export function fakeRevision(current: string, request: string, toolId = ""): string {
  if (toolId === "formula-latex") {
    const fence = /```[^\n]*\n([\s\S]*?)\n```/.exec(current);
    const latex = (fence ? fence[1]! : current).trim().replace(/^\$\$|\$\$$/g, "").trim();
    return `${latex} \\quad \\text{(revised as asked: ${request.trim().replace(/[\\{}$&#^_%~]/g, "")})}`;
  }
  const noted = `[Revised as asked: ${request.trim()}]`;
  const close = current.lastIndexOf("</result>");
  return close >= 0 ? `${current.slice(0, close)} ${noted}${current.slice(close)}` : `${current}\n\n${noted}`;
}

/** The note the fake adds after a revision. */
export const FAKE_REVISION_NOTE = "Changed as asked (development host's fake AI).";

/** The fake's answer to the `n`th follow-up message about a result. */
export function fakeFollowUpAnswer(question: string, n: number): string {
  return `A fixed answer from the development host's fake AI to follow-up message ${n}: “${question.trim()}”. A real model would answer it from the result above.`;
}

const QUESTION_START = /^(what|why|how|when|where|which|who|whose|is|are|was|were|can|could|does|do|did|should|would|will|什么|为什么|为何|怎么|怎样|如何|哪|谁|是不是|是否|能否)/i;

/** Whether the fake takes a follow-up message for a question: it ends with a question mark or starts with a question word. */
export function looksLikeQuestion(message: string): boolean {
  const text = message.trim();
  return /[?？]$/.test(text) || QUESTION_START.test(text);
}

const TAGGED = new RegExp(`${REVISED_RESULT_OPEN}\\n([\\s\\S]*?)\\n${REVISED_RESULT_CLOSE}`);

/**
 * A follow-up (a request with more than one message, as `answerFollowUp`
 * sends): a question gets a fixed answer that names it; anything else a
 * revision of the current result (the result restated in the last message
 * after an undo, else the latest revised result, else the first reply) with
 * the request noted, and a short note.
 */
function followUpReply(toolId: string, request: AiRequest): string {
  const messages = request.messages;
  const last = messageText(messages[messages.length - 1]);
  const restated = last.startsWith(UNDONE_PREFIX) ? TAGGED.exec(last) : null;
  const instruction = restated ? last.slice(last.indexOf(REVISED_RESULT_CLOSE) + REVISED_RESULT_CLOSE.length).trim() : last;
  if (looksLikeQuestion(instruction)) return fakeFollowUpAnswer(instruction, messages.filter((m) => m.role === "user").length - 1);
  let current = restated?.[1] ?? messageText(messages[1]);
  if (!restated) {
    for (const message of messages.slice(2)) {
      const revised = message.role === "assistant" ? TAGGED.exec(messageText(message)) : null;
      if (revised) current = revised[1]!;
    }
  }
  return `${REVISED_RESULT_OPEN}\n${fakeRevision(current, instruction, toolId)}\n${REVISED_RESULT_CLOSE}\n${FAKE_REVISION_NOTE}`;
}

/** The scripted answer for one request of one tool. */
export function fakeAnswer(toolId: string, request: AiRequest): string {
  if (request.messages.length > 1) return followUpReply(toolId, request);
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
    case "explain":
      return FAKE_EXPLAIN_ANSWER;
    case "table-extract":
      return FAKE_TABLE_REPLY;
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
