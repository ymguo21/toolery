import { describe, expect, it } from "vitest";
import {
  FOLLOW_UP_NOTE,
  TooleryError,
  UNDONE_PREFIX,
  answerFollowUp,
  createCancelSource,
  followUpRequest,
  parseFollowUpReply,
  type AiCallOptions,
  type AiRequest,
  type AiResult,
  type JsonObject,
  type StepContext,
  type StepFollowUp,
} from "../src/index.ts";

const OPEN = "<revised_result>";
const CLOSE = "</revised_result>";

describe("parseFollowUpReply", () => {
  const reply = `${OPEN}\nHallo Welt\n${CLOSE}\nMore formal now.`;

  it("reads a whole revision: the result between the tags, the note after", () => {
    expect(parseFollowUpReply(reply, true)).toEqual({ kind: "revision", text: "Hallo Welt", note: "More formal now." });
    expect(parseFollowUpReply(`  \n${OPEN}\nline 1\nline 2\n${CLOSE}\n`, true)).toEqual({ kind: "revision", text: "line 1\nline 2", note: null });
    expect(parseFollowUpReply(`${OPEN}x${CLOSE}`, true)).toEqual({ kind: "revision", text: "x", note: null });
  });

  it("takes everything after the opening tag when the closing tag never comes", () => {
    expect(parseFollowUpReply(`${OPEN}\nHallo\nWelt\n`, true)).toEqual({ kind: "revision", text: "Hallo\nWelt", note: null });
  });

  it("reads anything that does not start with the tag as an answer, as written", () => {
    expect(parseFollowUpReply("Because the subject is plural.", true)).toEqual({ kind: "answer", text: "Because the subject is plural." });
    const later = `It could be:\n${OPEN}\nx\n${CLOSE}`;
    expect(parseFollowUpReply(later, true)).toEqual({ kind: "answer", text: later });
    expect(parseFollowUpReply("<revised", true)).toEqual({ kind: "answer", text: "<revised" });
    expect(parseFollowUpReply("<b>bold</b>", false)).toEqual({ kind: "answer", text: "<b>bold</b>" });
  });

  it("says nothing while the start could still be the opening tag", () => {
    for (let length = 0; length < OPEN.length; length++) {
      expect(parseFollowUpReply(` \n${OPEN.slice(0, length)}`, false)).toEqual({ kind: null });
    }
    expect(parseFollowUpReply(OPEN, false)).toEqual({ kind: "revision", text: "", note: null });
  });

  it("gives the same result for a reply cut into two chunks at every position, and never shows a piece of a tag", () => {
    for (let cut = 0; cut <= reply.length; cut++) {
      const partial = parseFollowUpReply(reply.slice(0, cut), false);
      if (partial.kind === null) {
        expect(cut).toBeLessThan(OPEN.length);
        continue;
      }
      expect(partial.kind).toBe("revision");
      if (partial.kind !== "revision") continue;
      expect(partial.text).not.toContain("<");
      expect("Hallo Welt\n".startsWith(partial.text)).toBe(true);
    }
    expect(parseFollowUpReply(reply.slice(0, 20) + reply.slice(20), true)).toEqual(parseFollowUpReply(reply, true));
  });

  it("holds back a partial closing tag at the end of what has arrived", () => {
    expect(parseFollowUpReply(`${OPEN}\nx < y\n</revis`, false)).toEqual({ kind: "revision", text: "x < y\n", note: null });
    expect(parseFollowUpReply(`${OPEN}\nx <`, false)).toEqual({ kind: "revision", text: "x ", note: null });
    expect(parseFollowUpReply(`${OPEN}\nx < y`, false)).toEqual({ kind: "revision", text: "x < y", note: null });
  });

  it("reads an empty revision as empty, for the caller to refuse", () => {
    expect(parseFollowUpReply(`${OPEN}\n${CLOSE}`, true)).toEqual({ kind: "revision", text: "", note: null });
  });
});

const first = { role: "user" as const, content: [{ type: "text" as const, text: "Translate: Hallo" }] };
const base: AiRequest = { system: "Translate.", messages: [first], temperature: 0.2, maxTokens: 100, responseFormat: "json" };
const output = (text: string): JsonObject => ({ text, reasoning: null, finishReason: "stop" });

describe("followUpRequest", () => {
  it("continues the conversation: the prompt, the first result, the new message; the note after the system prompt; no maxTokens or responseFormat", () => {
    const followUp: StepFollowUp = { instruction: "Why 'Hello'?", current: output("Hello"), original: output("Hello"), turns: [] };
    expect(followUpRequest(followUp, base)).toEqual({
      system: `Translate.\n\n${FOLLOW_UP_NOTE}`,
      messages: [first, { role: "assistant", content: "Hello" }, { role: "user", content: "Why 'Hello'?" }],
      temperature: 0.2,
    });
    expect(followUpRequest(followUp, { messages: [first] })).toEqual({
      system: FOLLOW_UP_NOTE,
      messages: [first, { role: "assistant", content: "Hello" }, { role: "user", content: "Why 'Hello'?" }],
    });
  });

  it("replays answers and revisions as they happened, revisions in tags with their note", () => {
    const followUp: StepFollowUp = {
      instruction: "And now shorter",
      current: output("Good day"),
      original: output("Hello"),
      turns: [
        { kind: "answer", instruction: "Why 'Hello'?", text: "It is the usual greeting." },
        { kind: "revision", instruction: "More formal", output: output("Good day to you"), note: "Made it formal.", undone: false },
        { kind: "revision", instruction: "Less wordy", output: output("Good day"), note: null, undone: false },
      ],
    };
    expect(followUpRequest(followUp, base).messages).toEqual([
      first,
      { role: "assistant", content: "Hello" },
      { role: "user", content: "Why 'Hello'?" },
      { role: "assistant", content: "It is the usual greeting." },
      { role: "user", content: "More formal" },
      { role: "assistant", content: `${OPEN}\nGood day to you\n${CLOSE}\nMade it formal.` },
      { role: "user", content: "Less wordy" },
      { role: "assistant", content: `${OPEN}\nGood day\n${CLOSE}` },
      { role: "user", content: "And now shorter" },
    ]);
  });

  it("restates the current result when the user went back past the last one in the conversation", () => {
    const followUp: StepFollowUp = {
      instruction: "Why this word?",
      current: output("Hello"),
      original: output("Hello"),
      turns: [{ kind: "revision", instruction: "More formal", output: output("Good day"), note: null, undone: true }],
    };
    const messages = followUpRequest(followUp, base).messages;
    expect(messages.at(-1)).toEqual({ role: "user", content: `${UNDONE_PREFIX}\n${OPEN}\nHello\n${CLOSE}\n\nWhy this word?` });
    expect(UNDONE_PREFIX).toBe("I went back to an earlier version of the result, so it is now this:");
    expect(UNDONE_PREFIX).not.toMatch(/revise|change/i);
  });

  it("adds a tool's own note after the follow-up note", () => {
    const followUp: StepFollowUp = { instruction: "x", current: output("a"), original: output("a"), turns: [] };
    expect(followUpRequest(followUp, base, { note: "Tool rule." }).system).toBe(`Translate.\n\n${FOLLOW_UP_NOTE}\n\nTool rule.`);
  });

  it("fails with step_failed when a result it needs has no text", () => {
    const bad = (followUp: StepFollowUp): string => {
      try {
        followUpRequest(followUp, base);
      } catch (error) {
        expect((error as TooleryError).info.code).toBe("step_failed");
        return (error as TooleryError).info.message;
      }
      throw new Error("expected a failure");
    };
    expect(bad({ instruction: "x", current: output("a"), original: { text: " " }, turns: [] })).toMatch(/first result/);
    expect(bad({ instruction: "x", current: {}, original: output("a"), turns: [] })).toMatch(/current result/);
    expect(bad({ instruction: "x", current: output("a"), original: output("a"), turns: [{ kind: "revision", instruction: "y", output: {}, note: null, undone: false }] })).toMatch(
      /revision 1/,
    );
  });

  it("is the note the design asked for", () => {
    expect(FOLLOW_UP_NOTE.split("\n\n")).toHaveLength(4);
    expect(FOLLOW_UP_NOTE).toContain(`start your reply with ${OPEN} on a line of its own, then the complete revised result, then ${CLOSE} on a line of its own.`);
    expect(FOLLOW_UP_NOTE).toContain("where requests conflict, the later one wins");
    expect(FOLLOW_UP_NOTE).toContain("Do not change the result unless the user asks for a change.");
  });
});

describe("answerFollowUp", () => {
  function setup(followUp: StepFollowUp | undefined, pieces: string[], reasoning?: string) {
    const requests: AiRequest[] = [];
    const partials: JsonObject[] = [];
    const context: StepContext = {
      host: {
        ai: {
          async complete(request: AiRequest, options?: AiCallOptions): Promise<AiResult> {
            requests.push(request);
            if (reasoning) options?.onEvent?.({ type: "reasoning", delta: reasoning });
            for (const delta of pieces) options?.onEvent?.({ type: "text", delta });
            return { text: pieces.join(""), ...(reasoning ? { reasoning } : {}), finishReason: "stop", provider: "p", model: "m" };
          },
        },
        log: () => {},
        now: () => 0,
      },
      cancel: createCancelSource().token,
      params: {},
      input: { kind: "text", text: "Hallo", source: "selection" },
      settings: { languages: { primary: "en", secondary: "de" }, locale: "en" },
      readText: async () => "",
      progress: (partial) => partials.push(partial),
      ...(followUp ? { followUp } : {}),
    };
    return { context, requests, partials };
  }
  const followUp: StepFollowUp = { instruction: "More formal", current: output("Hello"), original: output("Hello"), turns: [] };

  it("returns an answer, and publishes it as it grows once it cannot be a revision", async () => {
    const { context, partials, requests } = setup(followUp, ["<", "b>Bec", "ause."]);
    expect(await answerFollowUp(context, base)).toEqual({ kind: "answer", text: "<b>Because." });
    expect(partials).toEqual([
      { kind: "answer", text: "<b>Bec" },
      { kind: "answer", text: "<b>Because." },
    ]);
    expect(requests[0]?.maxTokens).toBeUndefined();
  });

  it("returns a revision with the output shape of core/llm, publishing partials without tag pieces", async () => {
    const { context, partials } = setup(followUp, ["<revised_", "result>\nGood ", "day\n</revi", "sed_result>\nFormal."], "thinking");
    expect(await answerFollowUp(context, base)).toEqual({
      kind: "revision",
      output: { text: "Good day", reasoning: "thinking", finishReason: "stop" },
      note: "Formal.",
    });
    expect(partials.map((p) => [(p.output as JsonObject | undefined)?.text, p.note])).toEqual([
      ["Good ", null],
      ["Good day\n", null],
      ["Good day", "Formal."],
    ]);
    expect(partials.every((p) => p.kind === "revision" && (p.output as JsonObject).finishReason === null)).toBe(true);
  });

  it("gives the same result and clean partials wherever the reply is cut into two chunks", async () => {
    const reply = ` ${OPEN}\nGood day\n${CLOSE}\nFormal.`;
    for (let cut = 0; cut <= reply.length; cut++) {
      const { context, partials } = setup(followUp, [reply.slice(0, cut), reply.slice(cut)]);
      expect(await answerFollowUp(context, base)).toEqual({ kind: "revision", output: { text: "Good day", reasoning: null, finishReason: "stop" }, note: "Formal." });
      for (const partial of partials) {
        expect(partial.kind).toBe("revision");
        expect(String((partial.output as JsonObject).text)).not.toMatch(/[<>]/);
      }
    }
  });

  it("fails with step_failed for an empty revision, an empty reply, and outside a follow-up", async () => {
    const code = async (context: StepContext): Promise<string> =>
      answerFollowUp(context, base).then(
        () => "ok",
        (error: TooleryError) => error.info.code,
      );
    expect(await code(setup(followUp, [`${OPEN}\n\n${CLOSE}`]).context)).toBe("step_failed");
    expect(await code(setup(followUp, ["  "]).context)).toBe("step_failed");
    expect(await code(setup(undefined, ["x"]).context)).toBe("step_failed");
  });
});
