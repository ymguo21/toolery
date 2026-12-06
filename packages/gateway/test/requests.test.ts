import { describe, expect, it } from "vitest";
import type { AiRequest } from "@toolery/protocol";
import { anthropicRejectsTemperature, isOpenAiReasoningModel } from "../src/index.ts";
import { testProvider, flush, harness, IMAGE, type Harness } from "./helpers.ts";

/** Provider defaults the requests below do or do not override. */
const DEFAULTS = { temperature: 0.3, maxTokens: 1000 };

/** Starts a call, returns the captured request, and leaves the call pending. */
async function capture(h: Harness, request: AiRequest) {
  const promise = h.gateway.complete(request);
  promise.catch(() => {});
  await flush();
  return h.transport.last();
}

const withImage: AiRequest = {
  system: "Convert to LaTeX.",
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: "Here:" },
        { type: "image", image: IMAGE },
      ],
    },
  ],
};

describe("OpenAI-compatible request", () => {
  it("puts the system prompt first, streams, and asks for usage", async () => {
    const h = harness(testProvider("openai-compatible", "gpt-4.1"));
    const call = await capture(h, {
      system: "Be brief.",
      messages: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello" },
        { role: "user", content: "Translate" },
      ],
    });
    expect(call.request).toMatchObject({
      providerId: "p",
      method: "POST",
      url: "https://api.example.com/v1/chat/completions",
      timeoutMs: 60_000,
      idleTimeoutMs: 90_000,
    });
    expect(call.request.headers).toMatchObject({ "content-type": "application/json" });
    expect(call.body).toEqual({
      model: "gpt-4.1",
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello" },
        { role: "user", content: "Translate" },
      ],
      stream: true,
      stream_options: { include_usage: true },
    });
  });

  it("sends images as data URLs in content parts", async () => {
    const h = harness(testProvider("openai-compatible", "gpt-4.1"));
    const call = await capture(h, withImage);
    expect(call.body.messages).toEqual([
      { role: "system", content: "Convert to LaTeX." },
      {
        role: "user",
        content: [
          { type: "text", text: "Here:" },
          { type: "image_url", image_url: { url: "data:image/png;base64,BASE64-img1" } },
        ],
      },
    ]);
    expect(h.images.requests).toEqual([{ image: IMAGE, options: { maxEdge: 1568 } }]);
  });

  it("uses request values over provider defaults and leaves unset values out", async () => {
    const h = harness(testProvider("openai-compatible", "gpt-4.1", DEFAULTS));
    let call = await capture(h, { messages: [{ role: "user", content: "x" }] });
    expect(call.body).toMatchObject({ temperature: 0.3, max_tokens: 1000 });
    call = await capture(h, { temperature: 0, maxTokens: 50, messages: [{ role: "user", content: "x" }] });
    expect(call.body).toMatchObject({ temperature: 0, max_tokens: 50 });
    call = await capture(harness(testProvider("openai-compatible", "gpt-4.1")), { messages: [{ role: "user", content: "x" }] });
    expect(call.body).not.toHaveProperty("temperature");
    expect(call.body).not.toHaveProperty("max_tokens");
    expect(call.body).not.toHaveProperty("response_format");
  });

  it("ignores NaN and non-positive token limits", async () => {
    const h = harness(testProvider("openai-compatible", "gpt-4.1"));
    const call = await capture(h, { temperature: Number.NaN, maxTokens: 0, messages: [{ role: "user", content: "x" }] });
    expect(call.body).not.toHaveProperty("temperature");
    expect(call.body).not.toHaveProperty("max_tokens");
  });

  it("omits temperature and uses max_completion_tokens for reasoning models", async () => {
    const h = harness(testProvider("openai-compatible", "o4-mini", DEFAULTS));
    const call = await capture(h, { messages: [{ role: "user", content: "x" }] });
    expect(call.body).not.toHaveProperty("temperature");
    expect(call.body).not.toHaveProperty("max_tokens");
    expect(call.body.max_completion_tokens).toBe(1000);
  });

  it("asks for a JSON object and makes sure the prompt says JSON", async () => {
    const h = harness(testProvider("openai-compatible", "gpt-4.1"));
    let call = await capture(h, { system: "Extract fields.", responseFormat: "json", messages: [{ role: "user", content: "x" }] });
    expect(call.body.response_format).toEqual({ type: "json_object" });
    expect(call.body.messages).toEqual([
      { role: "system", content: "Extract fields.\n\nRespond with a single JSON object and nothing else." },
      { role: "user", content: "x" },
    ]);
    call = await capture(h, { system: "Answer in JSON.", responseFormat: "json", messages: [{ role: "user", content: "x" }] });
    expect((call.body.messages as { content: string }[])[0]?.content).toBe("Answer in JSON.");
    call = await capture(h, { responseFormat: "json", messages: [{ role: "user", content: "x" }] });
    expect((call.body.messages as { role: string; content: string }[])[0]).toEqual({
      role: "system",
      content: "Respond with a single JSON object and nothing else.",
    });
  });

  it("passes the provider's extra headers through", async () => {
    const h = harness(testProvider("openai-compatible", "m", { headers: { "OpenAI-Organization": "org-1" } }));
    const call = await capture(h, { messages: [{ role: "user", content: "x" }] });
    expect(call.request.headers).toMatchObject({ "OpenAI-Organization": "org-1", "content-type": "application/json" });
  });

  it("uses custom timeouts and image size", async () => {
    const h = harness(testProvider("openai-compatible"), { timeouts: { firstByteMs: 5000, idleMs: 7000 }, imageMaxEdge: 1000 });
    const call = await capture(h, withImage);
    expect(call.request).toMatchObject({ timeoutMs: 5000, idleTimeoutMs: 7000 });
    expect(h.images.requests[0]?.options).toEqual({ maxEdge: 1000 });
  });

  it("recognises OpenAI reasoning model names", () => {
    for (const name of ["o1", "o3-mini", "o4-mini-2025-04-16", "gpt-5", "gpt-5-mini", "gpt-5.1", "gpt-6-luna", "openai/o3", "GPT-5"]) {
      expect(isOpenAiReasoningModel(name)).toBe(true);
    }
    for (const name of ["gpt-4o", "gpt-4.1-mini", "gpt-3.5-turbo", "deepseek-chat", "deepseek-reasoner", "qwen3", "omni-x", "o"]) {
      expect(isOpenAiReasoningModel(name)).toBe(false);
    }
  });
});

describe("Anthropic request", () => {
  it("puts the system prompt at the top level and always sends max_tokens", async () => {
    const h = harness(testProvider("anthropic", "claude-3-5-haiku-latest"));
    const call = await capture(h, { system: "Be brief.", messages: [{ role: "user", content: "Hi" }] });
    expect(call.request.url).toBe("https://api.anthropic.example/v1/messages");
    expect(call.request.headers).toMatchObject({ "anthropic-version": "2023-06-01", "content-type": "application/json" });
    expect(call.body).toEqual({
      model: "claude-3-5-haiku-latest",
      max_tokens: 8192,
      messages: [{ role: "user", content: "Hi" }],
      stream: true,
      system: "Be brief.",
    });
  });

  it("sends images as base64 sources", async () => {
    const h = harness(testProvider("anthropic", "claude-sonnet-4-5"));
    const call = await capture(h, withImage);
    expect(call.body.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Here:" },
          { type: "image", source: { type: "base64", media_type: "image/png", data: "BASE64-img1" } },
        ],
      },
    ]);
    expect(call.body.system).toBe("Convert to LaTeX.");
  });

  it("applies defaults, clamps temperature to 0..1, and has no JSON mode field", async () => {
    const h = harness(testProvider("anthropic", "claude-sonnet-4-5", DEFAULTS));
    let call = await capture(h, { messages: [{ role: "user", content: "x" }] });
    expect(call.body).toMatchObject({ temperature: 0.3, max_tokens: 1000 });
    call = await capture(h, { temperature: 1.6, responseFormat: "json", messages: [{ role: "user", content: "x" }] });
    expect(call.body.temperature).toBe(1);
    expect(call.body).not.toHaveProperty("response_format");
    expect(call.body.system).toBe("Respond with a single JSON object and nothing else.");
  });

  it("leaves temperature out for models that reject it", async () => {
    const h = harness(testProvider("anthropic", "claude-sonnet-5-5", DEFAULTS));
    const call = await capture(h, { messages: [{ role: "user", content: "x" }] });
    expect(call.body).not.toHaveProperty("temperature");
    expect(call.body.max_tokens).toBe(1000);
  });

  it("knows which models reject temperature", () => {
    for (const name of ["claude-opus-4-7", "claude-sonnet-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5", "claude-fable-5-2", "anthropic/claude-sonnet-5.5", "claude-mythos-preview"]) {
      expect(anthropicRejectsTemperature(name)).toBe(true);
    }
    for (const name of ["claude-3-5-haiku-latest", "claude-sonnet-4-5", "claude-haiku-4-5-20251001", "claude-sonnet-4-20250514", "claude-opus-4-6", "my-alias"]) {
      expect(anthropicRejectsTemperature(name)).toBe(false);
    }
  });
});

describe("Gemini request", () => {
  it("puts the model in the URL, uses systemInstruction and model role", async () => {
    const h = harness(testProvider("gemini", "gemini-2.5-flash"));
    const call = await capture(h, {
      system: "Be brief.",
      messages: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello" },
        { role: "user", content: "More" },
      ],
    });
    expect(call.request.url).toBe("https://gemini.example/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse");
    expect(call.body).toEqual({
      contents: [
        { role: "user", parts: [{ text: "Hi" }] },
        { role: "model", parts: [{ text: "Hello" }] },
        { role: "user", parts: [{ text: "More" }] },
      ],
      systemInstruction: { parts: [{ text: "Be brief." }] },
    });
  });

  it("sends images as inlineData", async () => {
    const h = harness(testProvider("gemini", "gemini-2.5-flash"));
    const call = await capture(h, withImage);
    expect(call.body.contents).toEqual([
      { role: "user", parts: [{ text: "Here:" }, { inlineData: { mimeType: "image/png", data: "BASE64-img1" } }] },
    ]);
  });

  it("maps parameters into generationConfig", async () => {
    const h = harness(testProvider("gemini", "gemini-2.5-flash", DEFAULTS));
    const call = await capture(h, { responseFormat: "json", messages: [{ role: "user", content: "json please" }] });
    expect(call.body.generationConfig).toEqual({ temperature: 0.3, maxOutputTokens: 1000, responseMimeType: "application/json" });
    expect(call.body).not.toHaveProperty("systemInstruction");
  });
});

describe("images", () => {
  it("loads each image once even when it appears twice", async () => {
    const h = harness(testProvider("openai-compatible"));
    await capture(h, {
      messages: [
        { role: "user", content: [{ type: "image", image: IMAGE }] },
        { role: "assistant", content: "ok" },
        { role: "user", content: [{ type: "image", image: IMAGE }, { type: "text", text: "again" }] },
      ],
    });
    expect(h.images.requests).toHaveLength(1);
  });

  it("reports an image store failure", async () => {
    const h = harness(testProvider("openai-compatible"));
    h.images.failWith = new Error("image gone");
    const error = await h.gateway.complete(withImage).catch((e: unknown) => e);
    expect(error).toMatchObject({ info: { code: "unknown", provider: "p" } });
    expect(h.transport.calls).toHaveLength(0);
  });
});

describe("request validation", () => {
  it("rejects a request without messages", async () => {
    const h = harness(testProvider("openai-compatible"));
    await expect(h.gateway.complete({ messages: [] })).rejects.toMatchObject({ info: { code: "bad_request" } });
  });
  it("rejects a system role inside messages", async () => {
    const h = harness(testProvider("openai-compatible"));
    const request = { messages: [{ role: "system", content: "x" }] } as unknown as AiRequest;
    await expect(h.gateway.complete(request)).rejects.toMatchObject({ info: { code: "bad_request" } });
  });
});
