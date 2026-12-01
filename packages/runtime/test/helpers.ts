import {
  TooleryError,
  type AiCallOptions,
  type AiClient,
  type AiGateway,
  type AiRequest,
  type AiResult,
  type HostBridge,
  type HostSettings,
  type HostTimers,
  type Json,
  type ProviderConfig,
  type ToolManifest,
  type RuntimeToViewMessage,
  type StepContext,
  type StepDefinition,
  type ViewChannel,
  type ViewSnapshot,
  type ViewToolbar,
  type ViewToRuntimeMessage,
  type JsonObject,
} from "@toolery/protocol";
import { resolveTool, type ResolvedTool } from "../src/index.ts";

/** Lets every pending promise chain run. */
export async function flush(rounds = 50): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Timers that only move when the test says so. */
export class FakeTimers implements HostTimers {
  time = 1000;
  private nextHandle = 1;
  private readonly pending = new Map<number, { at: number; callback: () => void }>();

  setTimeout(callback: () => void, ms: number): number {
    const handle = this.nextHandle++;
    this.pending.set(handle, { at: this.time + Math.max(0, ms), callback });
    return handle;
  }

  clearTimeout(handle: number): void {
    this.pending.delete(handle);
  }

  now(): number {
    return this.time;
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  /** Moves time forward, firing due timers in order. */
  advance(ms: number): void {
    const end = this.time + ms;
    for (;;) {
      let next: [number, { at: number; callback: () => void }] | undefined;
      for (const entry of this.pending) if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry;
      if (!next) break;
      this.pending.delete(next[0]);
      this.time = next[1].at;
      next[1].callback();
    }
    this.time = end;
  }
}

export interface LogEntry {
  level: string;
  message: string;
  data?: Json;
}

export function defaultSettings(overrides: Partial<HostSettings> = {}): HostSettings {
  return {
    ai: { providers: [] },
    languages: { primary: "zh-Hans", secondary: "en" },
    locale: "en",
    theme: "light",
    toolParams: {},
    toolProviders: {},
    ...overrides,
  };
}

export interface FakeHost extends HostBridge {
  timers: FakeTimers;
  logs: LogEntry[];
  files: Map<string, string>;
  stepFiles: Map<string, StepDefinition | (() => unknown)>;
  actions: { action: string; payload: JsonObject; context: { runId: string; toolId: string } }[];
  resized: number[];
  toolbars: { toolbar: ViewToolbar; context: { runId: string; toolId: string } }[];
  reported: unknown[];
  settingsCalls: number;
  currentSettings: HostSettings;
  actionResult: (action: string, payload: JsonObject) => Promise<Json>;
  warnings(): string[];
}

/** A host whose files live in a map keyed by "folder:path". */
export function createFakeHost(settings: HostSettings = defaultSettings()): FakeHost {
  const host: FakeHost = {
    timers: new FakeTimers(),
    logs: [],
    files: new Map(),
    stepFiles: new Map(),
    actions: [],
    resized: [],
    toolbars: [],
    reported: [],
    settingsCalls: 0,
    currentSettings: settings,
    actionResult: async () => null,
    transport: { send: () => () => {} },
    images: {
      getData: async (image, options) => ({ base64: `QUJD-${image.id}-${options?.maxEdge ?? "full"}`, mime: "image/png", width: 1, height: 1 }),
    },
    settings() {
      host.settingsCalls++;
      return host.currentSettings;
    },
    async readText(folder, relativePath) {
      const key = `${folder}:${relativePath}`;
      const text = host.files.get(key);
      if (text === undefined) throw new TooleryError({ code: "not_configured", message: `no file ${key}` });
      return text;
    },
    async loadStep(folder, relativePath) {
      const entry = host.stepFiles.get(`${folder}:${relativePath}`);
      if (entry === undefined) throw new Error(`no step file ${folder}:${relativePath}`);
      return typeof entry === "function" ? (entry() as StepDefinition) : entry;
    },
    async performAction(action, payload, context) {
      host.actions.push({ action, payload, context });
      return host.actionResult(action, payload);
    },
    log(level, message, data) {
      host.logs.push({ level, message, ...(data === undefined ? {} : { data }) });
    },
    viewResized(height) {
      host.resized.push(height);
    },
    viewCommandsChanged(toolbar, context) {
      host.toolbars.push({ toolbar, context });
    },
    reportError(error) {
      host.reported.push(error);
    },
    warnings() {
      return host.logs.filter((entry) => entry.level === "warn").map((entry) => entry.message);
    },
  };
  return host;
}

/** A view channel that records what the runtime posts and lets the test send messages. */
export class RecordingView implements ViewChannel {
  readonly posted: RuntimeToViewMessage[] = [];
  /** What the panel reports; tests flip it while the panel is open. */
  nativeToolbar?: boolean;
  private receiver: ((message: ViewToRuntimeMessage) => void) | null = null;

  post(message: RuntimeToViewMessage): void {
    this.posted.push(JSON.parse(JSON.stringify(message)) as RuntimeToViewMessage);
  }

  onMessage(receiver: (message: ViewToRuntimeMessage) => void): void {
    this.receiver = receiver;
  }

  /** Sends anything, including malformed messages. */
  send(message: unknown): void {
    if (!this.receiver) throw new Error("runtime has not registered a receiver");
    this.receiver(message as ViewToRuntimeMessage);
  }

  snapshots(): ViewSnapshot[] {
    return this.posted.flatMap((message) => (message.type === "snapshot" ? [message.snapshot] : []));
  }

  lastSnapshot(): ViewSnapshot {
    const all = this.snapshots();
    const last = all[all.length - 1];
    if (!last) throw new Error("no snapshot posted");
    return last;
  }

  results(requestId: string): RuntimeToViewMessage[] {
    return this.posted.filter((message) => message.type === "result" && message.requestId === requestId);
  }

  commands(): string[] {
    return this.posted.flatMap((message) => (message.type === "command" ? [message.id] : []));
  }

  progress(requestId: string): JsonObject[] {
    return this.posted.flatMap((message) => (message.type === "progress" && message.requestId === requestId ? [message.partial] : []));
  }
}

export type AiHandler = (request: AiRequest, options: AiCallOptions | undefined) => Promise<AiResult> | AiResult;

/**
 * A gateway whose clients answer from a handler the test sets. Records every
 * request, and the id of the provider its client was bound to.
 */
export class FakeAi implements AiGateway, AiClient {
  readonly requests: AiRequest[] = [];
  /** Parallel to `requests`; null for a client bound to no provider. */
  readonly providers: (string | null)[] = [];
  handler: AiHandler = (request) => ({ text: `echo:${JSON.stringify(request.messages[0]?.content)}`, finishReason: "stop", provider: "fake", model: "m" });

  client(provider: ProviderConfig | null): AiClient {
    return { complete: (request, options) => this.answer(provider, request, options) };
  }

  /** A client bound to no provider, for calling a step directly. */
  complete(request: AiRequest, options?: AiCallOptions): Promise<AiResult> {
    return this.answer(null, request, options);
  }

  private async answer(provider: ProviderConfig | null, request: AiRequest, options?: AiCallOptions): Promise<AiResult> {
    this.requests.push(request);
    this.providers.push(provider?.id ?? null);
    return this.handler(request, options);
  }
}

/** A step whose `run` the test controls: each call gets a deferred to settle. */
export class ControlledStep implements StepDefinition {
  readonly name = "controlled";
  readonly calls: { input: JsonObject; context: StepContext; result: Deferred<JsonObject> }[] = [];

  run(input: JsonObject, context: StepContext): Promise<JsonObject> {
    const result = deferred<JsonObject>();
    this.calls.push({ input, context, result });
    return result.promise;
  }

  get last(): { input: JsonObject; context: StepContext; result: Deferred<JsonObject> } {
    const call = this.calls[this.calls.length - 1];
    if (!call) throw new Error("step not called yet");
    return call;
  }
}

/** A step that returns its input with `ran: <name>` added. */
export function echoStep(name: string): StepDefinition {
  return { name, run: (input) => ({ ...input, ran: name }) };
}

export function manifest(overrides: Partial<ToolManifest> = {}): ToolManifest {
  return {
    api: 0,
    id: "demo",
    name: { en: "Demo", "zh-Hans": "演示" },
    version: "1.0.0",
    input: ["text"],
    steps: [{ id: "a", use: "core/echo", with: { text: "$input.text" } }],
    view: { use: "core/markdown", with: { text: "$steps.a.text" } },
    ...overrides,
  };
}

export function resolved(overrides: Partial<ToolManifest> = {}): ResolvedTool {
  return resolveTool({ manifest: manifest(overrides), folder: "mod" });
}

export const textInput = { kind: "text", text: "hello", source: "selection" } as const;
