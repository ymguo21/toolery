/**
 * The protocol objects the runtime and the gateway need (timers, transport,
 * image store, file reads, actions, settings), built on top of the flat
 * `NativeHost` functions. Every asynchronous native operation is tracked here
 * by an id; answers for ids that are unknown (never issued, already answered,
 * or cancelled) are ignored, so a late or duplicate answer from the host can
 * never change an outcome.
 */

import {
  TooleryError,
  type ActionName,
  type HostSettings,
  type HostTimers,
  type HttpResponseHead,
  type HttpStreamHandlers,
  type ImageData,
  type ImageDataOptions,
  type ImageRef,
  type ImageStore,
  type Json,
  type JsonObject,
  type ProviderHttpRequest,
  type ProviderTransport,
  type TransportFailure,
} from "@toolery/protocol";
import { errorInfoFrom, isRecord, messageOf, parseJson, toJson } from "./json.ts";
import type { ActionContext, LogLevel, NativeHost } from "./native.ts";

const TRANSPORT_CODES: readonly TransportFailure["code"][] = ["network", "timeout", "cancelled", "permission_denied", "not_configured"];

const REQUIRED_MEMBERS: readonly (keyof NativeHost)[] = [
  "settings",
  "now",
  "log",
  "startTimer",
  "cancelTimer",
  "httpSend",
  "httpCancel",
  "readText",
  "imageData",
  "performAction",
  "postToView",
];

/** Throws a plain Error naming every required member that is missing or not a function. */
export function checkNativeHost(native: unknown): asserts native is NativeHost {
  if (!isRecord(native) && typeof native !== "function") {
    throw new Error("createCore needs the native host object");
  }
  const host = native as { [key: string]: unknown };
  const missing = REQUIRED_MEMBERS.filter((name) => typeof host[name] !== "function");
  if (missing.length > 0) throw new Error(`The native host lacks: ${missing.join(", ")}`);
}

type Expect = "text" | "json";

interface PendingCall {
  what: string;
  expects: Expect;
  check: (value: unknown) => unknown;
  resolve(value: unknown): void;
  reject(error: TooleryError): void;
}

/** Checks a settings object just enough that the runtime and gateway can rely on its shape. */
export function checkSettings(value: unknown): HostSettings {
  const problems: string[] = [];
  if (!isRecord(value)) throw new TooleryError({ code: "not_configured", message: "Host settings are not an object" });
  const ai = value.ai;
  if (!isRecord(ai) || !Array.isArray(ai.providers) || !ai.providers.every(isRecord)) problems.push("ai needs providers (an array of objects)");
  const languages = value.languages;
  if (!isRecord(languages) || typeof languages.primary !== "string" || typeof languages.secondary !== "string") {
    problems.push("languages needs primary and secondary strings");
  }
  if (typeof value.locale !== "string" || value.locale === "") problems.push("locale must be a non-empty string");
  if (value.theme !== "light" && value.theme !== "dark") problems.push('theme must be "light" or "dark"');
  if (value.toolParams !== undefined && !isRecord(value.toolParams)) problems.push("toolParams must be an object");
  if (value.toolProviders !== undefined && !isRecord(value.toolProviders)) problems.push("toolProviders must be an object");
  if (problems.length > 0) {
    throw new TooleryError({ code: "not_configured", message: `Host settings are not valid: ${problems.join("; ")}` });
  }
  return {
    ...(value as unknown as HostSettings),
    toolParams: (value.toolParams as HostSettings["toolParams"] | undefined) ?? {},
    toolProviders: (value.toolProviders as HostSettings["toolProviders"] | undefined) ?? {},
  };
}

function checkImageData(value: unknown): ImageData {
  if (
    !isRecord(value) ||
    typeof value.base64 !== "string" ||
    typeof value.mime !== "string" ||
    typeof value.width !== "number" ||
    typeof value.height !== "number"
  ) {
    throw new TooleryError({ code: "unknown", message: "The host answered imageData without base64, mime, width and height" });
  }
  return { base64: value.base64, mime: value.mime, width: value.width, height: value.height };
}

/**
 * Owns the id tables. One per core; shared by every session.
 */
export class NativeLink {
  private counter = 0;
  private readonly calls = new Map<string, PendingCall>();
  private readonly timerCallbacks = new Map<string, () => void>();
  private readonly requests = new Map<string, HttpStreamHandlers>();
  private disposed = false;

  readonly timers: HostTimers;
  readonly transport: ProviderTransport;
  readonly images: ImageStore;

  constructor(readonly native: NativeHost) {
    this.timers = {
      setTimeout: (callback, ms) => this.startTimer(callback, ms),
      clearTimeout: (handle) => this.cancelTimer(handle),
      now: () => {
        const value = this.native.now();
        return typeof value === "number" && Number.isFinite(value) ? value : Date.now();
      },
    };
    this.transport = { send: (request, handlers) => this.httpSend(request, handlers) };
    this.images = { getData: (image, options) => this.imageData(image, options) };
  }

  private nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}${this.counter}`;
  }

  // ───────────── logging and settings ─────────────

  /** Never throws. */
  log(level: LogLevel, message: string, data?: Json | unknown): void {
    try {
      this.native.log(level, message, data === undefined ? "" : toJson(data));
    } catch {
      // A failing log must never break the core.
    }
  }

  settings(): HostSettings {
    let text: unknown;
    try {
      text = this.native.settings();
    } catch (error) {
      throw new TooleryError({ code: "not_configured", message: `The host could not provide settings: ${messageOf(error)}` });
    }
    let value: unknown;
    try {
      value = parseJson(text, "settings");
    } catch (error) {
      throw new TooleryError({ code: "not_configured", message: messageOf(error) });
    }
    return checkSettings(value);
  }

  // ───────────── timers ─────────────

  private timerHandles = new Map<number, string>();
  private nextHandle = 0;

  private startTimer(callback: () => void, ms: number): number {
    this.nextHandle += 1;
    const handle = this.nextHandle;
    const id = `t${handle}`;
    this.timerCallbacks.set(id, callback);
    this.timerHandles.set(handle, id);
    const delay = typeof ms === "number" && ms > 0 && Number.isFinite(ms) ? ms : 0;
    try {
      this.native.startTimer(id, delay);
    } catch (error) {
      this.timerCallbacks.delete(id);
      this.timerHandles.delete(handle);
      this.log("error", `startTimer failed: ${messageOf(error)}`);
    }
    return handle;
  }

  private cancelTimer(handle: number): void {
    const id = this.timerHandles.get(handle);
    if (id === undefined) return;
    this.timerHandles.delete(handle);
    this.timerCallbacks.delete(id);
    try {
      this.native.cancelTimer(id);
    } catch (error) {
      this.log("warn", `cancelTimer failed: ${messageOf(error)}`);
    }
  }

  timerFired(id: string): void {
    const callback = this.timerCallbacks.get(id);
    if (!callback) return;
    this.timerCallbacks.delete(id);
    this.timerHandles.delete(Number(id.slice(1)));
    try {
      callback();
    } catch (error) {
      this.log("error", `A timer callback threw: ${messageOf(error)}`);
    }
  }

  // ───────────── HTTP ─────────────

  private httpSend(request: ProviderHttpRequest, handlers: HttpStreamHandlers): () => void {
    if (this.disposed) throw new Error("The core has been disposed");
    const id = this.nextId("h");
    this.requests.set(id, handlers);
    try {
      this.native.httpSend(id, toJson(request));
    } catch (error) {
      this.requests.delete(id);
      // The gateway turns a throwing `send` into a "network" error.
      throw error;
    }
    return () => {
      if (!this.requests.delete(id)) return;
      try {
        this.native.httpCancel(id);
      } catch (error) {
        this.log("warn", `httpCancel failed: ${messageOf(error)}`);
      }
    };
  }

  private handlers(id: string): HttpStreamHandlers | undefined {
    return typeof id === "string" ? this.requests.get(id) : undefined;
  }

  httpHead(id: string, status: number, headersJson: string): void {
    const handlers = this.handlers(id);
    if (!handlers) return;
    const headers: { [name: string]: string } = {};
    try {
      const parsed = headersJson === "" || headersJson === undefined ? {} : parseJson(headersJson, "httpHead headers");
      if (isRecord(parsed)) {
        for (const [name, value] of Object.entries(parsed)) {
          if (typeof value === "string") headers[name.toLowerCase()] = value;
          else if (typeof value === "number") headers[name.toLowerCase()] = String(value);
        }
      }
    } catch (error) {
      this.log("warn", messageOf(error));
    }
    const head: HttpResponseHead = { status: typeof status === "number" && Number.isFinite(status) ? Math.trunc(status) : 0, headers };
    handlers.onHead(head);
  }

  httpText(id: string, chunk: string): void {
    const handlers = this.handlers(id);
    if (!handlers || typeof chunk !== "string" || chunk === "") return;
    handlers.onText(chunk);
  }

  httpEnd(id: string): void {
    const handlers = this.handlers(id);
    if (!handlers) return;
    this.requests.delete(id);
    handlers.onEnd();
  }

  httpFail(id: string, code: string, message: string): void {
    const handlers = this.handlers(id);
    if (!handlers) return;
    this.requests.delete(id);
    const known = (TRANSPORT_CODES as readonly string[]).includes(code) ? (code as TransportFailure["code"]) : "network";
    handlers.onFailure({ code: known, message: typeof message === "string" && message !== "" ? message : `HTTP request failed (${String(code)})` });
  }

  // ───────────── request / response calls ─────────────

  private call<T>(what: string, expects: Expect, check: (value: unknown) => T, issue: (id: string) => void): Promise<T> {
    if (this.disposed) return Promise.reject(new TooleryError({ code: "cancelled", message: "The core has been disposed" }));
    return new Promise<T>((resolve, reject) => {
      const id = this.nextId("c");
      this.calls.set(id, { what, expects, check, resolve: resolve as (value: unknown) => void, reject });
      try {
        issue(id);
      } catch (error) {
        this.calls.delete(id);
        reject(TooleryError.from(error, { code: "unknown", message: `${what} failed in the host: ${messageOf(error)}` }));
      }
    });
  }

  private settle(id: string, outcome: { value: unknown } | { error: TooleryError }): void {
    const call = typeof id === "string" ? this.calls.get(id) : undefined;
    if (!call) return;
    this.calls.delete(id);
    if ("error" in outcome) {
      call.reject(outcome.error);
      return;
    }
    try {
      call.resolve(call.check(outcome.value));
    } catch (error) {
      call.reject(TooleryError.from(error, { code: "unknown" }));
    }
  }

  resolveText(id: string, text: string): void {
    const call = this.calls.get(id);
    if (call && call.expects === "json") {
      // Text for a JSON call: treat it as JSON text, the more likely intent.
      this.resolveCall(id, text);
      return;
    }
    this.settle(id, { value: text });
  }

  resolveCall(id: string, valueJson: string): void {
    const call = this.calls.get(id);
    if (!call) return;
    let value: unknown;
    try {
      value = valueJson === undefined || valueJson === "" ? null : parseJson(valueJson, `${call.what} result`);
    } catch (error) {
      this.settle(id, { error: new TooleryError({ code: "unknown", message: messageOf(error) }) });
      return;
    }
    this.settle(id, { value });
  }

  rejectCall(id: string, errorJson: string): void {
    const call = this.calls.get(id);
    if (!call) return;
    let value: unknown = errorJson;
    try {
      value = JSON.parse(errorJson) as unknown;
    } catch {
      // Plain text is used as the message.
    }
    this.settle(id, { error: new TooleryError(errorInfoFrom(value, `${call.what} failed in the host`)) });
  }

  readText(folder: string, path: string): Promise<string> {
    return this.call(
      `readText(${JSON.stringify(path)})`,
      "text",
      (value) => {
        if (typeof value !== "string") throw new TooleryError({ code: "unknown", message: "The host answered readText without text" });
        return value;
      },
      (id) => this.native.readText(id, folder, path),
    );
  }

  imageData(image: ImageRef, options?: ImageDataOptions): Promise<ImageData> {
    return this.call("imageData", "json", checkImageData, (id) => this.native.imageData(id, toJson(image), toJson(options ?? {})));
  }

  performAction(action: ActionName, payload: JsonObject, context: ActionContext): Promise<Json> {
    return this.call(
      `action "${action}"`,
      "json",
      (value) => value as Json,
      (id) => this.native.performAction(id, action, toJson(payload), toJson(context)),
    );
  }

  /** Fails every pending call and forgets every timer and request. */
  dispose(): void {
    this.disposed = true;
    for (const [id, call] of [...this.calls]) {
      this.calls.delete(id);
      call.reject(new TooleryError({ code: "cancelled", message: "The core has been disposed" }));
    }
    for (const id of [...this.timerCallbacks.keys()]) {
      try {
        this.native.cancelTimer(id);
      } catch {
        // ignore
      }
    }
    this.timerCallbacks.clear();
    this.timerHandles.clear();
    for (const [id, handlers] of [...this.requests]) {
      this.requests.delete(id);
      try {
        this.native.httpCancel(id);
      } catch {
        // ignore
      }
      handlers.onFailure({ code: "cancelled", message: "The core has been disposed" });
    }
  }

  /** Counts of outstanding operations, for tests and diagnostics. */
  outstanding(): { calls: number; timers: number; requests: number } {
    return { calls: this.calls.size, timers: this.timerCallbacks.size, requests: this.requests.size };
  }
}
