/**
 * Shared data types: JSON values, pipeline input, errors, cancellation.
 *
 * Everything in this package is the contract between four parties:
 * the native host, the pipeline runtime, tool steps, and tool views.
 * Code that runs outside a browser (runtime, gateway, steps) may rely only on
 * the ECMAScript 2022 standard library plus what the host hands it. There is
 * no `fetch`, `setTimeout`, `TextDecoder`, `AbortController` or DOM there.
 */

export const API_VERSION = 0 as const;

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** A string shown to the user: one string, or a map from BCP 47 tag to string with `en` as fallback. */
export type LocalizedString = string | { [locale: string]: string };

// ───────────────────────────── input ─────────────────────────────

export type InputKind = "text" | "image";

/**
 * Where the input came from. Tools never choose this; the host does:
 * "selection" (selected text in another app), "typed" (typed into the panel),
 * "screenshot" (a region screenshot), "file" (an image file given to
 * `toolery-run --image` for a tool that takes images).
 */
export type InputSource = "selection" | "screenshot" | "typed" | "file";

/** The app the input was taken from, when known. Needed for write-back. */
export interface AppInfo {
  bundleId?: string;
  name?: string;
}

/**
 * A handle to an image held by the host. Bytes never travel through pipeline
 * state; the gateway asks the host for them when it builds a request.
 */
export interface ImageRef {
  id: string;
  mime: string;
  width: number;
  height: number;
}

/** A rectangle in image space, normalised to 0..1 with the origin at the top left. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrLine {
  text: string;
  box: Box;
  /** 0..1 */
  confidence: number;
}

export interface OcrResult {
  /** Lines joined with "\n", before any paragraph merging. */
  text: string;
  lines: OcrLine[];
  /** BCP 47 tags the recogniser was told to look for, most likely first. */
  languages?: string[];
}

export interface TextInput {
  kind: "text";
  text: string;
  source: InputSource;
  app?: AppInfo;
  /** Present when the text was recognised from a screenshot: line geometry for paragraph merging. */
  ocr?: OcrResult;
  /** Present when the text was recognised from a screenshot: the image it came from. */
  image?: ImageRef;
}

export interface ImageInput {
  kind: "image";
  image: ImageRef;
  source: InputSource;
  app?: AppInfo;
}

export type PipelineInput = TextInput | ImageInput;

// ───────────────────────────── user languages ─────────────────────────────

export interface UserLanguages {
  /** BCP 47. The language the user reads most comfortably. */
  primary: string;
  /** Translation target when the source is already the primary language. */
  secondary: string;
}

// ───────────────────────────── errors ─────────────────────────────

/**
 * Error codes the user interface knows how to explain.
 * `auth` … `server` come from AI calls; the rest come from the runtime.
 */
export type ErrorCode =
  | "auth"
  | "quota"
  | "rate_limit"
  | "model_not_found"
  | "bad_request"
  | "content_filter"
  | "server"
  | "network"
  | "timeout"
  | "cancelled"
  | "not_configured"
  | "permission_denied"
  | "invalid_manifest"
  | "step_not_found"
  | "step_failed"
  | "unresolved_reference"
  | "unsupported_input"
  | "unknown";

export interface ErrorInfo {
  code: ErrorCode;
  /** Developer-facing, English. The view maps `code` to user-facing text. */
  message: string;
  /** Id of the step that failed, when there is one. */
  step?: string;
  /** HTTP status, when the error came from a provider. */
  status?: number;
  provider?: string;
  retryable?: boolean;
  detail?: Json;
}

/** The one error class thrown across package boundaries. */
export class TooleryError extends Error {
  readonly info: ErrorInfo;

  constructor(info: ErrorInfo) {
    super(info.message);
    this.name = "TooleryError";
    this.info = info;
  }

  static from(error: unknown, fallback: Partial<ErrorInfo> = {}): TooleryError {
    if (error instanceof TooleryError) return error;
    const message = error instanceof Error ? error.message : String(error);
    return new TooleryError({ code: "unknown", message, ...fallback });
  }
}

// ───────────────────────────── cancellation ─────────────────────────────

/** Stand-in for AbortSignal, which the step engine does not have. */
export interface CancelToken {
  readonly cancelled: boolean;
  /** Runs `listener` once when cancelled; runs it immediately if already cancelled. Returns an unsubscribe function. */
  onCancel(listener: () => void): () => void;
  /** Throws TooleryError with code "cancelled" if cancelled. */
  throwIfCancelled(): void;
}

export interface CancelSource {
  readonly token: CancelToken;
  cancel(): void;
}

export function createCancelSource(parent?: CancelToken): CancelSource {
  let cancelled = false;
  const listeners = new Set<() => void>();
  const cancel = (): void => {
    if (cancelled) return;
    cancelled = true;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A listener that throws must not stop the others.
      }
    }
    listeners.clear();
  };
  const token: CancelToken = {
    get cancelled() {
      return cancelled;
    },
    onCancel(listener) {
      if (cancelled) {
        listener();
        return () => {};
      }
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    throwIfCancelled() {
      if (cancelled) throw new TooleryError({ code: "cancelled", message: "Cancelled" });
    },
  };
  parent?.onCancel(cancel);
  return { token, cancel };
}
