/**
 * The development host: a HostBridge on Node, plus what the page and the
 * tests need around it (building and loading tools, the AI switch, debug
 * records). The HTTP server in server.ts is a thin layer over this.
 */

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { StepLoader } from "@toolery/core";
import { createGateway } from "@toolery/gateway";
import { createRuntime, steps as runtimeSteps, type Run } from "@toolery/runtime";
import { steps as diffSteps } from "@toolery/steps-diff";
import { steps as textSteps } from "@toolery/steps-text";
import {
  TooleryError,
  type ActionName,
  type AiClient,
  type AiFinishReason,
  type AiGateway,
  type AiRequest,
  type AiUsage,
  type ErrorInfo,
  type FollowUpState,
  type HostBridge,
  type HostTimers,
  type Json,
  type JsonObject,
  type PipelineInput,
  type ProviderConfig,
  type ProviderTransport,
  type StepDefinition,
  type ViewChannel,
  type ViewToolbar,
} from "@toolery/protocol";
import { CredentialStore } from "./credentials.ts";
import { ToolLoader, type Discovery, type ToolEntry } from "./discovery.ts";
import { createFakeAi, type FakeAiOptions } from "./fake-ai.ts";
import { evaluateStepSource, FolderRegistry } from "./folders.ts";
import { MemoryImageStore } from "./images.ts";
import { LogBook, type LogEntry, type LogLevel } from "./log.ts";
import type { DevPaths } from "./paths.ts";
import { SettingsStore } from "./settings.ts";
import { createNodeTransport, type HttpRecord } from "./transport.ts";

/** Every core step, keyed "core/<name>". */
export const CORE_STEPS: { [name: string]: StepDefinition } = { ...runtimeSteps, ...textSteps, ...diffSteps };

/** Performs the actions that need the page: copy, replace-selection, insert-after-selection, open-url, speak, close. */
export interface PageActions {
  perform(action: ActionName, payload: JsonObject, context: { runId: string; toolId: string }): Promise<Json>;
}

/** One AI call as the debug panel shows it. */
export interface AiRecord {
  id: number;
  toolId: string;
  time: number;
  fake: boolean;
  request: AiRequest;
  status: "running" | "done" | "error";
  text?: string;
  reasoning?: string;
  finishReason?: AiFinishReason;
  usage?: AiUsage;
  provider?: string;
  model?: string;
  error?: ErrorInfo;
  /** The HTTP request the gateway built for it, without credentials. */
  http?: HttpRecord;
}

export type HostEvent =
  | { type: "log"; entry: LogEntry }
  | { type: "ai"; record: AiRecord }
  | { type: "error"; error: ErrorInfo; runId: string; toolId: string }
  | { type: "resize"; height: number; runId: string; toolId: string }
  /** A view declared its commands and parameter controls (already checked by the runtime). */
  | { type: "toolbar"; toolbar: ViewToolbar; runId: string; toolId: string }
  /** The follow-up state of a panel changed in a way its input field cares about. */
  | { type: "follow-up"; followUp: FollowUpState; runId: string; toolId: string };

export interface DevHostOptions {
  paths: DevPaths;
  /** Where tools are built to. Default: `<data dir>/build`. */
  buildDir?: string;
  /** Environment for credentials (TOOLERY_KEY_*). Default: none, so tests are not affected by the shell. */
  env?: NodeJS.ProcessEnv;
  /** Used by the default transport. */
  fetch?: typeof fetch;
  /** Replaces the Node transport under the gateway. */
  transport?: ProviderTransport;
  /** Replaces the AI entirely (both fake and gateway). */
  ai?: (toolId: string) => AiClient;
  /** Options for the fake AI. */
  fake?: Omit<FakeAiOptions, "timers">;
  /** Forces the gateway (true) or the fake AI (false) regardless of settings and credentials. */
  forceGateway?: boolean;
  snapshotIntervalMs?: number;
  /** Print log entries at or above this level to stderr. */
  echoLogs?: LogLevel | false;
  timers?: HostTimers;
}

/** HostTimers on Node; handles are numbers as the protocol wants. */
export function nodeTimers(): HostTimers {
  const handles = new Map<number, ReturnType<typeof setTimeout>>();
  let next = 0;
  return {
    setTimeout(callback, ms) {
      const id = ++next;
      handles.set(
        id,
        setTimeout(() => {
          handles.delete(id);
          callback();
        }, Math.max(0, ms)),
      );
      return id;
    },
    clearTimeout(id) {
      const handle = handles.get(id);
      if (handle !== undefined) clearTimeout(handle);
      handles.delete(id);
    },
    now: () => performance.now(),
  };
}

export interface StartedRun {
  run: Run;
  entry: ToolEntry;
}

export class DevHost {
  readonly paths: DevPaths;
  readonly timers: HostTimers;
  readonly logs: LogBook;
  readonly credentials: CredentialStore;
  readonly settings: SettingsStore;
  readonly images = new MemoryImageStore();
  readonly folders = new FolderRegistry();
  readonly loader: ToolLoader;
  readonly stepLoader: StepLoader;
  readonly transport: ProviderTransport;
  readonly gateway: AiGateway;
  readonly bridge: HostBridge;
  /** Set by the server once a page can perform actions. */
  page: PageActions | null = null;
  private readonly records: AiRecord[] = [];
  private recordId = 0;
  private lastProblems = "[]";
  private readonly listeners = new Set<(event: HostEvent) => void>();

  constructor(private readonly options: DevHostOptions) {
    this.paths = options.paths;
    this.timers = options.timers ?? nodeTimers();
    let credentials: CredentialStore | null = null;
    this.logs = new LogBook({ secrets: () => credentials?.secrets() ?? [], echo: options.echoLogs ?? false });
    this.logs.onEntry((entry) => this.emit({ type: "log", entry }));
    const problem = (message: string): void => void this.logs.add("error", message);
    credentials = new CredentialStore(join(this.paths.dataDir, "credentials.json"), options.env ?? {}, problem);
    this.credentials = credentials;
    this.settings = new SettingsStore(join(this.paths.dataDir, "settings.json"), problem);
    this.loader = new ToolLoader(this.paths, this.folders, options.buildDir ?? join(this.paths.dataDir, "build"));
    this.stepLoader = new StepLoader({ readText: (folder, path) => this.folders.readText(folder, path), evaluate: evaluateStepSource });
    this.transport =
      options.transport ??
      createNodeTransport({
        providers: () => this.settings.ai().providers,
        credential: (id) => this.credentials.get(id),
        log: (level, message, data) => this.log(level, message, data),
        onRequest: (record) => this.attachHttp(record),
        ...(options.fetch ? { fetch: options.fetch } : {}),
      });
    this.gateway = createGateway({
      transport: this.transport,
      images: this.images,
      timers: this.timers,
      log: (level, message, data) => this.log(level, `[gateway] ${message}`, data),
    });
    this.bridge = this.createBridge();
  }

  log(level: LogLevel, message: string, data?: unknown): void {
    this.logs.add(level, message, data);
  }

  on(listener: (event: HostEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: HostEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // Listeners must not break the host.
      }
    }
  }

  /** Recent AI calls, oldest first. */
  aiRecords(): AiRecord[] {
    return structuredClone(this.records);
  }

  /**
   * Why the fake AI is in use, or null when calls go through the gateway:
   * "switch" (the user turned it on) or "no-credentials" (no provider has a key).
   */
  fakeReason(): "switch" | "no-credentials" | null {
    if (this.options.forceGateway === true) return null;
    if (this.options.forceGateway === false) return "switch";
    const settings = this.settings.get();
    if (settings.fakeAi) return "switch";
    if (!settings.ai.providers.some((p) => this.credentials.has(p.id))) return "no-credentials";
    return null;
  }

  /** Builds the tools whose sources changed and loads them all. */
  async discover(): Promise<Discovery> {
    const found = await this.loader.discover();
    // Report each set of problems once, not on every scan.
    const key = JSON.stringify(found.problems);
    if (key !== this.lastProblems) {
      this.lastProblems = key;
      for (const problem of found.problems) this.log("warn", `${problem.file}: ${problem.message}`);
    }
    return found;
  }

  /** The current tool, rebuilt when its sources changed. Throws TooleryError when it is missing or broken. */
  async findTool(toolId: string): Promise<ToolEntry> {
    const found = await this.discover();
    const entry = found.tools.find((m) => m.id === toolId);
    if (entry) return entry;
    const problem = found.problems.find((p) => p.toolId === toolId);
    if (problem) throw new TooleryError({ code: "invalid_manifest", message: `${problem.file}: ${problem.message}` });
    throw new TooleryError({ code: "not_configured", message: `No tool "${toolId}"` });
  }

  /**
   * The AI a tool's steps see: the fake, or the gateway's client of
   * `provider` (the one chosen for the tool), chosen per call, and recorded.
   */
  aiFor(toolId: string, provider: ProviderConfig | null): AiClient {
    const override = this.options.ai?.(toolId);
    const fake = createFakeAi(toolId, { ...this.options.fake, timers: this.timers });
    const real = this.gateway.client(provider);
    return {
      complete: async (request, callOptions) => {
        const useFake = override === undefined && this.fakeReason() !== null;
        const client = override ?? (useFake ? fake : real);
        const record: AiRecord = {
          id: ++this.recordId,
          toolId,
          time: Date.now(),
          fake: useFake,
          request: structuredClone(request),
          status: "running",
        };
        this.records.push(record);
        if (this.records.length > 20) this.records.splice(0, this.records.length - 20);
        this.emit({ type: "ai", record: structuredClone(record) });
        try {
          const result = await client.complete(request, callOptions);
          Object.assign(record, {
            status: "done",
            text: result.text,
            finishReason: result.finishReason,
            provider: result.provider,
            model: result.model,
            ...(result.reasoning !== undefined ? { reasoning: result.reasoning } : {}),
            ...(result.usage !== undefined ? { usage: result.usage } : {}),
          });
          return result;
        } catch (error) {
          record.status = "error";
          record.error = { ...TooleryError.from(error).info };
          throw error;
        } finally {
          this.emit({ type: "ai", record: structuredClone(record) });
        }
      },
    };
  }

  private attachHttp(record: HttpRecord): void {
    const target = [...this.records].reverse().find((r) => r.status === "running" && !r.fake && r.http === undefined);
    if (target) {
      target.http = record;
      this.emit({ type: "ai", record: structuredClone(target) });
    }
  }

  /**
   * Starts a tool on a view channel. Rebuilds and reloads the tool first, so
   * edits apply to every new run.
   */
  async start(toolId: string, input: PipelineInput, options: { view?: ViewChannel; params?: JsonObject } = {}): Promise<StartedRun> {
    const entry = await this.findTool(toolId);
    const runtime = createRuntime({
      host: this.bridge,
      ai: { client: (provider) => this.aiFor(toolId, provider) },
      coreSteps: CORE_STEPS,
      ...(this.options.snapshotIntervalMs !== undefined ? { snapshotIntervalMs: this.options.snapshotIntervalMs } : {}),
    });
    const run = runtime.start(entry.tool, input, {
      ...(options.view ? { view: options.view } : {}),
      ...(options.params ? { params: options.params } : {}),
    });
    this.log("info", `Started ${toolId} (${run.runId})${this.fakeReason() ? " with the fake AI" : ""}`);
    return { run, entry };
  }

  /** The built core views ("markdown", "diff-review") and their directories, from packages/view-kit/dist/views. */
  coreViews(): Map<string, string> {
    const views = new Map<string, string>();
    const dist = join(this.paths.repoRoot, "packages", "view-kit", "dist", "views");
    if (!existsSync(dist)) return views;
    for (const name of readdirSync(dist).sort()) {
      if (existsSync(join(dist, name, "index.html"))) views.set(name, join(dist, name));
    }
    return views;
  }

  /**
   * Where the page loads a tool's view from: `/views/core/<name>/index.html`
   * for a core view, `/folders/<handle>/<path>` (the built tool folder) for
   * a tool's own view.
   */
  viewLocation(entry: ToolEntry): { url: string | null; problem?: string } {
    const view = entry.tool.view;
    if (view.use.startsWith("core/")) {
      const name = view.use.slice("core/".length);
      if (!this.coreViews().has(name)) {
        return { url: null, problem: `The core view "${view.use}" is not built. Run "npm run build:views" in the repository root.` };
      }
      return { url: `/views/core/${encodeURIComponent(name)}/index.html` };
    }
    const path = view.use.replace(/^\.\//, "");
    return { url: `/folders/${encodeURIComponent(entry.tool.folder)}/${path.split("/").map(encodeURIComponent).join("/")}` };
  }

  private createBridge(): HostBridge {
    return {
      timers: this.timers,
      transport: this.transport,
      images: this.images,
      settings: () => this.settings.host(),
      readText: (folder, relativePath) => this.folders.readText(folder, relativePath),
      loadStep: (folder, relativePath) => this.stepLoader.load(folder, relativePath),
      performAction: async (action, payload, context) => {
        if (!this.page) throw new TooleryError({ code: "not_configured", message: "No page is connected to perform actions" });
        this.log("info", `Action ${action} from ${context.toolId}`);
        return this.page.perform(action, payload, context);
      },
      log: (level, message, data) => this.log(level, message, data),
      viewResized: (height, context) => this.emit({ type: "resize", height, ...context }),
      viewCommandsChanged: (toolbar, context) => {
        const commands = toolbar.commands.map((c) => (c.enabled === false ? `${c.id} (disabled)` : c.id)).join(", ") || "(none)";
        this.log("info", `View of ${context.toolId} declared commands: ${commands}${toolbar.params.length ? `; params: ${toolbar.params.join(", ")}` : ""}`);
        this.emit({ type: "toolbar", toolbar, ...context });
      },
      followUpChanged: (followUp, context) => {
        const pending = followUp.pending
          ? `; "${followUp.pending.instruction}" ${followUp.pending.kind ?? "(kind not known yet)"} ${followUp.pending.status === "running" ? "running" : `failed (${followUp.pending.error?.code ?? "unknown"})`}`
          : "";
        this.log("info", `Follow-up of ${context.toolId}: ${followUp.available ? "available" : "not available"}, ${followUp.turns.length} turn(s), ${followUp.undoable} undoable${pending}`);
        this.emit({ type: "follow-up", followUp, ...context });
      },
      reportError: (error, context) => {
        this.log("error", `Run ${context.runId} of ${context.toolId} failed without a view: ${error.message}`);
        this.emit({ type: "error", error, ...context });
      },
    };
  }
}
