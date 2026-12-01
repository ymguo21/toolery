/**
 * Test doubles: a scriptable transport, manual timers, an in-memory image
 * store, and helpers for cutting response bodies into arbitrary chunks.
 */

import {
  createCancelSource,
  TooleryError,
  type AiClient,
  type AiRequest,
  type HostTimers,
  type HttpStreamHandlers,
  type ImageData,
  type ImageDataOptions,
  type ImageRef,
  type ImageStore,
  type JsonBody,
  type ProviderConfig,
  type ProviderHttpRequest,
  type ProviderKind,
  type ProviderTransport,
  type TransportFailure,
} from "@toolery/protocol";
import { createGateway, type GatewayOptions } from "../src/index.ts";

export interface FakeCall {
  request: ProviderHttpRequest;
  handlers: HttpStreamHandlers;
  /** Number of times the gateway called the cancel function. */
  cancelCount: number;
  /** The request body, parsed. */
  body: JsonBody;
}

export interface Script {
  status?: number;
  headers?: { [name: string]: string };
  /** Body chunks, delivered in order. */
  chunks?: string[];
  /** How the response ends; default "end". */
  ending?: "end" | "none" | TransportFailure;
  /** Skip onHead entirely. */
  noHead?: boolean;
}

/** Plays a script into a call's handlers, synchronously. */
export function play(call: FakeCall, script: Script): void {
  if (!script.noHead) call.handlers.onHead({ status: script.status ?? 200, headers: script.headers ?? {} });
  for (const chunk of script.chunks ?? []) call.handlers.onText(chunk);
  const ending = script.ending ?? "end";
  if (ending === "end") call.handlers.onEnd();
  else if (ending !== "none") call.handlers.onFailure(ending);
}

export class FakeTransport implements ProviderTransport {
  readonly calls: FakeCall[] = [];
  /** When set, every send plays this script on the next microtask. */
  script: Script | undefined;
  /** When set, `send` throws this. */
  throwOnSend: Error | undefined;

  send(request: ProviderHttpRequest, handlers: HttpStreamHandlers): () => void {
    if (this.throwOnSend) throw this.throwOnSend;
    const call: FakeCall = {
      request,
      handlers,
      cancelCount: 0,
      body: request.body ? (JSON.parse(request.body) as JsonBody) : {},
    };
    this.calls.push(call);
    const script = this.script;
    if (script) void Promise.resolve().then(() => play(call, script));
    return () => {
      call.cancelCount++;
    };
  }

  last(): FakeCall {
    const call = this.calls[this.calls.length - 1];
    if (!call) throw new Error("no request was sent");
    return call;
  }
}

export class FakeTimers implements HostTimers {
  private time = 0;
  private nextHandle = 1;
  private readonly pending = new Map<number, { at: number; callback: () => void }>();

  setTimeout(callback: () => void, ms: number): number {
    const handle = this.nextHandle++;
    this.pending.set(handle, { at: this.time + ms, callback });
    return handle;
  }

  clearTimeout(handle: number): void {
    this.pending.delete(handle);
  }

  now(): number {
    return this.time;
  }

  get active(): number {
    return this.pending.size;
  }

  /** Moves time forward, running every timer that falls due, in order. */
  advance(ms: number): void {
    const target = this.time + ms;
    for (;;) {
      let next: [number, { at: number; callback: () => void }] | undefined;
      for (const entry of this.pending) {
        if (entry[1].at <= target && (!next || entry[1].at < next[1].at)) next = entry;
      }
      if (!next) break;
      this.pending.delete(next[0]);
      this.time = next[1].at;
      next[1].callback();
    }
    this.time = target;
  }
}

export class FakeImages implements ImageStore {
  readonly requests: { image: ImageRef; options: ImageDataOptions | undefined }[] = [];
  failWith: unknown;
  /** When set, getData waits for this promise first. */
  gate: Promise<void> | undefined;

  async getData(image: ImageRef, options?: ImageDataOptions): Promise<ImageData> {
    this.requests.push({ image, options });
    if (this.gate) await this.gate;
    if (this.failWith !== undefined) throw this.failWith;
    return { base64: `BASE64-${image.id}`, mime: "image/png", width: 10, height: 10 };
  }
}

export const IMAGE: ImageRef = { id: "img1", mime: "image/png", width: 800, height: 600 };

export const BASE_URLS: { [kind in ProviderKind]: string } = {
  "openai-compatible": "https://api.example.com/v1",
  anthropic: "https://api.anthropic.example",
  gemini: "https://gemini.example",
};

/** A provider of `kind` with the id "p" and the given model. */
export function testProvider(kind: ProviderKind, model = "test-model", extra: Partial<ProviderConfig> = {}): ProviderConfig {
  return { id: "p", kind, baseUrl: BASE_URLS[kind], model, ...extra };
}

export interface Harness {
  transport: FakeTransport;
  timers: FakeTimers;
  images: FakeImages;
  logs: { level: string; message: string; data?: unknown }[];
  /** The client of `provider`. */
  gateway: AiClient;
}

export function harness(provider: ProviderConfig | null, overrides: Partial<GatewayOptions> = {}): Harness {
  const transport = new FakeTransport();
  const timers = new FakeTimers();
  const images = new FakeImages();
  const logs: Harness["logs"] = [];
  const gateway = createGateway({
    transport,
    timers,
    images,
    log: (level, message, data) => logs.push({ level, message, data }),
    ...overrides,
  });
  return { transport, timers, images, logs, gateway: gateway.client(provider) };
}

export function ask(text: string, extra: Partial<AiRequest> = {}): AiRequest {
  return { messages: [{ role: "user", content: text }], ...extra };
}

/** Turns payload objects (or raw strings) into an SSE body. */
export function sse(events: (object | string)[], options: { eventNames?: boolean; newline?: string } = {}): string {
  const nl = options.newline ?? "\n";
  return events
    .map((event) => {
      const data = typeof event === "string" ? event : JSON.stringify(event);
      const name =
        options.eventNames && typeof event === "object" && "type" in event ? `event: ${String((event as { type: unknown }).type)}${nl}` : "";
      return `${name}data: ${data}${nl}${nl}`;
    })
    .join("");
}

/** Every character as its own chunk. */
export function perChar(text: string): string[] {
  return [...text];
}

/** Fixed-size chunks. */
export function every(text: string, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

/** Deterministic pseudo-random cut points. */
export function randomCuts(text: string, seed: number): string[] {
  let state = seed >>> 0 || 1;
  const rand = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    const size = 1 + Math.floor(rand() * 12);
    out.push(text.slice(i, i + size));
    i += size;
  }
  return out;
}

/** Runs one call against a script and returns the result plus the events the caller saw. */
export async function run(
  h: Harness,
  request: AiRequest,
  script: Script,
): Promise<{ result: Awaited<ReturnType<Harness["gateway"]["complete"]>>; events: { type: string; delta: string }[]; call: FakeCall }> {
  h.transport.script = script;
  const events: { type: string; delta: string }[] = [];
  const result = await h.gateway.complete(request, { onEvent: (event) => events.push(event) });
  return { result, events, call: h.transport.last() };
}

/** Runs one call that must fail and returns the TooleryError. */
export async function runError(h: Harness, request: AiRequest, script: Script): Promise<TooleryError> {
  h.transport.script = script;
  return expectTooleryError(h.gateway.complete(request));
}

export async function expectTooleryError(promise: Promise<unknown>): Promise<TooleryError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof TooleryError) return error;
    throw new Error(`expected TooleryError, got ${String(error)}`);
  }
  throw new Error("expected the call to fail");
}

export function concat(events: { type: string; delta: string }[], type: string): string {
  return events
    .filter((event) => event.type === type)
    .map((event) => event.delta)
    .join("");
}

export { createCancelSource };

/** Lets pending promise callbacks run. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}
