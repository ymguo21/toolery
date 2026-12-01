/**
 * ProviderTransport on Node's fetch: origin check, credentials, streaming
 * UTF-8 decoding, first-byte and idle timeouts, cancellation.
 */

import { providerOrigin, urlForDisplay } from "@toolery/gateway";
import type {
  HttpResponseHead,
  HttpStreamHandlers,
  ProviderConfig,
  ProviderHttpRequest,
  ProviderKind,
  ProviderTransport,
  TransportFailure,
} from "@toolery/protocol";
import type { LogLevel } from "./log.ts";

export const DEFAULT_FIRST_BYTE_MS = 60_000;
export const DEFAULT_IDLE_MS = 90_000;

/** Header names that carry credentials. The gateway may not set them; the transport removes any it finds. */
export const CREDENTIAL_HEADERS = ["authorization", "x-api-key", "x-goog-api-key", "proxy-authorization", "cookie"];

/** The header that carries the key for a provider kind. */
export function credentialHeader(kind: ProviderKind, key: string): [string, string] {
  switch (kind) {
    case "anthropic":
      return ["x-api-key", key];
    case "gemini":
      return ["x-goog-api-key", key];
    default:
      return ["authorization", `Bearer ${key}`];
  }
}

/** Origin of a URL as the transport compares it, or null for something that is not an absolute http(s) URL. */
export function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

/** What the debug panel shows about one request. Never contains credentials. */
export interface HttpRecord {
  providerId: string;
  method: string;
  /** Without query or fragment. */
  url: string;
  headers: { [name: string]: string };
  /** The body with long base64 runs shortened. */
  body?: string;
}

/** Shortens base64 runs (image data) so a request body stays readable. */
export function shortenBody(body: string): string {
  return body.replace(/[A-Za-z0-9+/=]{512,}/g, (run) => `[${run.length} base64 characters]`);
}

export interface NodeTransportOptions {
  providers: () => readonly ProviderConfig[];
  credential: (providerId: string) => string | undefined;
  log: (level: LogLevel, message: string, data?: unknown) => void;
  /** Defaults to the global fetch. */
  fetch?: typeof fetch;
  onRequest?: (record: HttpRecord) => void;
  defaultFirstByteMs?: number;
  defaultIdleMs?: number;
}

/**
 * Creates the transport. Handlers are called asynchronously, at most one of
 * `onEnd` / `onFailure`, and never after the returned cancel function ran.
 * Redirects are not followed: a 3xx reaches the gateway as it is, so a key is
 * never sent to the target of a redirect.
 */
export function createNodeTransport(options: NodeTransportOptions): ProviderTransport {
  const doFetch = options.fetch ?? fetch;
  return {
    send(request: ProviderHttpRequest, handlers: HttpStreamHandlers): () => void {
      const controller = new AbortController();
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const clearTimer = (): void => {
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
      };
      const fail = (failure: TransportFailure): void => {
        if (settled) return;
        settled = true;
        clearTimer();
        controller.abort();
        options.log(failure.code === "cancelled" ? "debug" : "warn", `transport: ${request.providerId} ${failure.code}: ${failure.message}`);
        handlers.onFailure(failure);
      };
      const arm = (ms: number, what: string): void => {
        clearTimer();
        timer = setTimeout(() => fail({ code: "timeout", message: `No ${what} within ${ms} ms` }), ms);
      };

      const start = async (): Promise<void> => {
        const provider = options.providers().find((p) => p.id === request.providerId);
        if (!provider) return fail({ code: "not_configured", message: `No provider "${request.providerId}" in settings` });
        let expected: string | null;
        try {
          expected = originOf(providerOrigin(provider.baseUrl, provider.id));
        } catch {
          expected = null;
        }
        if (expected === null) return fail({ code: "not_configured", message: `Provider "${provider.id}" has an unusable base URL` });
        const actual = originOf(request.url);
        if (actual !== expected) {
          return fail({
            code: "permission_denied",
            message: `Refusing to send a request for "${provider.id}" to ${actual ?? "an invalid URL"}; the configured origin is ${expected}`,
          });
        }

        const headers: { [name: string]: string } = {};
        for (const [name, value] of Object.entries(request.headers ?? {})) {
          if (!CREDENTIAL_HEADERS.includes(name.toLowerCase())) headers[name] = value;
        }
        options.onRequest?.({
          providerId: provider.id,
          method: request.method,
          url: urlForDisplay(request.url),
          headers: { ...headers },
          ...(request.body !== undefined ? { body: shortenBody(request.body) } : {}),
        });
        const key = options.credential(provider.id);
        if (key !== undefined) {
          const [name, value] = credentialHeader(provider.kind, key);
          headers[name] = value;
        }
        options.log("debug", `transport: ${request.method} ${urlForDisplay(request.url)} (${provider.id}${key === undefined ? ", no credential" : ""})`);

        arm(request.timeoutMs ?? options.defaultFirstByteMs ?? DEFAULT_FIRST_BYTE_MS, "response");
        let response: Response;
        try {
          response = await doFetch(request.url, {
            method: request.method,
            headers,
            ...(request.body !== undefined ? { body: request.body } : {}),
            signal: controller.signal,
            redirect: "manual",
          });
        } catch (error) {
          return fail({ code: "network", message: error instanceof Error ? error.message : String(error) });
        }
        if (settled) return;
        const idleMs = request.idleTimeoutMs ?? options.defaultIdleMs ?? DEFAULT_IDLE_MS;
        arm(idleMs, "data");
        const head: HttpResponseHead = { status: response.status, headers: {} };
        response.headers.forEach((value, name) => {
          head.headers[name.toLowerCase()] = value;
        });
        handlers.onHead(head);
        if (settled) return;

        const decoder = new TextDecoder("utf-8");
        const body = response.body;
        try {
          if (body) {
            const reader = body.getReader();
            for (;;) {
              const { done, value } = await reader.read();
              if (settled) {
                void reader.cancel().catch(() => {});
                return;
              }
              if (done) break;
              arm(idleMs, "data");
              const text = decoder.decode(value, { stream: true });
              if (text !== "") handlers.onText(text);
              if (settled) return;
            }
          }
          const rest = decoder.decode();
          if (rest !== "") handlers.onText(rest);
        } catch (error) {
          return fail({ code: "network", message: error instanceof Error ? error.message : String(error) });
        }
        if (settled) return;
        settled = true;
        clearTimer();
        handlers.onEnd();
      };

      void Promise.resolve()
        .then(start)
        .catch((error: unknown) => fail({ code: "network", message: error instanceof Error ? error.message : String(error) }));

      return () => {
        if (settled) return;
        settled = true;
        clearTimer();
        controller.abort();
      };
    },
  };
}
