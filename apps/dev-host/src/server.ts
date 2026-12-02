/**
 * The HTTP side of the development host (node:http only).
 *
 *   GET  /                         the page
 *   GET  /page.js, /page.css       its script (bundled on request) and style
 *   GET  /api/state                settings (no keys), credential status, logs, AI records
 *   GET  /api/tools                tools and load problems (builds what changed)
 *   GET  /api/events               server-sent events
 *   POST /api/run                  start a tool in a new panel
 *   POST /api/panels/<id>/message  a message from the panel's view
 *   POST /api/panels/<id>/command  { id } — the simulated native toolbar invoked a command
 *   POST /api/panels/<id>/rerun    { params?, text? } — a native parameter control changed
 *   POST /api/panels/<id>/follow-up  { instruction } — the page's follow-up input
 *   POST /api/panels/<id>/undo     go back one version of the result
 *   POST /api/panels/<id>/cancel   stop the current run or follow-up answer
 *   POST /api/panels/<id>/close
 *   POST /api/actions/<id>         the page's answer to an action request
 *   POST /api/images               raw image bytes (?width=&height=)
 *   POST /api/settings             change settings (top-level keys)
 *   POST /api/credentials          { providerId, key } — store or remove a key
 *   GET  /views/core/<name>/…      core views from packages/view-kit/dist/views
 *   GET  /folders/<handle>/…       files of a built tool folder (a tool's own view)
 *
 * The server listens on the loopback interface only, refuses other Host
 * headers (DNS rebinding) and cross-origin writes.
 */

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import type { Run } from "@toolery/runtime";
import {
  TooleryError,
  type ActionName,
  type ErrorInfo,
  type FollowUpState,
  type ImageRef,
  type Json,
  type JsonObject,
  type OcrResult,
  type PipelineInput,
  type PipelineState,
  type RuntimeToViewMessage,
  type ViewSnapshot,
  type ViewToolbar,
  type ViewToRuntimeMessage,
} from "@toolery/protocol";
import { BufferedChannel } from "./channel.ts";
import type { DevHost, PageActions } from "./host.ts";
import { MAX_IMAGE_BYTES } from "./images.ts";

/** `src/page`, whether this file runs from `src/` or bundled in `dist/`. */
const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE_DIR = existsSync(join(HERE, "page", "main.ts")) ? join(HERE, "page") : join(HERE, "..", "src", "page");

const TYPES: { [ext: string]: string } = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

/**
 * The Content-Security-Policy header of every view page (core views and
 * tools' own views): the one the macOS app sends (`ViewFiles.contentSecurityPolicy`
 * in apps/macos/Sources/AppShell/ViewFiles.swift).
 */
export const VIEW_CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self' data: blob:",
  "connect-src 'none'", "media-src 'none'", "object-src 'none'", "frame-src 'none'", "child-src 'none'",
  "worker-src 'none'", "form-action 'none'", "base-uri 'none'",
].join("; ");

const PAGE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; frame-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";

/** Server-sent events to the page. */
export type PageEvent =
  | { type: "view"; panelId: string; message: RuntimeToViewMessage }
  | { type: "pipeline"; panelId: string; state: PipelineState; props: JsonObject | null; followUp: FollowUpState | null }
  | { type: "panel-closed"; panelId: string }
  /** The panel's view declared its commands and parameter controls. */
  | { type: "toolbar"; panelId: string; toolbar: ViewToolbar }
  /** The panel's follow-up state changed in a way the input field cares about (`HostBridge.followUpChanged`). */
  | { type: "follow-up"; panelId: string; followUp: FollowUpState }
  | { type: "action"; id: string; panelId: string | null; action: ActionName; payload: JsonObject }
  | { type: "settings" }
  | { type: "log"; entry: unknown }
  | { type: "ai"; record: unknown }
  | { type: "host-error"; error: ErrorInfo; toolId: string };

interface Panel {
  id: string;
  toolId: string;
  channel: BufferedChannel;
  run: Run;
  lastSnapshot: ViewSnapshot | null;
  closed: boolean;
  /** Run id whose end was last reported. */
  reported: string | null;
}

interface Waiter {
  resolve(value: Json): void;
  reject(error: TooleryError): void;
  timer: ReturnType<typeof setTimeout>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly info: ErrorInfo,
  ) {
    super(info.message);
  }
}

function statusFor(info: ErrorInfo): number {
  switch (info.code) {
    case "permission_denied":
      return 403;
    case "not_configured":
    case "bad_request":
    case "invalid_manifest":
    case "unsupported_input":
      return 400;
    default:
      return 500;
  }
}

function isObject(value: unknown): value is { [key: string]: unknown } {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function bad(message: string): HttpError {
  return new HttpError(400, { code: "bad_request", message });
}

/** Checks a pasted OcrResult enough that the steps can rely on its shape. */
export function parseOcr(value: unknown): OcrResult {
  if (!isObject(value) || typeof value.text !== "string" || !Array.isArray(value.lines)) {
    throw bad("The OCR result must be { text: string, lines: OcrLine[] }");
  }
  value.lines.forEach((line, i) => {
    const box = isObject(line) ? line.box : null;
    if (
      !isObject(line) ||
      typeof line.text !== "string" ||
      typeof line.confidence !== "number" ||
      !isObject(box) ||
      !["x", "y", "width", "height"].every((k) => typeof box[k] === "number")
    ) {
      throw bad(`OCR line ${i} must be { text, box: { x, y, width, height }, confidence }`);
    }
  });
  return value as unknown as OcrResult;
}

export interface DevServerOptions {
  /** Answer time for copy / replace / insert before the action fails. */
  actionTimeoutMs?: number;
  /** Answer time for open-url, which waits for the user. */
  confirmTimeoutMs?: number;
}

export class DevServer {
  private readonly server: Server;
  private readonly clients = new Set<ServerResponse>();
  private readonly panels = new Map<string, Panel>();
  private readonly waiters = new Map<string, Waiter>();
  private activePanel: string | null = null;
  private port = 0;
  private keepAlive: ReturnType<typeof setInterval> | undefined;
  private readonly unsubscribe: (() => void)[] = [];

  constructor(
    readonly host: DevHost,
    private readonly options: DevServerOptions = {},
  ) {
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((error: unknown) => this.fail(res, error));
    });
    const page: PageActions = { perform: (action, payload, context) => this.perform(action, payload, context) };
    host.page = page;
    this.unsubscribe.push(
      host.on((event) => {
        if (event.type === "log") this.broadcast({ type: "log", entry: event.entry });
        else if (event.type === "ai") this.broadcast({ type: "ai", record: event.record });
        else if (event.type === "error") this.broadcast({ type: "host-error", error: event.error, toolId: event.toolId });
        else if (event.type === "toolbar") {
          // Exact match only: the fallback to the active panel that actions use would
          // draw one panel's commands on another.
          const panel = [...this.panels.values()].find((p) => p.run.current.runId === event.runId || p.run.runId === event.runId);
          if (panel && !panel.closed) this.broadcast({ type: "toolbar", panelId: panel.id, toolbar: event.toolbar });
        } else if (event.type === "follow-up") {
          // The first call comes while the panel is being opened; the page starts from the tool's declaration.
          const panel = [...this.panels.values()].find((p) => p.run.current.runId === event.runId);
          if (panel && !panel.closed) {
            this.broadcast({ type: "follow-up", panelId: panel.id, followUp: event.followUp });
            // A revision opens a new run: report its end too.
            void this.follow(panel);
          }
        }
      }),
      host.settings.onChange((settings) => {
        for (const panel of this.panels.values()) panel.channel.nativeToolbar = settings.nativeToolbar;
        this.broadcast({ type: "settings" });
        this.resendSnapshot();
      }),
    );
  }

  /** Listens on 127.0.0.1. Port 0 picks a free port. Resolves with the page URL. */
  async listen(port = 0): Promise<string> {
    await new Promise<void>((resolveListen, reject) => {
      this.server.once("error", reject);
      this.server.listen(port, "127.0.0.1", () => {
        this.server.off("error", reject);
        resolveListen();
      });
    });
    this.port = (this.server.address() as AddressInfo).port;
    this.keepAlive = setInterval(() => {
      for (const client of this.clients) client.write(": keep-alive\n\n");
    }, 15_000);
    return `http://127.0.0.1:${this.port}/`;
  }

  async close(): Promise<void> {
    clearInterval(this.keepAlive);
    for (const fn of this.unsubscribe) fn();
    for (const panel of this.panels.values()) panel.run.current.cancel();
    for (const [id, waiter] of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new TooleryError({ code: "cancelled", message: "Server stopped" }));
      this.waiters.delete(id);
    }
    for (const client of this.clients) client.end();
    this.clients.clear();
    this.host.page = null;
    await new Promise<void>((resolveClose) => {
      this.server.close(() => resolveClose());
      this.server.closeAllConnections();
    });
  }

  // ───────────── events ─────────────

  private broadcast(event: PageEvent): void {
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of this.clients) client.write(data);
  }

  // ───────────── panels ─────────────

  private async openPanel(toolId: string, input: PipelineInput): Promise<{ panel: Panel; viewUrl: string | null; viewProblem?: string }> {
    if (this.activePanel) this.closePanel(this.activePanel);
    const id = `p-${randomUUID().slice(0, 8)}`;
    const channel = new BufferedChannel((message) => this.fromRuntime(id, message));
    channel.nativeToolbar = this.host.settings.get().nativeToolbar;
    const { run, entry } = await this.host.start(toolId, input, { view: channel });
    const location = this.host.viewLocation(entry);
    const panel: Panel = { id, toolId, channel, run, lastSnapshot: null, closed: false, reported: null };
    this.panels.set(id, panel);
    this.activePanel = id;
    void this.follow(panel);
    if (location.problem) this.host.log("error", location.problem);
    return { panel, viewUrl: location.url, ...(location.problem ? { viewProblem: location.problem } : {}) };
  }

  /** Reports the end of the panel's current run, following reruns. Called again after each rerun request. */
  private async follow(panel: Panel): Promise<void> {
    let run = panel.run.current;
    for (;;) {
      const state = await run.done;
      if (run.current === run) {
        if (!panel.closed && panel.reported !== run.runId) {
          panel.reported = run.runId;
          this.broadcast({ type: "pipeline", panelId: panel.id, state, props: panel.lastSnapshot?.props ?? null, followUp: panel.run.followUpState });
        }
        return;
      }
      run = run.current;
    }
  }

  private closePanel(id: string): void {
    const panel = this.panels.get(id);
    if (!panel) return;
    panel.closed = true;
    panel.run.current.cancel();
    this.panels.delete(id);
    if (this.activePanel === id) this.activePanel = null;
    this.broadcast({ type: "panel-closed", panelId: id });
  }

  private fromRuntime(panelId: string, message: RuntimeToViewMessage): void {
    const panel = this.panels.get(panelId);
    if (!panel || panel.closed) return;
    let outgoing = message;
    if (message.type === "snapshot") {
      panel.lastSnapshot = message.snapshot;
      outgoing = { type: "snapshot", snapshot: this.withCurrentLook(panel, message.snapshot) };
      this.broadcast({ type: "pipeline", panelId, state: message.snapshot.state, props: message.snapshot.props, followUp: message.snapshot.followUp ?? null });
    }
    this.broadcast({ type: "view", panelId, message: outgoing });
  }

  /**
   * The theme, language and native toolbar switches of the page apply to an
   * open panel at once: the last snapshot is sent again with the current values.
   */
  private withCurrentLook(panel: Panel, snapshot: ViewSnapshot): ViewSnapshot {
    const settings = this.host.settings.get();
    return { ...snapshot, theme: settings.theme, locale: settings.locale, nativeToolbar: panel.channel.nativeToolbar };
  }

  private resendSnapshot(): void {
    const panel = this.activePanel ? this.panels.get(this.activePanel) : undefined;
    if (panel?.lastSnapshot) {
      this.broadcast({ type: "view", panelId: panel.id, message: { type: "snapshot", snapshot: this.withCurrentLook(panel, panel.lastSnapshot) } });
    }
  }

  private panelForRun(runId: string): Panel | undefined {
    for (const panel of this.panels.values()) if (panel.run.current.runId === runId || panel.run.runId === runId) return panel;
    return this.activePanel ? this.panels.get(this.activePanel) : undefined;
  }

  // ───────────── actions ─────────────

  private perform(action: ActionName, payload: JsonObject, context: { runId: string; toolId: string }): Promise<Json> {
    const panel = this.panelForRun(context.runId);
    if (action === "close") {
      if (panel) this.closePanel(panel.id);
      return Promise.resolve(null);
    }
    if (this.clients.size === 0) {
      return Promise.reject(new TooleryError({ code: "not_configured", message: "No page is connected to perform the action" }));
    }
    const id = randomUUID();
    const timeoutMs = action === "open-url" ? (this.options.confirmTimeoutMs ?? 300_000) : (this.options.actionTimeoutMs ?? 30_000);
    return new Promise<Json>((resolveAction, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        reject(new TooleryError({ code: "timeout", message: `The page did not answer the "${action}" action` }));
      }, timeoutMs);
      this.waiters.set(id, { resolve: resolveAction, reject, timer });
      this.broadcast({ type: "action", id, panelId: panel?.id ?? null, action, payload });
    });
  }

  private answerAction(id: string, body: unknown): void {
    const waiter = this.waiters.get(id);
    if (!waiter) throw new HttpError(404, { code: "bad_request", message: "No such action is waiting" });
    this.waiters.delete(id);
    clearTimeout(waiter.timer);
    if (isObject(body) && body.ok === true) waiter.resolve((body.value ?? null) as Json);
    else {
      const error = isObject(body) && isObject(body.error) ? body.error : {};
      waiter.reject(
        new TooleryError({
          code: typeof error.code === "string" ? (error.code as ErrorInfo["code"]) : "unknown",
          message: typeof error.message === "string" ? error.message : "The page could not perform the action",
        }),
      );
    }
  }

  // ───────────── state for the page ─────────────

  private state(): JsonObject {
    const settings = this.host.settings.get();
    return {
      settings: settings as unknown as Json,
      credentials: this.host.credentials.status(settings.ai.providers.map((p) => p.id)),
      fakeReason: this.host.fakeReason(),
      logs: this.host.logs.entries() as unknown as Json,
      ai: this.host.aiRecords() as unknown as Json,
      views: [...this.host.coreViews().keys()],
      panel: this.activePanel,
    };
  }

  private async tools(): Promise<JsonObject> {
    const found = await this.host.discover();
    return {
      tools: found.tools.map((entry) => {
        const location = this.host.viewLocation(entry);
        const m = entry.tool;
        return {
          id: m.id,
          name: m.name,
          description: m.description ?? null,
          version: m.version,
          source: entry.source,
          input: m.input,
          params: m.params,
          actions: m.actions,
          view: m.view.use,
          followUp: m.followUp ?? null,
          viewUrl: location.url,
          viewProblem: location.problem ?? null,
        } as unknown as Json;
      }),
      problems: found.problems as unknown as Json,
    };
  }

  private buildInput(body: unknown): { toolId: string; input: PipelineInput } {
    if (!isObject(body) || typeof body.toolId !== "string") throw bad("Expected { toolId, input }");
    const raw = body.input;
    if (!isObject(raw)) throw bad("Expected an input object");
    const image = (): ImageRef => {
      if (typeof raw.imageId !== "string") throw bad("Expected an imageId");
      const ref = this.host.images.ref(raw.imageId);
      if (!ref) throw bad("The image is no longer available; add it again");
      return ref;
    };
    if (raw.kind === "image") return { toolId: body.toolId, input: { kind: "image", image: image(), source: "screenshot" } };
    if (raw.kind === "text") {
      if (raw.ocr !== undefined && raw.ocr !== null) {
        const ocr = parseOcr(raw.ocr);
        const input: PipelineInput = { kind: "text", text: ocr.text, source: "screenshot", ocr };
        if (typeof raw.imageId === "string") input.image = image();
        return { toolId: body.toolId, input };
      }
      if (typeof raw.text !== "string") throw bad("Expected input.text");
      return { toolId: body.toolId, input: { kind: "text", text: raw.text, source: "selection", app: { name: "Development host" } } };
    }
    throw bad('input.kind must be "text" or "image"');
  }

  // ───────────── HTTP ─────────────

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const hostHeader = req.headers.host ?? "";
    const allowed = [`127.0.0.1:${this.port}`, `localhost:${this.port}`];
    if (!allowed.includes(hostHeader)) throw new HttpError(403, { code: "permission_denied", message: "Unexpected Host header" });
    const method = req.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      const origin = req.headers.origin;
      if (origin !== undefined && origin !== `http://${hostHeader}`) {
        throw new HttpError(403, { code: "permission_denied", message: "Cross-origin requests are not allowed" });
      }
    }
    const url = new URL(req.url ?? "/", `http://${hostHeader}`);
    const path = url.pathname;

    if (method === "GET" || method === "HEAD") {
      if (path === "/" || path === "/index.html") return this.sendFile(res, join(PAGE_DIR, "index.html"), { csp: PAGE_CSP });
      if (path === "/page.css") return this.sendFile(res, join(PAGE_DIR, "style.css"));
      if (path === "/page.js") return this.send(res, 200, await buildPage(), TYPES[".js"]!);
      if (path === "/api/state") return this.json(res, 200, this.state());
      if (path === "/api/tools") return this.json(res, 200, await this.tools());
      if (path === "/api/events") return this.events(req, res);
      if (path.startsWith("/views/core/")) return this.serveView(res, path.slice("/views/core/".length));
      if (path.startsWith("/folders/")) return this.serveFolder(res, path.slice("/folders/".length));
      throw new HttpError(404, { code: "bad_request", message: `Not found: ${path}` });
    }
    if (method !== "POST") throw new HttpError(405, { code: "bad_request", message: `Method ${method} not allowed` });

    if (path === "/api/images") {
      const bytes = await readBody(req, MAX_IMAGE_BYTES);
      const width = Number(url.searchParams.get("width") ?? 0);
      const height = Number(url.searchParams.get("height") ?? 0);
      const ref = this.host.images.put(bytes, req.headers["content-type"] ?? "", { width, height });
      return this.json(res, 200, ref as unknown as JsonObject);
    }
    const body = await readJson(req);
    if (path === "/api/run") {
      const { toolId, input } = this.buildInput(body);
      const { panel, viewUrl, viewProblem } = await this.openPanel(toolId, input);
      return this.json(res, 200, { panelId: panel.id, runId: panel.run.runId, toolId, viewUrl, viewProblem: viewProblem ?? null });
    }
    const panelMatch = /^\/api\/panels\/([^/]+)\/(message|close|command|rerun|follow-up|undo|cancel)$/.exec(path);
    if (panelMatch) {
      const panel = this.panels.get(panelMatch[1]!);
      if (panelMatch[2] === "close") {
        this.closePanel(panelMatch[1]!);
        return this.json(res, 200, { ok: true });
      }
      if (!panel) throw new HttpError(404, { code: "bad_request", message: "The panel is closed" });
      if (panelMatch[2] === "command") {
        if (!isObject(body) || typeof body.id !== "string") throw bad("Expected { id }");
        this.host.log("info", `Toolbar command "${body.id}" for ${panel.toolId}`);
        // Unknown or disabled ids are ignored by the runtime, with a warning in the log.
        panel.run.command(body.id);
        return this.json(res, 200, { ok: true });
      }
      if (panelMatch[2] === "rerun") {
        if (!isObject(body)) throw bad("Expected { params?, text? }");
        const next = panel.run.rerun(body as { text?: string; params?: JsonObject });
        this.host.log("info", `Rerun of ${panel.toolId} from the toolbar (${next.runId})`);
        void this.follow(panel);
        return this.json(res, 200, { ok: true, runId: next.runId });
      }
      if (panelMatch[2] === "follow-up") {
        if (!isObject(body) || typeof body.instruction !== "string") throw bad("Expected { instruction }");
        // Refused follow-ups throw TooleryError "bad_request", answered with 400.
        panel.run.followUp(body.instruction);
        this.host.log("info", `Follow-up for ${panel.toolId}: "${body.instruction.trim()}"`);
        void this.follow(panel);
        return this.json(res, 200, { ok: true, runId: panel.run.current.runId });
      }
      if (panelMatch[2] === "undo") {
        // Refused undos throw TooleryError "bad_request", answered with 400.
        panel.run.undoFollowUp();
        this.host.log("info", `Undo in ${panel.toolId} (${panel.run.current.runId})`);
        return this.json(res, 200, { ok: true, runId: panel.run.current.runId });
      }
      if (panelMatch[2] === "cancel") {
        panel.run.current.cancel();
        return this.json(res, 200, { ok: true });
      }
      if (!isObject(body) || !isObject(body.message)) throw bad("Expected { message }");
      panel.channel.deliver(body.message as unknown as ViewToRuntimeMessage);
      if (body.message.type === "rerun") void this.follow(panel);
      return this.json(res, 200, { ok: true });
    }
    const actionMatch = /^\/api\/actions\/([^/]+)$/.exec(path);
    if (actionMatch) {
      this.answerAction(actionMatch[1]!, body);
      return this.json(res, 200, { ok: true });
    }
    if (path === "/api/settings") {
      if (!isObject(body)) throw bad("Expected a settings object");
      this.host.settings.update(body);
      return this.json(res, 200, this.state());
    }
    if (path === "/api/credentials") {
      if (!isObject(body) || typeof body.providerId !== "string") throw bad("Expected { providerId, key }");
      if (body.key !== null && typeof body.key !== "string") throw bad("key must be a string or null");
      this.host.credentials.set(body.providerId, body.key as string | null);
      this.host.log("info", `Credential for "${body.providerId}" ${body.key ? "saved" : "removed"}`);
      this.broadcast({ type: "settings" });
      return this.json(res, 200, { credentials: this.state().credentials ?? null, fakeReason: this.host.fakeReason() });
    }
    throw new HttpError(404, { code: "bad_request", message: `Not found: ${path}` });
  }

  private events(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
    res.write("retry: 2000\n\n");
    res.write(`data: ${JSON.stringify({ type: "hello" })}\n\n`);
    this.clients.add(res);
    req.on("close", () => this.clients.delete(res));
  }

  private async serveView(res: ServerResponse, rest: string): Promise<void> {
    const [name, ...parts] = rest.split("/").map(decodeURIComponent);
    const dir = name ? this.host.coreViews().get(name) : undefined;
    if (!dir) throw new HttpError(404, { code: "bad_request", message: `No built core view "${name}". Run "npm run build:views".` });
    return this.sendFile(res, await confined(dir, parts.join("/") || "index.html"), { cors: true, view: true });
  }

  private async serveFolder(res: ServerResponse, rest: string): Promise<void> {
    const [handle, ...parts] = rest.split("/").map(decodeURIComponent);
    // Handles are registered by discovery; after a restart the page may ask before any scan.
    if (handle && !this.host.folders.has(handle)) await this.host.discover();
    if (!handle || !this.host.folders.has(handle)) throw new HttpError(404, { code: "bad_request", message: "Unknown folder" });
    let file: string;
    try {
      file = await this.host.folders.resolveFile(handle, parts.join("/") || "index.html");
    } catch (error) {
      if (error instanceof TooleryError && error.info.code === "step_failed") throw new HttpError(404, { code: "bad_request", message: "File not found" });
      throw error;
    }
    return this.sendFile(res, file, { cors: true, view: true });
  }

  /** `view`: a file of a view folder; its pages get `VIEW_CSP`. */
  private async sendFile(res: ServerResponse, file: string, options: { csp?: string; cors?: boolean; view?: boolean } = {}): Promise<void> {
    let content: Buffer;
    try {
      content = await readFile(file);
    } catch {
      throw new HttpError(404, { code: "bad_request", message: "File not found" });
    }
    const headers: { [name: string]: string } = {};
    const csp = options.view && extname(file).toLowerCase() === ".html" ? VIEW_CSP : options.csp;
    if (csp) headers["content-security-policy"] = csp;
    // Views run in a frame sandboxed to an opaque origin of their own, so their scripts and fonts need CORS.
    if (options.cors) headers["access-control-allow-origin"] = "*";
    this.send(res, 200, content, TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", headers);
  }

  private send(res: ServerResponse, status: number, body: string | Buffer, type: string, headers: { [name: string]: string } = {}): void {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers });
    res.end(body);
  }

  private json(res: ServerResponse, status: number, body: JsonObject): void {
    this.send(res, status, JSON.stringify(body), TYPES[".json"]!);
  }

  private fail(res: ServerResponse, error: unknown): void {
    let status = 500;
    let info: ErrorInfo;
    if (error instanceof HttpError) {
      status = error.status;
      info = error.info;
    } else if (error instanceof TooleryError) {
      info = error.info;
      status = statusFor(info);
    } else {
      info = { code: "unknown", message: error instanceof Error ? error.message : String(error) };
      this.host.log("error", `Server error: ${info.message}`);
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    // Keys never travel to the page, not even inside an error message.
    const safe = { ...info, message: redactAll(info.message, this.host.credentials.secrets()) };
    this.json(res, status, { error: safe as unknown as Json });
  }
}

function redactAll(text: string, secrets: string[]): string {
  let out = text;
  for (const secret of secrets) if (secret.length >= 4) out = out.split(secret).join("[redacted]");
  return out;
}

/** A file inside `dir`, also after symbolic links are resolved. */
async function confined(dir: string, relativePath: string): Promise<string> {
  const target = resolve(dir, relativePath);
  const within = (root: string, path: string): boolean => {
    const rel = relative(root, path);
    return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
  };
  if (!within(dir, target)) throw new HttpError(403, { code: "permission_denied", message: "Path leaves the folder" });
  try {
    const real = await realpath(target);
    if (!within(await realpath(dir), real) || !(await stat(real)).isFile()) throw new Error("not a file");
    return real;
  } catch {
    throw new HttpError(404, { code: "bad_request", message: "File not found" });
  }
}

async function readBody(req: IncomingMessage, limit: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > limit) throw new HttpError(413, { code: "bad_request", message: `Request body larger than ${limit} bytes` });
    chunks.push(buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const bytes = await readBody(req, 2 * 1024 * 1024);
  if (bytes.length === 0) return {};
  try {
    return JSON.parse(Buffer.from(bytes).toString("utf8")) as unknown;
  } catch {
    throw bad("The request body is not valid JSON");
  }
}

let pageBundle: { at: number; text: string } | null = null;

/** Bundles the page script. Rebuilt at most once a second, so edits to the page show on reload. */
export async function buildPage(): Promise<string> {
  if (pageBundle && Date.now() - pageBundle.at < 1000) return pageBundle.text;
  const result = await esbuild.build({
    entryPoints: [join(PAGE_DIR, "main.ts")],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2020",
    sourcemap: "inline",
    logLevel: "silent",
  });
  const text = result.outputFiles[0]!.text;
  pageBundle = { at: Date.now(), text };
  return text;
}
