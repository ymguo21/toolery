import { describe, expect, it } from "vitest";
import type { ErrorCode } from "@toolery/protocol";
import { classifyCode, classifyProviderError, readErrorBody, redactSecrets } from "../src/index.ts";

function codeFor(status: number | undefined, body: string): ErrorCode {
  return classifyCode({
    providerId: "p",
    kind: "openai-compatible",
    ...(status !== undefined ? { status } : {}),
    fields: readErrorBody(body),
  });
}

const openai = (message: string, type = "invalid_request_error", code: string | null = null): string =>
  JSON.stringify({ error: { message, type, param: null, code } });
const anthropic = (type: string, message: string, errorCode?: string): string =>
  JSON.stringify({ type: "error", error: { type, message, ...(errorCode ? { details: { error_code: errorCode } } : {}) }, request_id: "req_1" });
const gemini = (code: number, status: string, message: string): string => JSON.stringify({ error: { code, message, status } });

describe("classifyCode: HTTP errors", () => {
  const cases: [string, number, string, ErrorCode][] = [
    ["OpenAI bad key", 401, openai("Incorrect API key provided: sk-abc***", "invalid_request_error", "invalid_api_key"), "auth"],
    ["Anthropic bad key", 401, anthropic("authentication_error", "invalid x-api-key"), "auth"],
    ["Anthropic permission", 403, anthropic("permission_error", "not allowed"), "auth"],
    ["Gemini bad key is a 400", 400, gemini(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key."), "auth"],
    ["Gemini permission", 403, gemini(403, "PERMISSION_DENIED", "Your project has been denied access"), "auth"],
    ["OpenAI no credit on a 429", 429, openai("You exceeded your current quota", "insufficient_quota", "insufficient_quota"), "quota"],
    ["Anthropic billing", 402, anthropic("billing_error", "payment issue"), "quota"],
    ["Anthropic credit too low on a 400", 400, anthropic("invalid_request_error", "Your credit balance is too low to access the API"), "quota"],
    ["Anthropic spend cap on a 429", 429, anthropic("rate_limit_error", "You have reached your API usage limits", "enforced_spend_limit_reached"), "quota"],
    ["DeepSeek-style 402", 402, JSON.stringify({ error: { message: "Insufficient Balance" } }), "quota"],
    ["OpenAI rate limit", 429, openai("Rate limit reached", "requests", "rate_limit_exceeded"), "rate_limit"],
    ["Anthropic rate limit", 429, anthropic("rate_limit_error", "Number of requests has exceeded your rate limit"), "rate_limit"],
    ["Gemini resource exhausted", 429, gemini(429, "RESOURCE_EXHAUSTED", "You exceeded your current quota, please check your plan"), "rate_limit"],
    ["OpenAI unknown model", 404, openai("The model `gpt-9` does not exist", "invalid_request_error", "model_not_found"), "model_not_found"],
    ["Anthropic unknown model", 404, anthropic("not_found_error", "model: claude-nope"), "model_not_found"],
    ["Gemini unknown model", 404, gemini(404, "NOT_FOUND", "models/gemini-nope is not found for API version v1beta"), "model_not_found"],
    ["compatible server, unknown model on a 400", 400, JSON.stringify({ error: { message: "Model Not Exist" } }), "model_not_found"],
    ["wrong path", 404, "404 page not found", "not_configured"],
    ["wrong path, HTML", 404, "<html><body>Not Found</body></html>", "not_configured"],
    ["content filter on a 400", 400, openai("The response was filtered due to the prompt triggering content management policy", "invalid_request_error", "content_filter"), "content_filter"],
    ["plain bad request", 400, openai("Unsupported parameter: 'temperature'"), "bad_request"],
    ["Anthropic prefill", 400, anthropic("invalid_request_error", "This model does not support assistant message prefill."), "bad_request"],
    ["too large", 413, anthropic("request_too_large", "Request exceeds the maximum size"), "bad_request"],
    ["unprocessable", 422, JSON.stringify({ detail: [{ msg: "field required" }] }), "bad_request"],
    ["request timeout", 408, "", "timeout"],
    ["server error", 500, anthropic("api_error", "Internal server error"), "server"],
    ["gateway error page mentioning balance", 502, "<html>load balancer error: insufficient balance</html>", "server"],
    ["overloaded", 529, anthropic("overloaded_error", "Overloaded"), "server"],
    ["Gemini unavailable", 503, gemini(503, "UNAVAILABLE", "The model is overloaded."), "server"],
    ["gateway timeout", 504, "", "timeout"],
    ["Anthropic timeout as 500", 500, anthropic("timeout_error", "Request timed out"), "timeout"],
    ["unknown 4xx", 418, "teapot", "bad_request"],
  ];
  it.each(cases)("%s", (_name, status, body, expected) => {
    expect(codeFor(status, body)).toBe(expected);
  });
});

describe("classifyCode: errors inside a stream (no status)", () => {
  const cases: [string, string, ErrorCode][] = [
    ["Anthropic overloaded", anthropic("overloaded_error", "Overloaded"), "server"],
    ["Anthropic api_error", anthropic("api_error", "boom"), "server"],
    ["Anthropic rate limit", anthropic("rate_limit_error", "slow down"), "rate_limit"],
    ["OpenAI server_error", openai("The server had an error", "server_error"), "server"],
    ["Gemini numeric code", gemini(429, "RESOURCE_EXHAUSTED", "quota"), "rate_limit"],
    ["Gemini 500", gemini(500, "INTERNAL", "internal"), "server"],
    ["invalid request", anthropic("invalid_request_error", "bad"), "bad_request"],
    ["unrecognised", JSON.stringify({ error: { message: "something odd" } }), "unknown"],
  ];
  it.each(cases)("%s", (_name, body, expected) => {
    expect(codeFor(undefined, body)).toBe(expected);
  });
});

describe("readErrorBody", () => {
  it("reads every known shape", () => {
    expect(readErrorBody(openai("m1", "t1", "c1"))).toEqual({ message: "m1", type: "t1", code: "c1" });
    expect(readErrorBody(anthropic("not_found_error", "m2", "ec"))).toEqual({ message: "m2", type: "not_found_error", code: "ec" });
    expect(readErrorBody(gemini(400, "INVALID_ARGUMENT", "m3"))).toEqual({ message: "m3", httpStatus: 400, status: "INVALID_ARGUMENT" });
    expect(readErrorBody(`[${gemini(400, "INVALID_ARGUMENT", "m4")}]`)).toMatchObject({ message: "m4" });
    expect(readErrorBody(JSON.stringify({ error: "plain string" }))).toEqual({ message: "plain string" });
    expect(readErrorBody(JSON.stringify({ detail: "fastapi" }))).toEqual({ message: "fastapi" });
    expect(readErrorBody(JSON.stringify({ message: "bare" }))).toEqual({ message: "bare" });
    expect(readErrorBody(JSON.stringify({ x_groq: { error: { message: "upstream error" } } }))).toEqual({ message: "upstream error" });
    expect(readErrorBody("Bad Gateway")).toEqual({ message: "Bad Gateway" });
    expect(readErrorBody("<!DOCTYPE html><html>…</html>")).toEqual({});
    expect(readErrorBody("")).toEqual({});
    expect(readErrorBody("{not json")).toEqual({ message: "{not json" });
  });
});

describe("classifyProviderError", () => {
  it("sets status, provider, retryable and detail", () => {
    const error = classifyProviderError({
      providerId: "p",
      kind: "openai-compatible",
      status: 429,
      fields: readErrorBody(openai("Rate limit reached", "requests", "rate_limit_exceeded")),
      headers: { "retry-after": "7" },
    });
    expect(error.info).toMatchObject({
      code: "rate_limit",
      status: 429,
      provider: "p",
      retryable: true,
      detail: { type: "requests", code: "rate_limit_exceeded", retryAfterSeconds: 7 },
    });
    expect(error.message).toContain("Rate limit reached");
  });

  it.each([
    ["auth", 401, false],
    ["quota", 402, false],
    ["rate_limit", 429, true],
    ["server", 500, true],
    ["timeout", 504, true],
    ["bad_request", 400, false],
    ["not_configured", 404, false],
  ] as const)("%s is retryable=%s", (code, status, retryable) => {
    const error = classifyProviderError({ providerId: "p", kind: "anthropic", status, fields: {} });
    expect(error.info.code).toBe(code);
    expect(error.info.retryable).toBe(retryable);
  });

  it("follows x-should-retry", () => {
    const no = classifyProviderError({ providerId: "p", kind: "anthropic", status: 500, fields: {}, headers: { "x-should-retry": "false" } });
    expect(no.info.retryable).toBe(false);
    const yes = classifyProviderError({ providerId: "p", kind: "anthropic", status: 409, fields: {}, headers: { "x-should-retry": "true" } });
    expect(yes.info.retryable).toBe(true);
  });

  it("points a plain 404 at the base URL", () => {
    const error = classifyProviderError({ providerId: "p", kind: "openai-compatible", status: 404, fields: {}, path: "/v1/v1/chat/completions" });
    expect(error.info.code).toBe("not_configured");
    expect(error.message).toContain("/v1/v1/chat/completions");
    expect(error.message).toContain("base URL");
  });

  it("removes keys a proxy echoed back", () => {
    const error = classifyProviderError({
      providerId: "p",
      kind: "openai-compatible",
      status: 401,
      fields: { message: "The key 'sk-proj-ABCDEFGH12345678' is invalid (Authorization: Bearer sk-proj-ABCDEFGH12345678)" },
    });
    expect(error.message).not.toContain("ABCDEFGH12345678");
    expect(JSON.stringify(error.info)).not.toContain("ABCDEFGH12345678");
  });

  it("keeps long messages short", () => {
    const error = classifyProviderError({ providerId: "p", kind: "gemini", status: 400, fields: { message: "x".repeat(5000) } });
    expect(error.message.length).toBeLessThan(600);
  });
});

describe("redactSecrets", () => {
  it.each([
    ["Bearer abc.def-ghi", "Bearer [REDACTED]"],
    ["key sk-ant-api03-abcdefghijk used", "key [REDACTED] used"],
    ["AIzaSyA1234567890abcdefghijklmnop", "[REDACTED]"],
    ["https://x.example/v1?key=SECRET&alt=sse", "https://x.example/v1?key=[REDACTED]&alt=sse"],
    ["x-api-key: abc123", "x-api-key: [REDACTED]"],
    ['"x-goog-api-key":"abc123"', '"x-goog-api-key":"[REDACTED]"'],
    ["https://user:pass@proxy.example/v1", "https://[REDACTED]@proxy.example/v1"],
    ["0123456789abcdef0123456789abcdef", "[REDACTED]"],
    ["nothing secret here", "nothing secret here"],
  ])("%j", (input, expected) => {
    expect(redactSecrets(input)).toBe(expected);
  });
});
