/**
 * `createCore`: the portable core (runtime, gateway, core steps) bound to a
 * native host through the flat interface in native.ts.
 *
 * Each session (one panel, or one headless run) gets its own runtime and its
 * own `HostBridge`, so every callback the runtime makes already knows which
 * session it belongs to; the native side only ever deals with session ids.
 */

import { createGateway, providerOrigin } from "@toolery/gateway";
import { createRuntime, localize, type ResolvedTool, type Run } from "@toolery/runtime";
import {
  PALETTES,
  TEXT_SIZES,
  TooleryError,
  type FollowUpState,
  type HostBridge,
  type JsonObject,
  type Palette,
  type PipelineInput,
  type RuntimeToViewMessage,
  type StepDefinition,
  type TextSize,
  type ViewChannel,
  type ViewSnapshot,
  type ViewToRuntimeMessage,
} from "@toolery/protocol";
import { errorJson, isRecord, messageOf, okJson, parseJson, toJson } from "./json.ts";
import { NativeLink, checkNativeHost } from "./link.ts";
import { loadTools, type ToolRegistry } from "./tools.ts";
import { NATIVE_API_VERSION, type AppearanceChange, type CoreApi, type NativeHost, type StartRequest } from "./native.ts";
import { StepLoader } from "./steps.ts";

export interface CoreOptions {
  /** The core steps, keyed "core/<name>". */
  coreSteps: { readonly [name: string]: StepDefinition };
  /** Minimum time between two throttled snapshots; the runtime's default when absent. */
  snapshotIntervalMs?: number;
}

/** Messages held for one session before it starts or before the runtime listens. */
const MAX_HELD_MESSAGES = 256;
/** Sessions that may have messages held before they start. */
const MAX_EARLY_SESSIONS = 32;
/** Closed session ids remembered so their late view messages are dropped quietly. */
const MAX_CLOSED_REMEMBERED = 256;

/** `providerOrigin` as JSON text of a result. */
export function providerOriginJson(baseUrl: string): string {
  try {
    if (typeof baseUrl !== "string") throw new TooleryError({ code: "bad_request", message: "baseUrl must be a string" });
    return okJson({ origin: providerOrigin(baseUrl) });
  } catch (error) {
    return errorJson(error);
  }
}

/** Whether `url` may carry the credential of a provider configured with `baseUrl`. */
export function sameOrigin(baseUrl: string, url: string): boolean {
  try {
    return typeof baseUrl === "string" && typeof url === "string" && providerOrigin(baseUrl) === providerOrigin(url);
  } catch {
    return false;
  }
}

/**
 * The view channel of one session. Messages from the view that arrive before
 * the runtime registered its receiver are held (in this JS object, not in the
 * native host) and delivered in order when it does.
 */
class SessionChannel implements ViewChannel {
  nativeToolbar: boolean;
  private receiver: ((message: ViewToRuntimeMessage) => void) | null = null;
  private readonly held: unknown[] = [];

  constructor(
    nativeToolbar: boolean,
    private readonly sink: (message: RuntimeToViewMessage) => void,
    private readonly warn: (message: string) => void,
  ) {
    this.nativeToolbar = nativeToolbar;
  }

  post(message: RuntimeToViewMessage): void {
    this.sink(message);
  }

  onMessage(receiver: (message: ViewToRuntimeMessage) => void): void {
    this.receiver = receiver;
    while (this.held.length > 0 && this.receiver === receiver) receiver(this.held.shift() as ViewToRuntimeMessage);
  }

  /** Not validated here; the runtime checks every message. */
  deliver(message: unknown): void {
    if (this.receiver) {
      this.receiver(message as ViewToRuntimeMessage);
      return;
    }
    if (this.held.length >= MAX_HELD_MESSAGES) {
      this.held.shift();
      this.warn("Too many view messages held before the run started; dropped the oldest");
    }
    this.held.push(message);
  }

  detach(): void {
    this.receiver = null;
    this.held.length = 0;
  }
}

interface Session {
  id: string;
  tool: ResolvedTool;
  channel: SessionChannel | null;
  /** The first run; `root.current` is the latest run of the chain. */
  root: Run;
  /** Run ids whose end is already being watched. */
  watched: Set<string>;
  appearance: AppearanceChange;
  lastSnapshot: ViewSnapshot | null;
  closed: boolean;
}

function checkStartRequest(value: unknown): StartRequest {
  if (!isRecord(value)) throw new TooleryError({ code: "bad_request", message: "start needs a JSON object" });
  const problems: string[] = [];
  if (typeof value.sessionId !== "string" || value.sessionId === "") problems.push("sessionId must be a non-empty string");
  if (typeof value.toolId !== "string" || value.toolId === "") problems.push("toolId must be a non-empty string");
  if (value.input === undefined) problems.push("input is missing");
  if (value.params !== undefined && value.params !== null && !isRecord(value.params)) problems.push("params must be an object");
  if (value.view !== undefined && value.view !== null && !isRecord(value.view)) problems.push("view must be an object or null");
  if (problems.length > 0) throw new TooleryError({ code: "bad_request", message: `Malformed start request: ${problems.join("; ")}` });
  return value as unknown as StartRequest;
}

/**
 * Creates a core bound to `native`. Throws a plain Error when `native` lacks a
 * required member; nothing else here throws to the caller.
 */
export function createCore(native: NativeHost, options: CoreOptions): CoreApi {
  checkNativeHost(native);
  const link = new NativeLink(native);
  let registry: ToolRegistry = new Map();
  const sessions = new Map<string, Session>();
  const early = new Map<string, unknown[]>();
  const closed: string[] = [];
  let appearance: AppearanceChange = {};
  let runCounter = 0;
  let disposed = false;

  const evaluate = native.evaluateScript ? (source: string, url: string): unknown => native.evaluateScript!(source, url) : undefined;
  const stepLoader = new StepLoader({
    readText: (folder, path) => link.readText(folder, path),
    ...(evaluate ? { evaluate } : {}),
  });

  const gateway = createGateway({
    transport: link.transport,
    images: link.images,
    timers: link.timers,
    log: (level, message, data) => link.log(level, `[gateway] ${message}`, data),
  });

  const warn = (message: string, data?: unknown): void => link.log("warn", message, data);

  /** Runs `body`; logs and swallows anything it throws. */
  const guard = <T>(what: string, fallback: T, body: () => T): T => {
    try {
      return body();
    } catch (error) {
      link.log("error", `${what} failed: ${messageOf(error)}`);
      return fallback;
    }
  };

  const rememberClosed = (id: string): void => {
    if (!closed.includes(id)) closed.push(id);
    if (closed.length > MAX_CLOSED_REMEMBERED) closed.shift();
  };

  /** The follow-up state with its placeholder in the language `setAppearance` chose, if it chose one. */
  const localizedFollowUp = (session: Session, followUp: FollowUpState): FollowUpState => {
    const placeholder = session.tool.followUp?.placeholder;
    if (session.appearance.locale === undefined || placeholder === undefined) return followUp;
    return { ...followUp, placeholder: localize(placeholder, session.appearance.locale) };
  };

  /** Applies the appearance override of the session and remembers the snapshot. */
  const outgoing = (session: Session, message: RuntimeToViewMessage): RuntimeToViewMessage => {
    if (message.type !== "snapshot") return message;
    const snapshot: ViewSnapshot = { ...message.snapshot };
    if (session.appearance.theme !== undefined) snapshot.theme = session.appearance.theme;
    if (session.appearance.locale !== undefined) snapshot.locale = session.appearance.locale;
    if (session.appearance.textSize !== undefined) snapshot.textSize = session.appearance.textSize;
    if (session.appearance.markRevisions !== undefined) snapshot.markRevisions = session.appearance.markRevisions;
    if (session.appearance.palette !== undefined) snapshot.palette = session.appearance.palette;
    if (snapshot.followUp) snapshot.followUp = localizedFollowUp(session, snapshot.followUp);
    session.lastSnapshot = snapshot;
    return { type: "snapshot", snapshot };
  };

  const postToView = (session: Session, message: RuntimeToViewMessage): void => {
    if (session.closed) return;
    native.postToView(session.id, toJson(outgoing(session, message)));
  };

  /** Sends the last snapshot again, with current appearance and toolbar values. */
  const repostSnapshot = (session: Session): void => {
    if (!session.lastSnapshot || !session.channel) return;
    const snapshot: ViewSnapshot = { ...session.lastSnapshot, nativeToolbar: session.channel.nativeToolbar };
    guard("Re-sending a snapshot", undefined, () => postToView(session, { type: "snapshot", snapshot }));
  };

  /** Starts watching the end of the session's current run, once per run. */
  const watch = (session: Session): void => {
    const run = session.root.current;
    if (session.watched.has(run.runId)) return;
    session.watched.add(run.runId);
    void run.done.then((state) => {
      if (session.closed || !native.runEnded) return;
      guard("runEnded", undefined, () => native.runEnded!(session.id, toJson(state)));
    });
  };

  const bridgeFor = (getSession: () => Session): HostBridge => ({
    timers: link.timers,
    transport: link.transport,
    images: link.images,
    settings: () => link.settings(),
    readText: (folder, path) => link.readText(folder, path),
    loadStep: (folder, path) => stepLoader.load(folder, path),
    performAction: async (action, payload, context) => {
      const session = getSession();
      if (action === "close") {
        // The contract says "close" also cancels a run still going; do it here so no host can forget.
        session.root.current.cancel();
      }
      return link.performAction(action, payload, { sessionId: session.id, runId: context.runId, toolId: context.toolId });
    },
    log: (level, message, data) => link.log(level, message, data),
    viewResized: (height) => {
      const session = getSession();
      if (!session.closed) native.viewResized?.(session.id, height);
    },
    viewCommandsChanged: (toolbar) => {
      const session = getSession();
      if (!session.closed) native.viewCommandsChanged?.(session.id, toJson(toolbar));
    },
    followUpChanged: (followUp) => {
      const session = getSession();
      if (session.closed) return;
      // A revision opens a new run of the session; watch its end. (During `start` there is no run yet.)
      if (session.root) watch(session);
      native.followUpChanged?.(session.id, toJson(localizedFollowUp(session, followUp)));
    },
    reportError: (error) => {
      const session = getSession();
      if (!session.closed) native.reportError?.(session.id, toJson(error));
    },
  });

  const sessionFor = (sessionId: string, what: string): Session | undefined => {
    const session = typeof sessionId === "string" ? sessions.get(sessionId) : undefined;
    if (!session) warn(`${what}: no open session ${JSON.stringify(sessionId)}`);
    return session;
  };

  const start = (request: StartRequest): string => {
    if (disposed) throw new TooleryError({ code: "cancelled", message: "The core has been disposed" });
    if (sessions.has(request.sessionId)) {
      throw new TooleryError({
        code: "bad_request",
        message: `Session "${request.sessionId}" is still open; close it first, or use rerun to run it again`,
      });
    }
    const tool = registry.get(request.toolId);
    if (!tool) throw new TooleryError({ code: "not_configured", message: `No tool "${request.toolId}" is loaded` });

    let session!: Session;
    const wantsView = request.view !== undefined && request.view !== null;
    const channel = wantsView
      ? new SessionChannel(request.view?.nativeToolbar === true, (message) => postToView(session, message), (message) => warn(message))
      : null;
    // Messages the view sent before this start.
    const held = early.get(request.sessionId);
    early.delete(request.sessionId);
    const closedIndex = closed.indexOf(request.sessionId);
    if (closedIndex !== -1) closed.splice(closedIndex, 1);
    if (channel) for (const message of held ?? []) channel.deliver(message);
    else if (held && held.length > 0) warn(`Dropped ${held.length} view message(s) for headless session "${request.sessionId}"`);

    const runtime = createRuntime({
      host: bridgeFor(() => session),
      ai: gateway,
      coreSteps: options.coreSteps,
      createRunId: () => `run-${(++runCounter).toString(36)}`,
      ...(options.snapshotIntervalMs !== undefined ? { snapshotIntervalMs: options.snapshotIntervalMs } : {}),
    });
    // The session object must exist before the runtime calls back (it may post at once).
    session = {
      id: request.sessionId,
      tool,
      channel,
      root: undefined as unknown as Run,
      watched: new Set(),
      appearance: { ...appearance },
      lastSnapshot: null,
      closed: false,
    };
    sessions.set(session.id, session);
    try {
      session.root = runtime.start(tool, request.input as PipelineInput, {
        ...(channel ? { view: channel } : {}),
        ...(request.params ? { params: request.params } : {}),
      });
    } catch (error) {
      sessions.delete(session.id);
      throw error;
    }
    watch(session);
    link.log("info", `Started ${tool.id} in session "${session.id}" (${session.root.runId})`);
    return okJson({ runId: session.root.runId });
  };

  const close = (sessionId: string): void => {
    early.delete(sessionId);
    const session = sessions.get(sessionId);
    rememberClosed(sessionId);
    if (!session) return;
    sessions.delete(sessionId);
    session.root.current.cancel();
    session.closed = true;
    session.channel?.detach();
  };

  const viewMessage = (sessionId: string, messageJson: string): void => {
    let message: unknown;
    try {
      message = typeof messageJson === "string" ? parseJson(messageJson, "view message") : messageJson;
    } catch (error) {
      warn(`Ignoring a view message for "${sessionId}": ${messageOf(error)}`);
      return;
    }
    const session = sessions.get(sessionId);
    if (session) {
      if (!session.channel) {
        warn(`Ignoring a view message for headless session "${sessionId}"`);
        return;
      }
      session.channel.deliver(message);
      watch(session); // the message may have been a rerun
      return;
    }
    if (closed.includes(sessionId)) return;
    if (typeof sessionId !== "string" || sessionId === "") {
      warn("Ignoring a view message without a session id");
      return;
    }
    let list = early.get(sessionId);
    if (!list) {
      if (early.size >= MAX_EARLY_SESSIONS) {
        const oldest = early.keys().next().value as string;
        early.delete(oldest);
        warn(`Dropped view messages held for session "${oldest}", which never started`);
      }
      list = [];
      early.set(sessionId, list);
    }
    if (list.length >= MAX_HELD_MESSAGES) list.shift();
    list.push(message);
  };

  const api: CoreApi = {
    nativeApiVersion: NATIVE_API_VERSION,

    loadTools: (requestJson) => {
      try {
        let locale = "en";
        try {
          locale = link.settings().locale;
        } catch {
          // Settings problems surface when a run starts; names fall back to English here.
        }
        const loaded = loadTools(parseJson(requestJson, "loadTools"), locale);
        registry = loaded.registry;
        return toJson(loaded.result);
      } catch (error) {
        // Only a malformed request gets here; answer in the result shape the host expects.
        const info = TooleryError.from(error).info;
        link.log("error", `loadTools failed: ${info.message}`);
        return toJson({ tools: [], problems: [{ file: "(request)", code: "invalid_manifest", message: info.message }] });
      }
    },

    start: (requestJson) => {
      try {
        return start(checkStartRequest(parseJson(requestJson, "start")));
      } catch (error) {
        return errorJson(error);
      }
    },

    cancel: (sessionId) =>
      guard("cancel", undefined, () => {
        sessionFor(sessionId, "cancel")?.root.current.cancel();
      }),

    close: (sessionId) => guard("close", undefined, () => close(sessionId)),

    rerun: (sessionId, changeJson) => {
      try {
        const session = sessions.get(sessionId);
        if (!session) throw new TooleryError({ code: "bad_request", message: `No open session "${sessionId}"` });
        const change = parseJson(changeJson, "rerun");
        const next = session.root.current.rerun(change as { text?: string; params?: JsonObject });
        watch(session);
        return okJson({ runId: next.runId });
      } catch (error) {
        return errorJson(error);
      }
    },

    command: (sessionId, commandId) =>
      guard("command", undefined, () => {
        sessionFor(sessionId, "command")?.root.current.command(commandId);
      }),

    followUp: (sessionId, instruction) => {
      try {
        const session = sessions.get(sessionId);
        if (!session) throw new TooleryError({ code: "bad_request", message: `No open session "${sessionId}"` });
        session.root.current.followUp(instruction);
        return okJson();
      } catch (error) {
        return errorJson(error);
      }
    },

    followUpUndo: (sessionId) => {
      try {
        const session = sessions.get(sessionId);
        if (!session) throw new TooleryError({ code: "bad_request", message: `No open session "${sessionId}"` });
        session.root.current.undoFollowUp();
        return okJson();
      } catch (error) {
        return errorJson(error);
      }
    },

    viewMessage: (sessionId, messageJson) => guard("viewMessage", undefined, () => viewMessage(sessionId, messageJson)),

    setNativeToolbar: (sessionId, enabled) =>
      guard("setNativeToolbar", undefined, () => {
        const session = sessionFor(sessionId, "setNativeToolbar");
        if (!session?.channel) return;
        const value = enabled === true;
        if (session.channel.nativeToolbar === value) return;
        session.channel.nativeToolbar = value;
        repostSnapshot(session);
      }),

    setAppearance: (appearanceJson) =>
      guard("setAppearance", undefined, () => {
        const value = parseJson(appearanceJson, "setAppearance");
        if (!isRecord(value)) throw new TooleryError({ code: "bad_request", message: "setAppearance needs an object" });
        const change: AppearanceChange = {};
        if (value.theme === "light" || value.theme === "dark") change.theme = value.theme;
        else if (value.theme !== undefined) warn(`setAppearance: ignoring theme ${JSON.stringify(value.theme)}`);
        if (typeof value.locale === "string" && value.locale !== "") change.locale = value.locale;
        else if (value.locale !== undefined) warn(`setAppearance: ignoring locale ${JSON.stringify(value.locale)}`);
        if (TEXT_SIZES.includes(value.textSize as TextSize)) change.textSize = value.textSize as TextSize;
        else if (value.textSize !== undefined) warn(`setAppearance: ignoring textSize ${JSON.stringify(value.textSize)}`);
        if (typeof value.markRevisions === "boolean") change.markRevisions = value.markRevisions;
        else if (value.markRevisions !== undefined) warn(`setAppearance: ignoring markRevisions ${JSON.stringify(value.markRevisions)}`);
        if (PALETTES.includes(value.palette as Palette)) change.palette = value.palette as Palette;
        else if (value.palette !== undefined) warn(`setAppearance: ignoring palette ${JSON.stringify(value.palette)}`);
        appearance = { ...appearance, ...change };
        for (const session of sessions.values()) {
          session.appearance = { ...session.appearance, ...change };
          repostSnapshot(session);
        }
      }),

    sessionState: (sessionId) =>
      guard("sessionState", "null", () => {
        const session = sessions.get(sessionId);
        return session ? toJson(session.root.current.state) : "null";
      }),

    resolveText: (callId, text) => guard("resolveText", undefined, () => link.resolveText(callId, text)),
    resolveCall: (callId, valueJson) => guard("resolveCall", undefined, () => link.resolveCall(callId, valueJson)),
    rejectCall: (callId, errorJsonText) => guard("rejectCall", undefined, () => link.rejectCall(callId, errorJsonText)),
    timerFired: (timerId) => guard("timerFired", undefined, () => link.timerFired(timerId)),
    httpHead: (requestId, status, headersJson) => guard("httpHead", undefined, () => link.httpHead(requestId, status, headersJson)),
    httpText: (requestId, chunk) => guard("httpText", undefined, () => link.httpText(requestId, chunk)),
    httpEnd: (requestId) => guard("httpEnd", undefined, () => link.httpEnd(requestId)),
    httpFail: (requestId, code, message) => guard("httpFail", undefined, () => link.httpFail(requestId, code, message)),

    providerOrigin: (baseUrl) => providerOriginJson(baseUrl),

    checkProvider: (checkId, providerId) =>
      guard("checkProvider", undefined, () => {
        const answer = (json: string): void => {
          if (disposed) return;
          try {
            native.providerChecked?.(checkId, json);
          } catch (error) {
            warn(`providerChecked threw: ${messageOf(error)}`);
          }
        };
        const started = link.timers.now();
        Promise.resolve()
          .then(() => {
            const provider = link.settings().ai.providers.find((candidate) => candidate.id === providerId);
            if (!provider) throw new TooleryError({ code: "not_configured", message: `No provider "${providerId}" is set up` });
            return gateway.client(provider).complete({ messages: [{ role: "user", content: "Reply with the single word: OK" }], maxTokens: 16 });
          })
          .then((result) => answer(okJson({ provider: result.provider, model: result.model, latencyMs: Math.round(link.timers.now() - started), text: result.text })))
          .catch((error: unknown) => answer(errorJson(error)));
      }),

    dispose: () =>
      guard("dispose", undefined, () => {
        if (disposed) return;
        disposed = true;
        for (const id of [...sessions.keys()]) close(id);
        early.clear();
        link.dispose();
      }),
  };
  return api;
}
