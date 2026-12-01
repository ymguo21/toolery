/**
 * The AiClients of one provider each: build the provider request, drive the
 * host transport, and turn the streamed response into an AiResult.
 */

import {
  TooleryError,
  type AiCallOptions,
  type AiClient,
  type AiFinishReason,
  type AiGateway,
  type AiRequest,
  type AiResult,
  type AiStreamEvent,
  type AiUsage,
  type CancelToken,
  type HostTimers,
  type HttpResponseHead,
  type HttpStreamHandlers,
  type ProviderHttpRequest,
  type TransportFailure,
  type ImageData,
  type ImageStore,
  type Json,
  type ProviderConfig,
  type ProviderKind,
  type ProviderTransport,
} from "@toolery/protocol";
import type { ProviderAdapter, StreamInterpreter, StreamSink } from "./adapter.ts";
import { anthropicAdapter } from "./anthropic.ts";
import { cancelledError, classifyProviderError, readErrorBody, redactSecrets, transportError } from "./errors.ts";
import { geminiAdapter } from "./gemini.ts";
import { openAiAdapter } from "./openai.ts";
import { checkProvider, collectImages, prepareRequest, validateRequest } from "./resolve.ts";
import { SseParser } from "./sse.ts";
import { ThinkTagSplitter } from "./think.ts";
import { resolveEndpoint, urlForDisplay } from "./url.ts";

export type GatewayLog = (level: "debug" | "info" | "warn" | "error", message: string, data?: Json) => void;

export interface GatewayOptions {
  transport: ProviderTransport;
  images: ImageStore;
  timers: HostTimers;
  log?: GatewayLog;
  /** Overrides for the defaults below. */
  timeouts?: { firstByteMs?: number; idleMs?: number };
  /** Longest image edge in pixels requested from the image store. */
  imageMaxEdge?: number;
}

/**
 * Time allowed until the response head arrives. Generous because some proxies
 * hold the head back until the model produces its first token.
 */
export const DEFAULT_FIRST_BYTE_TIMEOUT_MS = 60_000;
/**
 * Time allowed between two body chunks. Reasoning models behind chat
 * completions send nothing while they think, so this is longer still.
 */
export const DEFAULT_IDLE_TIMEOUT_MS = 90_000;
/**
 * Longest image edge sent to providers. Large enough to keep small text in a
 * screenshot legible, small enough that providers do not downscale it again
 * (Anthropic, for one, resizes anything much larger).
 */
export const DEFAULT_IMAGE_MAX_EDGE = 1568;

/** Error bodies beyond this size are cut before parsing; the reason is always near the start. */
const MAX_ERROR_BODY = 64 * 1024;
/** A whole-JSON body (a server that ignored `stream: true`) larger than this is refused. */
const MAX_JSON_BODY = 16 * 1024 * 1024;

const ADAPTERS: { [kind in ProviderKind]: ProviderAdapter } = {
  "openai-compatible": openAiAdapter,
  anthropic: anthropicAdapter,
  gemini: geminiAdapter,
};

/**
 * Creates the gateway that hands out the AiClients tools use.
 *
 * Calls are never retried automatically: a failure is reported as it is, with
 * `retryable` telling the interface whether offering "try again" makes sense.
 */
export function createGateway(options: GatewayOptions): AiGateway {
  return { client: (provider) => createClient(options, provider) };
}

function createClient(options: GatewayOptions, configured: ProviderConfig | null): AiClient {
  const log: GatewayLog = options.log ?? (() => {});
  const firstByteMs = options.timeouts?.firstByteMs ?? DEFAULT_FIRST_BYTE_TIMEOUT_MS;
  const idleMs = options.timeouts?.idleMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const maxEdge = options.imageMaxEdge ?? DEFAULT_IMAGE_MAX_EDGE;

  return {
    async complete(request: AiRequest, callOptions: AiCallOptions = {}): Promise<AiResult> {
      const cancel = callOptions.cancel;
      if (cancel?.cancelled) throw cancelledError();

      validateRequest(request);
      const provider = checkProvider(configured);
      const providerId = provider.id;

      const refs = collectImages(request);
      const images = new Map<string, ImageData>();
      if (refs.length > 0) {
        const loaded = await withCancel(
          Promise.all(refs.map((ref) => options.images.getData(ref, { maxEdge }))),
          cancel,
          providerId,
        ).catch((error: unknown) => {
          throw TooleryError.from(error, { code: "unknown", provider: providerId, retryable: false });
        });
        refs.forEach((ref, index) => {
          const data = loaded[index];
          if (data) images.set(ref.id, data);
        });
      }
      if (cancel?.cancelled) throw cancelledError(providerId);

      const adapter = ADAPTERS[provider.kind];
      if (!adapter) {
        throw new TooleryError({
          code: "not_configured",
          message: `Provider "${providerId}" has an unknown kind "${String(provider.kind)}"`,
          provider: providerId,
          retryable: false,
        });
      }
      const prepared = prepareRequest(request, provider, images);
      const url = resolveEndpoint(provider.kind, provider.baseUrl, prepared.model, providerId);
      const built = adapter.build(prepared);

      log("debug", "AI request", {
        provider: providerId,
        kind: provider.kind,
        model: prepared.model,
        url: urlForDisplay(url),
        images: refs.length,
      });

      return runCall({
        transport: options.transport,
        timers: options.timers,
        log,
        providerId,
        kind: provider.kind,
        model: prepared.model,
        request: {
          providerId,
          url,
          method: "POST",
          headers: { ...(provider.headers ?? {}), ...built.headers },
          body: JSON.stringify(built.body),
          timeoutMs: firstByteMs,
          idleTimeoutMs: idleMs,
        },
        interpreter: adapter.interpreter(providerId),
        splitTags: provider.kind === "openai-compatible",
        firstByteMs,
        idleMs,
        ...(callOptions.onEvent ? { onEvent: callOptions.onEvent } : {}),
        ...(cancel ? { cancel } : {}),
      });
    },
  };
}

/** Rejects with "cancelled" as soon as the token fires, without waiting for `promise`. */
function withCancel<T>(promise: Promise<T>, cancel: CancelToken | undefined, providerId: string): Promise<T> {
  if (!cancel) return promise;
  return new Promise<T>((resolve, reject) => {
    const unsubscribe = cancel.onCancel(() => reject(cancelledError(providerId)));
    promise.then(
      (value) => {
        unsubscribe();
        resolve(value);
      },
      (error: unknown) => {
        unsubscribe();
        reject(error);
      },
    );
  });
}

interface CallSpec {
  transport: ProviderTransport;
  timers: HostTimers;
  log: GatewayLog;
  providerId: string;
  kind: ProviderKind;
  model: string;
  request: ProviderHttpRequest;
  interpreter: StreamInterpreter;
  splitTags: boolean;
  firstByteMs: number;
  idleMs: number;
  onEvent?: (event: AiStreamEvent) => void;
  cancel?: CancelToken;
}

type BodyMode = "pending" | "error" | "sniff" | "sse" | "json";

/**
 * Runs one HTTP exchange. Every transport callback is ignored once the call
 * has settled (success, failure, cancellation or timeout), so a host that
 * keeps delivering after being told to stop cannot change the outcome.
 */
function runCall(spec: CallSpec): Promise<AiResult> {
  return new Promise<AiResult>((resolve, reject) => {
    const { providerId, timers } = spec;
    const path = urlForDisplay(spec.request.url).replace(/^[a-z]+:\/\/[^/]+/i, "") || "/";

    let settled = false;
    let abortFn: (() => void) | undefined;
    let abortWanted = false;
    let timer: number | undefined;
    let unsubscribeCancel: (() => void) | undefined;

    let head: HttpResponseHead | undefined;
    let mode: BodyMode = "pending";
    let rawBody = "";
    const parser = new SseParser();
    const splitter = spec.splitTags ? new ThinkTagSplitter() : undefined;

    let text = "";
    let reasoning = "";
    let finishReason: AiFinishReason | undefined;
    let usage: AiUsage | undefined;
    let servedModel: string | undefined;
    let providerDone = false;
    let streamError: TooleryError | undefined;

    const clearTimer = (): void => {
      if (timer !== undefined) {
        timers.clearTimeout(timer);
        timer = undefined;
      }
    };
    const abortTransport = (): void => {
      if (abortFn) {
        const fn = abortFn;
        abortFn = undefined;
        try {
          fn();
        } catch {
          // The host failing to cancel changes nothing: the call is already over.
        }
      } else {
        abortWanted = true;
      }
    };
    const settle = (outcome: () => void, abort: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimer();
      unsubscribeCancel?.();
      if (abort) abortTransport();
      outcome();
    };
    const fail = (error: TooleryError, abort: boolean): void => {
      settle(() => {
        spec.log("debug", "AI request failed", { provider: providerId, code: error.info.code });
        reject(error);
      }, abort);
    };
    const armTimer = (ms: number, what: string): void => {
      clearTimer();
      if (!(ms > 0) || !Number.isFinite(ms)) return;
      timer = timers.setTimeout(() => {
        timer = undefined;
        fail(
          new TooleryError({
            code: "timeout",
            message: `${providerId}: ${what} within ${Math.round(ms / 1000)} s`,
            provider: providerId,
            retryable: true,
          }),
          true,
        );
      }, ms);
    };

    const deliver = (event: AiStreamEvent): void => {
      if (event.type === "text") text += event.delta;
      else reasoning += event.delta;
      if (!spec.onEvent) return;
      try {
        spec.onEvent(event);
      } catch (error) {
        spec.log("warn", "AI onEvent callback threw", { message: error instanceof Error ? error.message : String(error) });
      }
    };
    const emitSegments = (segments: { type: "text" | "reasoning"; delta: string }[]): void => {
      for (const segment of segments) deliver({ type: segment.type, delta: segment.delta });
    };

    const sink: StreamSink = {
      text(delta) {
        if (settled || delta === "") return;
        if (splitter) emitSegments(splitter.push(delta));
        else deliver({ type: "text", delta });
      },
      reasoning(delta) {
        if (settled || delta === "") return;
        // A separate reasoning channel means inline tags, if any, are literal text.
        if (splitter && !splitter.decided) emitSegments(splitter.passthrough());
        deliver({ type: "reasoning", delta });
      },
      finish(reason) {
        finishReason = reason;
      },
      usage(value) {
        usage = value;
      },
      model(id) {
        servedModel ??= id;
      },
      error(error) {
        streamError ??= error;
      },
      done() {
        providerDone = true;
      },
    };

    const handleSseEvents = (events: ReturnType<SseParser["feed"]>): void => {
      for (const event of events) {
        if (settled || streamError) return;
        const data = event.data.trim();
        if (data === "") continue;
        if (data === "[DONE]") {
          sink.done();
          continue;
        }
        let value: unknown;
        try {
          value = JSON.parse(data);
        } catch {
          if (!event.truncated) {
            spec.log("warn", "AI stream event is not JSON; skipped", { provider: providerId, length: data.length });
          }
          continue;
        }
        spec.interpreter.data(value, event.event, sink);
      }
      if (streamError && !settled) fail(streamError, true);
    };

    const finishSuccess = (): void => {
      if (splitter) emitSegments(splitter.end());
      if (streamError) {
        fail(streamError, false);
        return;
      }
      if (!providerDone && finishReason === undefined) {
        fail(
          new TooleryError({
            code: "network",
            message: `${providerId}: the response ended before the provider finished it`,
            provider: providerId,
            retryable: true,
          }),
          false,
        );
        return;
      }
      const reason = finishReason ?? "stop";
      if (reason === "content_filter" && text === "") {
        fail(
          new TooleryError({
            code: "content_filter",
            message: `${providerId}: the response was blocked by the provider's content filter`,
            provider: providerId,
            retryable: false,
          }),
          false,
        );
        return;
      }
      const result: AiResult = {
        text,
        finishReason: reason,
        provider: providerId,
        model: servedModel ?? spec.model,
      };
      if (reasoning !== "") result.reasoning = reasoning;
      if (usage && (usage.inputTokens !== undefined || usage.outputTokens !== undefined)) result.usage = usage;
      settle(() => resolve(result), false);
    };

    const handleHead = (value: HttpResponseHead): void => {
      head = value;
      mode = value.status >= 200 && value.status < 300 ? "sniff" : "error";
      armTimer(spec.idleMs, "the provider stopped sending data");
    };

    const handlers: HttpStreamHandlers = {
      onHead(value: HttpResponseHead): void {
        if (settled || head) return;
        handleHead(value);
      },
      onText(chunk: string): void {
        if (settled) return;
        if (!head) handleHead({ status: 200, headers: {} });
        armTimer(spec.idleMs, "the provider stopped sending data");
        if (mode === "error") {
          if (rawBody.length < MAX_ERROR_BODY) rawBody += chunk.slice(0, MAX_ERROR_BODY - rawBody.length);
          return;
        }
        if (mode === "sniff") {
          rawBody += chunk;
          const first = rawBody.search(/\S/);
          if (first === -1) return;
          const pending = rawBody;
          rawBody = "";
          if (pending[first] === "{" || pending[first] === "[") {
            mode = "json";
            rawBody = pending;
          } else {
            mode = "sse";
            handleSseEvents(parser.feed(pending));
          }
          return;
        }
        if (mode === "json") {
          rawBody += chunk;
          if (rawBody.length > MAX_JSON_BODY) {
            fail(
              new TooleryError({ code: "server", message: `${providerId}: the response is too large`, provider: providerId, retryable: false }),
              true,
            );
          }
          return;
        }
        handleSseEvents(parser.feed(chunk));
      },
      onEnd(): void {
        if (settled) return;
        clearTimer();
        if (!head) {
          fail(
            new TooleryError({ code: "network", message: `${providerId}: the connection closed without a response`, provider: providerId, retryable: true }),
            false,
          );
          return;
        }
        if (mode === "error") {
          fail(
            classifyProviderError({
              providerId,
              kind: spec.kind,
              status: head.status,
              fields: readErrorBody(rawBody),
              headers: head.headers,
              path,
            }),
            false,
          );
          return;
        }
        if (mode === "json") {
          let value: unknown;
          try {
            value = JSON.parse(rawBody);
          } catch {
            fail(
              new TooleryError({
                code: "server",
                message: `${providerId}: the response is neither an event stream nor valid JSON`,
                provider: providerId,
                retryable: false,
              }),
              false,
            );
            return;
          }
          spec.interpreter.whole(value, sink);
        } else if (mode === "sse") {
          handleSseEvents(parser.end());
          if (settled) return;
        }
        finishSuccess();
      },
      onFailure(failure: TransportFailure): void {
        if (settled) return;
        fail(failure.code === "cancelled" ? cancelledError(providerId) : transportError(failure, providerId), false);
      },
    };

    if (spec.cancel) {
      unsubscribeCancel = spec.cancel.onCancel(() => fail(cancelledError(providerId), true));
      if (settled) return;
    }
    armTimer(spec.firstByteMs, "no response arrived");
    try {
      abortFn = spec.transport.send(spec.request, handlers);
    } catch (error) {
      const message = redactSecrets(error instanceof Error ? error.message : String(error));
      fail(new TooleryError({ code: "network", message: `${providerId}: ${message}`, provider: providerId, retryable: true }), false);
      return;
    }
    // The call ended while `send` was still running; stop the request it started.
    if (abortWanted) abortTransport();
  });
}
