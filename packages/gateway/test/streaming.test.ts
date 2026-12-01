import { describe, expect, it } from "vitest";
import { ask, concat, testProvider, every, harness, perChar, randomCuts, run, runError, sse } from "./helpers.ts";

function cuttings(body: string): [string, string[]][] {
  return [
    ["whole", [body]],
    ["per character", perChar(body)],
    ["every 7", every(body, 7)],
    ["random 1", randomCuts(body, 1)],
    ["random 2", randomCuts(body, 2)],
    ["random 3", randomCuts(body, 3)],
  ];
}

// ───────────────────────────── OpenAI-compatible ─────────────────────────────

const OPENAI_BODY = [
  ": OPENROUTER PROCESSING",
  "",
  sse([
    { id: "1", model: "gpt-x-2025", choices: [], prompt_filter_results: [] },
    { id: "1", model: "gpt-x-2025", choices: [{ index: 0, delta: { role: "assistant", content: "" } }] },
    { id: "1", model: "gpt-x-2025", choices: [{ index: 0, delta: { content: "Hello" } }] },
    { id: "1", model: "gpt-x-2025", choices: [{ index: 0, delta: { content: ", 世界" } }] },
    // The last text shares a chunk with finish_reason.
    { id: "1", model: "gpt-x-2025", choices: [{ index: 0, delta: { content: "!" }, finish_reason: "stop" }] },
    { id: "1", model: "gpt-x-2025", choices: [], usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 } },
    "[DONE]",
  ]),
].join("\n");

describe("OpenAI-compatible stream", () => {
  it.each(cuttings(OPENAI_BODY))("parses the stream cut %s", async (_name, chunks) => {
    const h = harness(testProvider("openai-compatible"));
    const { result, events } = await run(h, ask("hi"), { chunks, headers: { "content-type": "text/event-stream" } });
    expect(result).toEqual({
      text: "Hello, 世界!",
      finishReason: "stop",
      usage: { inputTokens: 12, outputTokens: 4 },
      provider: "p",
      model: "gpt-x-2025",
    });
    expect(concat(events, "text")).toBe(result.text);
  });

  it("reads reasoning from reasoning_content, reasoning, and reasoning_details", async () => {
    const h = harness(testProvider("openai-compatible"));
    const body = sse([
      { choices: [{ delta: { reasoning_content: "Step 1. " } }] },
      { choices: [{ delta: { reasoning: "Step 2. " } }] },
      { choices: [{ delta: { reasoning_details: [{ type: "reasoning.text", text: "Step 3." }] } }] },
      // OpenRouter sends `reasoning` and `reasoning_details` together; only one is used.
      { choices: [{ delta: { reasoning: " Step 4.", reasoning_details: [{ type: "reasoning.text", text: " Step 4." }] } }] },
      { choices: [{ delta: { content: "Answer" }, finish_reason: "stop" }] },
      "[DONE]",
    ]);
    const { result, events } = await run(h, ask("q"), { chunks: perChar(body) });
    expect(result.reasoning).toBe("Step 1. Step 2. Step 3. Step 4.");
    expect(result.text).toBe("Answer");
    expect(concat(events, "reasoning")).toBe(result.reasoning);
  });

  it("separates think tags in the content, cut at every position", async () => {
    const body = sse([
      { choices: [{ delta: { content: "<thi" } }] },
      { choices: [{ delta: { content: "nk>\nLet me think" } }] },
      { choices: [{ delta: { content: " about it.</th" } }] },
      { choices: [{ delta: { content: "ink>\n\nThe answer" } }] },
      { choices: [{ delta: { content: " is 42." }, finish_reason: "stop" }] },
      "[DONE]",
    ]);
    for (const [, chunks] of cuttings(body)) {
      const h = harness(testProvider("openai-compatible"));
      const { result, events } = await run(h, ask("q"), { chunks });
      expect(result.text).toBe("The answer is 42.");
      expect(result.reasoning).toBe("Let me think about it.");
      expect(concat(events, "text")).toBe(result.text);
      expect(concat(events, "reasoning")).toBe(result.reasoning);
      for (const event of events) if (event.type === "text") expect(event.delta).not.toContain("<");
    }
  });

  it("treats think tags as text once the provider has a reasoning field", async () => {
    const h = harness(testProvider("openai-compatible"));
    const body = sse([
      { choices: [{ delta: { reasoning_content: "native" } }] },
      { choices: [{ delta: { content: "<think>literal</think> text" }, finish_reason: "stop" }] },
    ]);
    const { result } = await run(h, ask("q"), { chunks: [body] });
    expect(result.reasoning).toBe("native");
    expect(result.text).toBe("<think>literal</think> text");
  });

  it("reads content given as typed parts (thinking and text)", async () => {
    const h = harness(testProvider("openai-compatible"));
    const body = sse([
      { choices: [{ delta: { content: [{ type: "thinking", thinking: [{ type: "text", text: "hmm" }] }] } }] },
      { choices: [{ delta: { content: [{ type: "text", text: "Done" }] }, finish_reason: "stop" }] },
    ]);
    const { result } = await run(h, ask("q"), { chunks: [body] });
    expect(result).toMatchObject({ text: "Done", reasoning: "hmm" });
  });

  it.each([
    ["length", "length"],
    ["content_filter", "content_filter"],
    ["tool_calls", "other"],
    ["stop", "stop"],
  ] as const)("maps finish_reason %s to %s", async (raw, mapped) => {
    const h = harness(testProvider("openai-compatible"));
    const body = sse([{ choices: [{ delta: { content: "partial" }, finish_reason: raw }] }]);
    const { result } = await run(h, ask("q"), { chunks: [body] });
    expect(result.finishReason).toBe(mapped);
  });

  it("shows a refusal as text with finishReason content_filter", async () => {
    const h = harness(testProvider("openai-compatible"));
    const body = sse([{ choices: [{ delta: { refusal: "I can't help with that." } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }]);
    const { result } = await run(h, ask("q"), { chunks: [body] });
    expect(result).toMatchObject({ text: "I can't help with that.", finishReason: "content_filter" });
  });

  it("accepts a stream that ends with [DONE] but no finish_reason, and one with finish_reason but no [DONE]", async () => {
    const h = harness(testProvider("openai-compatible"));
    let out = await run(h, ask("q"), { chunks: [sse([{ choices: [{ delta: { content: "a" } }] }, "[DONE]"])] });
    expect(out.result).toMatchObject({ text: "a", finishReason: "stop" });
    out = await run(h, ask("q"), { chunks: [sse([{ choices: [{ delta: { content: "b" }, finish_reason: "stop" }] }])] });
    expect(out.result).toMatchObject({ text: "b", finishReason: "stop" });
  });

  it("accepts a server that ignored stream:true and sent one JSON body", async () => {
    const h = harness(testProvider("openai-compatible"));
    const body = JSON.stringify({
      model: "m-real",
      choices: [{ index: 0, message: { role: "assistant", content: "Whole answer", reasoning_content: "why" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 3, completion_tokens: 2 },
    });
    const { result, events } = await run(h, ask("q"), { chunks: every(body, 10), headers: { "content-type": "application/json" } });
    expect(result).toEqual({
      text: "Whole answer",
      reasoning: "why",
      finishReason: "stop",
      usage: { inputTokens: 3, outputTokens: 2 },
      provider: "p",
      model: "m-real",
    });
    expect(concat(events, "text")).toBe("Whole answer");
  });

  it("skips events that are not JSON", async () => {
    const h = harness(testProvider("openai-compatible"));
    const body = `data: keep-alive\n\n${sse([{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }])}`;
    const { result } = await run(h, ask("q"), { chunks: [body] });
    expect(result.text).toBe("ok");
    expect(h.logs.some((entry) => entry.level === "warn")).toBe(true);
  });

  it("fails when the stream stops mid-event without finishing", async () => {
    const h = harness(testProvider("openai-compatible"));
    const body = `${sse([{ choices: [{ delta: { content: "half" } }] }])}data: {"choices":[{"delta":{"content":" more`;
    const error = await runError(h, ask("q"), { chunks: [body] });
    expect(error.info).toMatchObject({ code: "network", retryable: true, provider: "p" });
  });

  it("fails on an empty 200 body", async () => {
    const h = harness(testProvider("openai-compatible"));
    const error = await runError(h, ask("q"), { chunks: [] });
    expect(error.info.code).toBe("network");
  });
});

// ───────────────────────────── Anthropic ─────────────────────────────

const ANTHROPIC_EVENTS: object[] = [
  { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", content: [], model: "claude-real", stop_reason: null, usage: { input_tokens: 25, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
  { type: "ping" },
  { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Consider " } },
  { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "the input." } },
  { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "EqQBCg==" } },
  { type: "content_block_stop", index: 0 },
  { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Bonjour" } },
  { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: " le monde" } },
  { type: "content_block_stop", index: 1 },
  { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 15 } },
  { type: "message_stop" },
];

describe("Anthropic stream", () => {
  const body = sse(ANTHROPIC_EVENTS, { eventNames: true });
  it.each(cuttings(body))("parses the stream cut %s", async (_name, chunks) => {
    const h = harness(testProvider("anthropic"));
    const { result, events } = await run(h, ask("hi"), { chunks });
    expect(result).toEqual({
      text: "Bonjour le monde",
      reasoning: "Consider the input.",
      finishReason: "stop",
      usage: { inputTokens: 25, outputTokens: 15 },
      provider: "p",
      model: "claude-real",
    });
    expect(concat(events, "text")).toBe(result.text);
    expect(concat(events, "reasoning")).toBe(result.reasoning);
  });

  it("works with CRLF line endings", async () => {
    const h = harness(testProvider("anthropic"));
    const { result } = await run(h, ask("hi"), { chunks: perChar(sse(ANTHROPIC_EVENTS, { eventNames: true, newline: "\r\n" })) });
    expect(result.text).toBe("Bonjour le monde");
  });

  it("does not split think tags in Anthropic text", async () => {
    const h = harness(testProvider("anthropic"));
    const { result } = await run(h, ask("hi"), {
      chunks: [
        sse([
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "<think>x</think>y" } },
          { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 3 } },
          { type: "message_stop" },
        ]),
      ],
    });
    expect(result.text).toBe("<think>x</think>y");
    expect(result.reasoning).toBeUndefined();
  });

  it.each([
    ["max_tokens", "length"],
    ["model_context_window_exceeded", "length"],
    ["stop_sequence", "stop"],
    ["tool_use", "other"],
    ["pause_turn", "other"],
  ] as const)("maps stop_reason %s to %s", async (raw, mapped) => {
    const h = harness(testProvider("anthropic"));
    const { result } = await run(h, ask("hi"), {
      chunks: [
        sse([
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "t" } },
          { type: "message_delta", delta: { stop_reason: raw } },
          { type: "message_stop" },
        ]),
      ],
    });
    expect(result.finishReason).toBe(mapped);
  });

  it("fails with content_filter when the model refuses before writing anything", async () => {
    const h = harness(testProvider("anthropic"));
    const error = await runError(h, ask("hi"), {
      chunks: [sse([{ type: "message_delta", delta: { stop_reason: "refusal" } }, { type: "message_stop" }])],
    });
    expect(error.info).toMatchObject({ code: "content_filter", retryable: false });
  });

  it("keeps partial text when the model refuses midway", async () => {
    const h = harness(testProvider("anthropic"));
    const { result } = await run(h, ask("hi"), {
      chunks: [
        sse([
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Partial" } },
          { type: "message_delta", delta: { stop_reason: "refusal" } },
          { type: "message_stop" },
        ]),
      ],
    });
    expect(result).toMatchObject({ text: "Partial", finishReason: "content_filter" });
  });

  it("reads a non-streamed message body", async () => {
    const h = harness(testProvider("anthropic"));
    const body = JSON.stringify({
      type: "message",
      model: "claude-real",
      content: [
        { type: "thinking", thinking: "plan", signature: "s" },
        { type: "text", text: "Answer" },
      ],
      stop_reason: "end_turn",
      usage: { input_tokens: 5, output_tokens: 6 },
    });
    const { result } = await run(h, ask("hi"), { chunks: [body] });
    expect(result).toEqual({
      text: "Answer",
      reasoning: "plan",
      finishReason: "stop",
      usage: { inputTokens: 5, outputTokens: 6 },
      provider: "p",
      model: "claude-real",
    });
  });

  it("fails when the stream ends before message_stop or a stop reason", async () => {
    const h = harness(testProvider("anthropic"));
    const error = await runError(h, ask("hi"), { chunks: [sse(ANTHROPIC_EVENTS.slice(0, 9))] });
    expect(error.info.code).toBe("network");
  });
});

// ───────────────────────────── Gemini ─────────────────────────────

const GEMINI_CHUNKS: object[] = [
  {
    candidates: [{ content: { role: "model", parts: [{ text: "Thinking about it", thought: true }] }, index: 0 }],
    usageMetadata: { promptTokenCount: 8, totalTokenCount: 8 },
    modelVersion: "gemini-real",
  },
  {
    candidates: [{ content: { role: "model", parts: [{ text: "Hola" }] }, index: 0 }],
    usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 1, thoughtsTokenCount: 5 },
    modelVersion: "gemini-real",
  },
  {
    // The last chunk carries text and finishReason together.
    candidates: [{ content: { role: "model", parts: [{ text: " mundo", thoughtSignature: "abc" }] }, finishReason: "STOP", index: 0 }],
    usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 3, thoughtsTokenCount: 5, totalTokenCount: 16 },
    modelVersion: "gemini-real",
  },
];

describe("Gemini stream", () => {
  const body = sse(GEMINI_CHUNKS, { newline: "\r\n" });
  it.each(cuttings(body))("parses the stream cut %s", async (_name, chunks) => {
    const h = harness(testProvider("gemini"));
    const { result, events } = await run(h, ask("hi"), { chunks });
    expect(result).toEqual({
      text: "Hola mundo",
      reasoning: "Thinking about it",
      finishReason: "stop",
      usage: { inputTokens: 8, outputTokens: 8 },
      provider: "p",
      model: "gemini-real",
    });
    expect(concat(events, "text")).toBe(result.text);
  });

  it.each([
    ["MAX_TOKENS", "length"],
    ["SAFETY", "content_filter"],
    ["RECITATION", "content_filter"],
    ["OTHER", "other"],
    ["MALFORMED_FUNCTION_CALL", "other"],
  ] as const)("maps finishReason %s to %s", async (raw, mapped) => {
    const h = harness(testProvider("gemini"));
    const { result } = await run(h, ask("hi"), {
      chunks: [sse([{ candidates: [{ content: { parts: [{ text: "part" }] }, finishReason: raw }] }])],
    });
    expect(result.finishReason).toBe(mapped);
  });

  it("fails with content_filter when the prompt is blocked", async () => {
    const h = harness(testProvider("gemini"));
    const error = await runError(h, ask("hi"), {
      chunks: [sse([{ promptFeedback: { blockReason: "SAFETY" }, usageMetadata: { promptTokenCount: 3 } }])],
    });
    expect(error.info).toMatchObject({ code: "content_filter", retryable: false, detail: { blockReason: "SAFETY" } });
  });

  it("fails with content_filter when the answer is blocked before any text", async () => {
    const h = harness(testProvider("gemini"));
    const error = await runError(h, ask("hi"), { chunks: [sse([{ candidates: [{ finishReason: "SAFETY" }] }])] });
    expect(error.info.code).toBe("content_filter");
  });

  it("reads a JSON array body (a proxy that dropped alt=sse)", async () => {
    const h = harness(testProvider("gemini"));
    const { result } = await run(h, ask("hi"), { chunks: every(JSON.stringify(GEMINI_CHUNKS), 13) });
    expect(result).toMatchObject({ text: "Hola mundo", reasoning: "Thinking about it", finishReason: "stop" });
  });

  it("fails when the stream ends without a finishReason", async () => {
    const h = harness(testProvider("gemini"));
    const error = await runError(h, ask("hi"), { chunks: [sse(GEMINI_CHUNKS.slice(0, 2))] });
    expect(error.info.code).toBe("network");
  });
});
