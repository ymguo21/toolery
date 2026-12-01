/**
 * Helpers for JSON text crossing the native boundary. The native side is
 * trusted but written in another language, so every value is checked for
 * shape before the core relies on it.
 */

import { TooleryError, type ErrorCode, type ErrorInfo, type Json } from "@toolery/protocol";

export const ERROR_CODES: readonly ErrorCode[] = [
  "auth",
  "quota",
  "rate_limit",
  "model_not_found",
  "bad_request",
  "content_filter",
  "server",
  "network",
  "timeout",
  "cancelled",
  "not_configured",
  "permission_denied",
  "invalid_manifest",
  "step_not_found",
  "step_failed",
  "unresolved_reference",
  "unsupported_input",
  "unknown",
];

export function isRecord(value: unknown): value is { [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Parses JSON text from the native side. Throws TooleryError "bad_request"
 * naming `what` when the text is not a string or not valid JSON.
 */
export function parseJson(text: unknown, what: string): unknown {
  if (typeof text !== "string") {
    throw new TooleryError({ code: "bad_request", message: `${what}: expected JSON text, got ${text === null ? "null" : typeof text}` });
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new TooleryError({ code: "bad_request", message: `${what}: not valid JSON (${messageOf(error)})` });
  }
}

/** JSON text of `value`; "null" for undefined. Never throws (unserialisable values become an error marker). */
export function toJson(value: unknown): string {
  try {
    return JSON.stringify(value === undefined ? null : value) ?? "null";
  } catch (error) {
    return JSON.stringify({ unserialisable: messageOf(error) });
  }
}

/**
 * An ErrorInfo from whatever the native side sent. Unknown codes become
 * "unknown"; optional fields of the wrong type are dropped.
 */
export function errorInfoFrom(value: unknown, fallbackMessage: string): ErrorInfo {
  if (!isRecord(value)) {
    return { code: "unknown", message: typeof value === "string" && value !== "" ? value : fallbackMessage };
  }
  const code = typeof value.code === "string" && (ERROR_CODES as readonly string[]).includes(value.code) ? (value.code as ErrorCode) : "unknown";
  const message = typeof value.message === "string" && value.message !== "" ? value.message : fallbackMessage;
  const info: ErrorInfo = { code, message };
  if (typeof value.step === "string") info.step = value.step;
  if (typeof value.status === "number" && Number.isFinite(value.status)) info.status = value.status;
  if (typeof value.provider === "string") info.provider = value.provider;
  if (typeof value.retryable === "boolean") info.retryable = value.retryable;
  if (value.detail !== undefined) {
    try {
      info.detail = JSON.parse(JSON.stringify(value.detail)) as Json;
    } catch {
      // A detail that cannot be copied is left out.
    }
  }
  return info;
}

/** The ErrorInfo of any thrown value. */
export function errorInfoOf(error: unknown): ErrorInfo {
  return { ...TooleryError.from(error).info };
}

/** JSON text of a successful result. */
export function okJson(fields: object = {}): string {
  return toJson({ ok: true, ...fields });
}

/** JSON text of a failed result. */
export function errorJson(error: unknown): string {
  return toJson({ ok: false, error: errorInfoOf(error) });
}
