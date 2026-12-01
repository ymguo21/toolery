/**
 * Turning provider failures into TooleryError.
 *
 * The same HTTP status means different things at different providers (a 429
 * can be a rate limit or an empty balance; a 400 from Gemini can be a bad API
 * key), so classification reads the body. The body formats seen in practice:
 *
 *   OpenAI and most compatible servers  { "error": { "message", "type", "code", "param" } }
 *   Anthropic                           { "type": "error", "error": { "type", "message", "details"? } }
 *   Gemini                              { "error": { "code": 400, "message", "status": "INVALID_ARGUMENT" } }
 *                                       or the same wrapped in an array
 *   assorted proxies                    { "error": "text" }, { "detail": "text" }, { "message": "text" },
 *                                       plain text, or an HTML error page
 *
 * Messages are passed through `redactSecrets`, because some proxies echo the
 * request's key back in their error text.
 */

import { TooleryError, type ErrorCode, type Json, type ProviderKind, type TransportFailure } from "@toolery/protocol";

/** What could be read out of an error body. Every field is optional. */
export interface ProviderErrorFields {
  message?: string;
  /** `error.type` (OpenAI, Anthropic). */
  type?: string;
  /** `error.code` as a string (OpenAI's code, Anthropic's details.error_code). */
  code?: string;
  /** `error.status` (Gemini's canonical status, e.g. RESOURCE_EXHAUSTED). */
  status?: string;
  /** A numeric `error.code` that is an HTTP status (Gemini). */
  httpStatus?: number;
}

const MAX_MESSAGE_LENGTH = 400;
/** Text longer than this is cut before redaction; messages are clipped far shorter anyway. */
const MAX_REDACT_INPUT = 4000;

/** Codes for which trying the same request again later can succeed. */
const RETRYABLE: ReadonlySet<ErrorCode> = new Set<ErrorCode>(["rate_limit", "server", "network", "timeout"]);

export function isRetryable(code: ErrorCode): boolean {
  return RETRYABLE.has(code);
}

/**
 * Replaces anything that looks like a credential with "[REDACTED]": bearer
 * tokens, `sk-…` keys, Google `AIza…` keys, 32-digit hex keys, `key=` style
 * query parameters, credential headers written out as text, and user:password
 * in URLs. Over-redacting an id that merely looks like a key is acceptable.
 */
export function redactSecrets(text: string): string {
  // Bounded input keeps every pattern below linear in practice.
  const bounded = text.length > MAX_REDACT_INPUT ? `${text.slice(0, MAX_REDACT_INPUT)}…` : text;
  return bounded
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, "[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]")
    .replace(/\b[A-Fa-f0-9]{32}\b/g, "[REDACTED]")
    .replace(/([?&](?:key|api[_-]?key|access_token|token)=)[^&\s"'#]+/gi, "$1[REDACTED]")
    .replace(/((?:x-api-key|x-goog-api-key|api-key|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[REDACTED]")
    .replace(/\b([a-z][a-z0-9+.-]{0,15}:\/\/)[^/\s:@]{1,256}:[^/\s@]{1,256}@/gi, "$1[REDACTED]@");
}

function clip(text: string): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > MAX_MESSAGE_LENGTH ? `${single.slice(0, MAX_MESSAGE_LENGTH)}…` : single;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * Reads the error fields out of a parsed body or stream event. Returns
 * undefined when the value does not look like an error at all.
 */
export function readErrorFields(value: unknown): ProviderErrorFields | undefined {
  const root = Array.isArray(value) ? value[0] : value;
  const record = asRecord(root);
  if (!record) return undefined;
  const nested = asRecord(record.error) ?? asRecord(asRecord(record.x_groq)?.error);
  if (nested) {
    const fields: ProviderErrorFields = {};
    const message = str(nested.message) ?? str(nested.msg);
    if (message) fields.message = message;
    const type = str(nested.type);
    if (type) fields.type = type;
    const details = asRecord(nested.details);
    const code = str(details?.error_code) ?? str(nested.code);
    if (code) fields.code = code;
    if (typeof nested.code === "number") fields.httpStatus = nested.code;
    const status = str(nested.status);
    if (status) fields.status = status;
    return fields;
  }
  const flat = str(record.error) ?? str(record.detail) ?? (record.type === "error" ? str(record.message) : undefined);
  if (flat) return { message: flat };
  // `{ "message": "..." }` alone is only an error when nothing marks it as a normal response.
  if (str(record.message) && !("choices" in record) && !("candidates" in record) && !("content" in record)) {
    return { message: str(record.message) as string };
  }
  const detail = record.detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const first = asRecord(detail[0]);
    const message = str(first?.msg) ?? str(first?.message);
    if (message) return { message };
  }
  return undefined;
}

/** Reads the error fields out of a raw response body, which may not be JSON. */
export function readErrorBody(body: string): ProviderErrorFields {
  const trimmed = body.trim();
  if (trimmed === "") return {};
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const fields = readErrorFields(JSON.parse(trimmed) as unknown);
      if (fields) return fields;
    } catch {
      // Not JSON after all; fall through to plain text.
    }
  }
  // An HTML error page from a gateway says nothing useful in a single line.
  if (trimmed.startsWith("<")) return {};
  return { message: trimmed };
}

export interface ClassifyInput {
  providerId: string;
  kind: ProviderKind;
  /** HTTP status when the error came with a response head; absent for errors inside a stream. */
  status?: number;
  fields: ProviderErrorFields;
  /** Lower-case response headers, when there was a response. */
  headers?: { [name: string]: string };
  /** Path of the request, shown for a 404 that points at a wrong base URL. */
  path?: string;
}

const QUOTA_MARKERS = [
  "insufficient_quota",
  "insufficient_balance",
  "insufficient balance",
  "insufficient_user_quota",
  "credit balance is too low",
  "billing_error",
  "enforced_spend_limit_reached",
  "spend limit",
  "exceeded_current_quota",
  "quota_exceeded",
  "payment_required",
  "arrear",
];
const RATE_MARKERS = ["rate_limit", "rate limit", "resource_exhausted", "too_many_requests", "too many requests"];
const OVERLOAD_MARKERS = ["overloaded", "server_error", "api_error", "service_unavailable", "unavailable"];
const AUTH_MARKERS = [
  "invalid_api_key",
  "incorrect api key",
  "api key not valid",
  "api_key_invalid",
  "invalid x-api-key",
  "authentication_error",
  "authentication",
  "unauthenticated",
  "unauthorized",
  "permission_error",
  "permission_denied",
];
const MODEL_MARKERS = [
  "model_not_found",
  "model not found",
  "model_not_exist",
  "model not exist",
  "no such model",
  "unknown model",
  "invalid model",
  "is not found for api version",
  "is not supported for generatecontent",
];
const FILTER_MARKERS = ["content_filter", "content_policy", "content policy", "responsible ai", "prohibited_content", "flagged"];
const TIMEOUT_MARKERS = ["timeout", "timed out", "deadline_exceeded"];

/** Picks the ErrorCode for a provider error. Exported for tests. */
export function classifyCode(input: ClassifyInput): ErrorCode {
  const f = input.fields;
  const status = input.status ?? (f.httpStatus !== undefined && f.httpStatus >= 400 && f.httpStatus < 600 ? f.httpStatus : undefined);
  const text = [f.message, f.type, f.code, f.status].filter(Boolean).join(" ").toLowerCase();
  const has = (markers: readonly string[]): boolean => markers.some((marker) => text.includes(marker));

  // 5xx first: gateway error pages can contain any word ("balance" in a load balancer error).
  if (status !== undefined && status >= 500) {
    return status === 504 || has(TIMEOUT_MARKERS) ? "timeout" : "server";
  }
  if (status === 402 || has(QUOTA_MARKERS)) return "quota";
  if (status === 429 || has(RATE_MARKERS)) return "rate_limit";
  if (status === undefined && has(OVERLOAD_MARKERS)) return "server";
  if (status === 401 || status === 403 || has(AUTH_MARKERS)) return "auth";
  if (has(MODEL_MARKERS) || (f.type === "not_found_error" && text.includes("model"))) return "model_not_found";
  if (status === 404) {
    // Gemini and Anthropic say "models/x is not found" / "model: x" in their 404s.
    return text.includes("model") ? "model_not_found" : "not_configured";
  }
  if (has(FILTER_MARKERS)) return "content_filter";
  if (status === 408 || has(TIMEOUT_MARKERS)) return "timeout";
  if (status !== undefined && status >= 400) return "bad_request";
  if (f.type === "invalid_request_error" || f.status === "INVALID_ARGUMENT") return "bad_request";
  return "unknown";
}

/** Builds the TooleryError for a provider's error response or error event. */
export function classifyProviderError(input: ClassifyInput): TooleryError {
  const code = classifyCode(input);
  const f = input.fields;
  const parts: string[] = [];
  if (input.status !== undefined) parts.push(`HTTP ${input.status}`);
  const label = f.type ?? f.status;
  if (label) parts.push(label);
  let description = f.message ? clip(redactSecrets(f.message)) : "";
  if (code === "not_configured") {
    description = `${description ? `${description}. ` : ""}The endpoint ${input.path ?? ""} was not found; check the provider's base URL`.trim();
  }
  if (!description) description = input.status !== undefined ? "request failed" : "error reported in the response stream";
  const message = `${input.providerId}: ${parts.length > 0 ? `${parts.join(" ")}: ` : ""}${description}`;

  let retryable = isRetryable(code);
  const hint = input.headers?.["x-should-retry"];
  if (hint === "false") retryable = false;
  else if (hint === "true" && code !== "auth" && code !== "quota") retryable = true;

  const detail: { [key: string]: Json } = {};
  if (f.type) detail.type = redactSecrets(f.type);
  if (f.code) detail.code = redactSecrets(f.code);
  if (f.status) detail.status = f.status;
  const retryAfter = input.headers?.["retry-after"];
  if (retryAfter && /^\d+(?:\.\d+)?$/.test(retryAfter.trim())) detail.retryAfterSeconds = Number(retryAfter.trim());

  return new TooleryError({
    code,
    message,
    provider: input.providerId,
    retryable,
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(Object.keys(detail).length > 0 ? { detail } : {}),
  });
}

/** Maps a failure reported by the host transport. */
export function transportError(failure: TransportFailure, providerId: string): TooleryError {
  const code: ErrorCode = failure.code;
  return new TooleryError({
    code,
    message: `${providerId}: ${clip(redactSecrets(failure.message || failure.code))}`,
    provider: providerId,
    retryable: isRetryable(code),
  });
}

export function cancelledError(providerId?: string): TooleryError {
  return new TooleryError({
    code: "cancelled",
    message: "Cancelled",
    retryable: false,
    ...(providerId ? { provider: providerId } : {}),
  });
}
