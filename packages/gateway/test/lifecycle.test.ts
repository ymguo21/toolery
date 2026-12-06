import { describe, expect, it } from "vitest";
import type { ErrorCode, ProviderKind } from "@toolery/protocol";
import {
  ask,
  testProvider,
  createCancelSource,
  every,
  expectTooleryError,
  flush,
  harness,
  IMAGE,
  play,
  runError,
  sse,
} from "./helpers.ts";

describe("HTTP errors end to end", () => {
  const cases: [ProviderKind, number, string, ErrorCode, boolean][] = [
    ["openai-compatible", 401, JSON.stringify({ error: { message: "Incorrect API key", type: "invalid_request_error", code: "invalid_api_key" } }), "auth", false],
    ["openai-compatible", 429, JSON.stringify({ error: { message: "quota", type: "insufficient_quota", code: "insufficient_quota" } }), "quota", false],
    ["openai-compatible", 429, JSON.stringify({ error: { message: "slow down", type: "requests", code: "rate_limit_exceeded" } }), "rate_limit", true],
    ["openai-compatible", 404, JSON.stringify({ error: { message: "The model `x` does not exist", code: "model_not_found" } }), "model_not_found", false],
    ["openai-compatible", 400, JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens'" } }), "bad_request", false],
    ["openai-compatible", 400, JSON.stringify({ error: { message: "filtered", code: "content_filter" } }), "content_filter", false],
    ["openai-compatible", 404, "Not Found", "not_configured", false],
    ["anthropic", 529, JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), "server", true],
    ["anthropic", 504, JSON.stringify({ type: "error", error: { type: "timeout_error", message: "timeout" } }), "timeout", true],
    ["gemini", 400, JSON.stringify({ error: { code: 400, message: "API key not valid.", status: "INVALID_ARGUMENT" } }), "auth", false],
    ["gemini", 429, JSON.stringify([{ error: { code: 429, message: "Resource exhausted", status: "RESOURCE_EXHAUSTED" } }]), "rate_limit", true],
  ];
  it.each(cases)("%s HTTP %i → %s", async (kind, status, body, code, retryable) => {
    const h = harness(testProvider(kind));
    // The body arrives after the head, in pieces; the reason is only known at the end.
    const error = await runError(h, ask("q"), { status, chunks: every(body, 5), headers: { "content-type": "application/json" } });
    expect(error.info).toMatchObject({ code, retryable, status, provider: "p" });
    expect(h.transport.calls).toHaveLength(1);
  });

  it("includes the provider's explanation in the message", async () => {
    const h = harness(testProvider("openai-compatible"));
    const error = await runError(h, ask("q"), {
      status: 400,
      chunks: [JSON.stringify({ error: { message: "messages: must contain the word json" } })],
    });
    expect(error.message).toContain("must contain the word json");
  });

  it("never puts request headers or keys in the message", async () => {
    const h = harness(
      testProvider("openai-compatible", "m", {
        baseUrl: "https://api.example.com/v1?key=AIzaSyA1234567890abcdefghijklmnop",
        headers: { "x-custom": "header-value-123" },
      }),
    );
    const error = await runError(h, ask("q"), {
      status: 401,
      chunks: [JSON.stringify({ error: { message: "bad key sk-live-1234567890abcdef for https://api.example.com/v1?key=AIzaSyA1234567890abcdefghijklmnop" } })],
    });
    const serialised = JSON.stringify(error.info) + error.message;
    expect(serialised).not.toContain("sk-live-1234567890abcdef");
    expect(serialised).not.toContain("AIzaSyA1234567890abcdefghijklmnop");
    expect(serialised).not.toContain("header-value-123");
    for (const entry of h.logs) expect(JSON.stringify(entry)).not.toContain("AIzaSy");
  });

  it("caps a huge error body", async () => {
    const h = harness(testProvider("openai-compatible"));
    const error = await runError(h, ask("q"), { status: 500, chunks: every("x".repeat(200_000), 4096) });
    expect(error.info.code).toBe("server");
    expect(error.message.length).toBeLessThan(600);
  });

  it("treats a JSON error with status 200 as an error", async () => {
    const h = harness(testProvider("openai-compatible"));
    const error = await runError(h, ask("q"), { status: 200, chunks: [JSON.stringify({ error: { message: "Rate limit", type: "rate_limit_error" } })] });
    expect(error.info.code).toBe("rate_limit");
  });

  it("fails cleanly on a 200 body that is neither SSE nor JSON-parsable", async () => {
    const h = harness(testProvider("openai-compatible"));
    const error = await runError(h, ask("q"), { status: 200, chunks: ["{ broken"] });
    expect(error.info.code).toBe("server");
  });
});

describe("errors inside the stream", () => {
  it("Anthropic error event after some text", async () => {
    const h = harness(testProvider("anthropic"));
    h.transport.script = {
      chunks: [
        sse([{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Partial" } }]),
        "event: error\n",
        'data: {"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}\n\n',
        sse([{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ignored" } }]),
      ],
      ending: "none",
    };
    const events: string[] = [];
    const error = await expectTooleryError(h.gateway.complete(ask("q"), { onEvent: (e) => events.push(e.delta) }));
    expect(error.info).toMatchObject({ code: "server", retryable: true, provider: "p" });
    expect(error.info.status).toBeUndefined();
    expect(events).toEqual(["Partial"]);
    expect(h.transport.last().cancelCount).toBe(1);
  });

  it("OpenAI-compatible error chunk", async () => {
    const h = harness(testProvider("openai-compatible"));
    const error = await runError(h, ask("q"), {
      chunks: [sse([{ choices: [{ delta: { content: "a" } }] }, { error: { message: "Internal error", type: "server_error" } }])],
    });
    expect(error.info.code).toBe("server");
  });

  it("classifies a nested rate limit error", async () => {
    const h = harness(testProvider("openai-compatible"));
    const error = await runError(h, ask("q"), { chunks: [sse([{ x_groq: { error: { message: "rate limit exceeded" } } }])] });
    expect(error.info.code).toBe("rate_limit");
  });

  it("Gemini error object in the stream", async () => {
    const h = harness(testProvider("gemini"));
    const error = await runError(h, ask("q"), { chunks: [sse([{ error: { code: 503, message: "overloaded", status: "UNAVAILABLE" } }])] });
    expect(error.info).toMatchObject({ code: "server", retryable: true });
  });
});

describe("transport failures", () => {
  it.each([
    ["network", "network", true],
    ["timeout", "timeout", true],
    ["permission_denied", "permission_denied", false],
    ["not_configured", "not_configured", false],
    ["cancelled", "cancelled", false],
  ] as const)("%s", async (failure, code, retryable) => {
    const h = harness(testProvider("openai-compatible"));
    const error = await runError(h, ask("q"), { noHead: true, ending: { code: failure, message: `transport said ${failure}` } });
    expect(error.info).toMatchObject({ code, retryable });
  });

  it("a failure in the middle of the body", async () => {
    const h = harness(testProvider("openai-compatible"));
    const error = await runError(h, ask("q"), {
      chunks: [sse([{ choices: [{ delta: { content: "a" } }] }])],
      ending: { code: "network", message: "connection reset" },
    });
    expect(error.info.code).toBe("network");
  });

  it("send throwing synchronously", async () => {
    const h = harness(testProvider("openai-compatible"));
    h.transport.throwOnSend = new Error("host exploded");
    await expect(h.gateway.complete(ask("q"))).rejects.toMatchObject({ info: { code: "network" } });
  });

  it("connection closed before a head", async () => {
    const h = harness(testProvider("openai-compatible"));
    const error = await runError(h, ask("q"), { noHead: true });
    expect(error.info.code).toBe("network");
  });

  it("body text before a head is treated as a 200 response", async () => {
    const h = harness(testProvider("openai-compatible"));
    h.transport.script = { noHead: true, chunks: [sse([{ choices: [{ delta: { content: "x" }, finish_reason: "stop" }] }])] };
    await expect(h.gateway.complete(ask("q"))).resolves.toMatchObject({ text: "x" });
  });
});

describe("cancellation", () => {
  it("before the call starts: nothing is sent", async () => {
    const h = harness(testProvider("openai-compatible"));
    const source = createCancelSource();
    source.cancel();
    await expect(h.gateway.complete(ask("q"), { cancel: source.token })).rejects.toMatchObject({ info: { code: "cancelled" } });
    expect(h.transport.calls).toHaveLength(0);
  });

  it("while streaming: aborts the transport and ignores later callbacks", async () => {
    const h = harness(testProvider("openai-compatible"));
    const source = createCancelSource();
    const events: string[] = [];
    const promise = h.gateway.complete(ask("q"), { cancel: source.token, onEvent: (e) => events.push(e.delta) });
    const call = h.transport.last();
    call.handlers.onHead({ status: 200, headers: {} });
    call.handlers.onText(sse([{ choices: [{ delta: { content: "one" } }] }]));
    source.cancel();
    // The host keeps delivering after being told to stop.
    call.handlers.onText(sse([{ choices: [{ delta: { content: "two" }, finish_reason: "stop" }] }]));
    call.handlers.onEnd();
    call.handlers.onFailure({ code: "network", message: "late" });
    const error = await expectTooleryError(promise);
    expect(error.info.code).toBe("cancelled");
    expect(call.cancelCount).toBe(1);
    expect(events).toEqual(["one"]);
    expect(h.timers.active).toBe(0);
  });

  it("while images load: rejects at once and sends nothing", async () => {
    const h = harness(testProvider("openai-compatible"));
    let release: () => void = () => {};
    h.images.gate = new Promise((resolve) => (release = resolve));
    const source = createCancelSource();
    const promise = h.gateway.complete(
      { messages: [{ role: "user", content: [{ type: "image", image: IMAGE }] }] },
      { cancel: source.token },
    );
    await flush();
    source.cancel();
    await expect(promise).rejects.toMatchObject({ info: { code: "cancelled" } });
    release();
    await flush();
    expect(h.transport.calls).toHaveLength(0);
  });

  it("a cancel after success changes nothing", async () => {
    const h = harness(testProvider("openai-compatible"));
    const source = createCancelSource();
    h.transport.script = { chunks: [sse([{ choices: [{ delta: { content: "done" }, finish_reason: "stop" }] }])] };
    const result = await h.gateway.complete(ask("q"), { cancel: source.token });
    source.cancel();
    expect(result.text).toBe("done");
    expect(h.transport.last().cancelCount).toBe(0);
  });
});

describe("timeouts", () => {
  it("no head within the first-byte timeout", async () => {
    const h = harness(testProvider("openai-compatible"), { timeouts: { firstByteMs: 1000, idleMs: 5000 } });
    const promise = h.gateway.complete(ask("q"));
    const call = h.transport.last();
    h.timers.advance(999);
    let settled = false;
    promise.then(
      () => (settled = true),
      () => (settled = true),
    );
    await flush();
    expect(settled).toBe(false);
    h.timers.advance(1);
    const error = await expectTooleryError(promise);
    expect(error.info).toMatchObject({ code: "timeout", retryable: true });
    expect(call.cancelCount).toBe(1);
    // Late delivery after the timeout is ignored.
    play(call, { chunks: [sse([{ choices: [{ delta: { content: "late" }, finish_reason: "stop" }] }])] });
  });

  it("idle gap between chunks", async () => {
    const h = harness(testProvider("openai-compatible"), { timeouts: { firstByteMs: 1000, idleMs: 5000 } });
    const events: string[] = [];
    const promise = h.gateway.complete(ask("q"), { onEvent: (e) => events.push(e.delta) });
    const call = h.transport.last();
    h.timers.advance(900);
    call.handlers.onHead({ status: 200, headers: {} });
    // Chunks keep the call alive past the first-byte timeout as long as gaps stay short.
    for (let i = 0; i < 5; i++) {
      h.timers.advance(4000);
      call.handlers.onText(sse([{ choices: [{ delta: { content: `${i}` } }] }]));
    }
    h.timers.advance(5000);
    const error = await expectTooleryError(promise);
    expect(error.info).toMatchObject({ code: "timeout", retryable: true });
    expect(error.message).toContain("stopped sending");
    expect(call.cancelCount).toBe(1);
    call.handlers.onText(sse([{ choices: [{ delta: { content: "late" }, finish_reason: "stop" }] }]));
    call.handlers.onEnd();
    expect(events).toEqual(["0", "1", "2", "3", "4"]);
  });

  it("an error body that stalls also times out", async () => {
    const h = harness(testProvider("openai-compatible"), { timeouts: { firstByteMs: 1000, idleMs: 2000 } });
    const promise = h.gateway.complete(ask("q"));
    const call = h.transport.last();
    call.handlers.onHead({ status: 500, headers: {} });
    call.handlers.onText('{"error":');
    h.timers.advance(2000);
    await expect(promise).rejects.toMatchObject({ info: { code: "timeout" } });
  });

  it("clears its timer after success", async () => {
    const h = harness(testProvider("openai-compatible"));
    h.transport.script = { chunks: [sse([{ choices: [{ delta: { content: "x" }, finish_reason: "stop" }] }])] };
    await h.gateway.complete(ask("q"));
    expect(h.timers.active).toBe(0);
  });
});

describe("late and repeated callbacks", () => {
  it("callbacks after a failure are ignored", async () => {
    const h = harness(testProvider("openai-compatible"));
    const events: string[] = [];
    const promise = h.gateway.complete(ask("q"), { onEvent: (e) => events.push(e.delta) });
    const call = h.transport.last();
    call.handlers.onFailure({ code: "network", message: "down" });
    call.handlers.onHead({ status: 200, headers: {} });
    call.handlers.onText(sse([{ choices: [{ delta: { content: "late" }, finish_reason: "stop" }] }]));
    call.handlers.onEnd();
    call.handlers.onFailure({ code: "timeout", message: "again" });
    await expect(promise).rejects.toMatchObject({ info: { code: "network" } });
    expect(events).toEqual([]);
  });

  it("callbacks after success are ignored", async () => {
    const h = harness(testProvider("openai-compatible"));
    const events: string[] = [];
    const promise = h.gateway.complete(ask("q"), { onEvent: (e) => events.push(e.delta) });
    const call = h.transport.last();
    play(call, { chunks: [sse([{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }])] });
    call.handlers.onText(sse([{ choices: [{ delta: { content: "late" } }] }]));
    call.handlers.onFailure({ code: "network", message: "late" });
    await expect(promise).resolves.toMatchObject({ text: "ok" });
    expect(events).toEqual(["ok"]);
  });

  it("a second head is ignored", async () => {
    const h = harness(testProvider("openai-compatible"));
    const promise = h.gateway.complete(ask("q"));
    const call = h.transport.last();
    call.handlers.onHead({ status: 200, headers: {} });
    call.handlers.onHead({ status: 500, headers: {} });
    call.handlers.onText(sse([{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }]));
    call.handlers.onEnd();
    await expect(promise).resolves.toMatchObject({ text: "ok" });
  });

  it("a throwing onEvent does not break the call", async () => {
    const h = harness(testProvider("openai-compatible"));
    h.transport.script = { chunks: [sse([{ choices: [{ delta: { content: "a" } }] }, { choices: [{ delta: { content: "b" }, finish_reason: "stop" }] }])] };
    const result = await h.gateway.complete(ask("q"), {
      onEvent: () => {
        throw new Error("view crashed");
      },
    });
    expect(result.text).toBe("ab");
    expect(h.logs.some((entry) => entry.level === "warn")).toBe(true);
  });
});

describe("no automatic retry", () => {
  it("sends exactly one request for a retryable failure", async () => {
    const h = harness(testProvider("openai-compatible"));
    const error = await runError(h, ask("q"), { status: 503, chunks: ["unavailable"] });
    expect(error.info.retryable).toBe(true);
    await flush();
    expect(h.transport.calls).toHaveLength(1);
  });
});
