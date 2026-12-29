/**
 * The boundary between the native host (Swift, through the JavaScriptCore
 * Objective-C API) and the portable core.
 *
 * `HostBridge` in the protocol package is shaped for TypeScript: it returns
 * promises, takes objects and hands out callbacks. Those shapes are awkward
 * and error-prone from Swift (JSValue lifetimes, retain cycles through
 * stored callbacks, creating promises by hand). This file defines a flatter
 * interface instead, and the entry package adapts it to `HostBridge`:
 *
 *   - Only strings, numbers and booleans cross the boundary. Structured
 *     values are JSON text. No JS function is ever handed to the native side,
 *     and the native side never hands a function to JS.
 *   - Asynchronous work is identified by a string id chosen by the core. The
 *     native side answers later by calling a method of `CoreApi` with that id.
 *   - Every call into JS (any `CoreApi` method, and the start-up call) happens
 *     on one serial queue. `NativeHost` functions are called on that queue,
 *     synchronously from JS; they must return quickly and must not call back
 *     into `CoreApi` before returning: answers go through the queue later.
 *
 * Nothing here throws across the boundary in normal operation: `CoreApi`
 * methods catch their own errors, log them through `NativeHost.log` and
 * answer with a JSON result where the method returns one.
 */

import type {
  ActionName,
  ErrorInfo,
  FollowUpState,
  HostSettings,
  ImageData,
  ImageDataOptions,
  ImageRef,
  InputKind,
  JsonObject,
  LocalizedString,
  Palette,
  PanelEntry,
  ParamSpec,
  PipelineInput,
  PipelineState,
  ProviderHttpRequest,
  RuntimeToViewMessage,
  TextSize,
  Theme,
  ToolIcon,
  TransportFailure,
  ViewToolbar,
  ViewToRuntimeMessage,
} from "@toolery/protocol";

/**
 * Version of this boundary (not of the tool manifest format). Bumped when a
 * `NativeHost` or `CoreApi` member changes incompatibly; the native host
 * compares it with the version it was written for before calling `createCore`.
 */
export const NATIVE_API_VERSION = 1;

export type LogLevel = "debug" | "info" | "warn" | "error";

// ───────────────────────────── native → implemented by the host ─────────────────────────────

/**
 * Implemented by the native host and passed to `createCore`. Every member is
 * a plain function. Optional members may be left out.
 *
 * Unless stated otherwise a member returns nothing, and a value it returns is
 * ignored. A member that throws is treated as a failure of that one operation
 * (logged, and turned into an error for whoever was waiting on it).
 */
export interface NativeHost {
  /**
   * The current settings as JSON text of `HostSettings` (see the protocol
   * package). Called at the start of every run, by `loadTools` and by
   * `checkProvider`, so a change applies from the next one. Contains no secrets.
   */
  settings(): string;

  /** Milliseconds since an arbitrary start, monotonic (not wall-clock time). */
  now(): number;

  /** A log line. `dataJson` is JSON text, or "" when there is no data. */
  log(level: LogLevel, message: string, dataJson: string): void;

  /**
   * Starts a one-shot timer. When it falls due, the host calls
   * `CoreApi.timerFired(timerId)`. `delayMs` may be 0 (fire as soon as possible,
   * but never before this call has returned).
   */
  startTimer(timerId: string, delayMs: number): void;

  /** Cancels a timer. Unknown or already fired ids are ignored. */
  cancelTimer(timerId: string): void;

  /**
   * Sends one HTTP request to an AI provider. `requestJson` is a
   * `ProviderHttpRequest`. The host:
   *   1. looks up the provider by `providerId` in its own settings,
   *   2. refuses the request with `httpFail(id, "permission_denied", …)` unless
   *      the request URL has the same origin as the provider's base URL. Ask
   *      `tooleryCore.sameOrigin(baseUrl, url)` in a separate context that
   *      has loaded the core script and nothing else: tool code shares this
   *      context and could tamper with built-ins the answer depends on,
   *   3. attaches the credential (fails with "not_configured" when there is none),
   *   4. streams the answer back: `httpHead` once, `httpText` any number of
   *      times with text decoded by a streaming UTF-8 decoder, then exactly
   *      one of `httpEnd` or `httpFail`.
   * After `httpCancel(requestId)` the host sends nothing more for that id.
   */
  httpSend(requestId: string, requestJson: string): void;

  /** Stops a request started with `httpSend`. Unknown or finished ids are ignored. */
  httpCancel(requestId: string): void;

  /**
   * Reads a UTF-8 text file from a tool folder. Answered with
   * `resolveText(callId, text)` or `rejectCall(callId, errorJson)`. Paths that
   * leave the folder (absolute, "..", symbolic links pointing outside) are
   * refused with code "permission_denied"; a missing file is "step_failed".
   */
  readText(callId: string, folder: string, path: string): void;

  /**
   * Bytes of an image the host holds. `imageJson` is an `ImageRef`,
   * `optionsJson` an `ImageDataOptions` ("{}" when there are none). Answered
   * with `resolveCall(callId, json)` where `json` is an `ImageData`, or
   * `rejectCall`. The host resizes and re-encodes as the options ask.
   */
  imageData(callId: string, imageJson: string, optionsJson: string): void;

  /**
   * Performs an action for the view (copy, replace-selection, …). The runtime
   * has already checked the manifest allows it. `contextJson` is an
   * `ActionContext`. Answered with `resolveCall(callId, json)` (any JSON value,
   * usually "null") or `rejectCall`. For "close" the core has already cancelled
   * the run; the host closes the panel and then calls `CoreApi.close`.
   */
  performAction(callId: string, action: ActionName, payloadJson: string, contextJson: string): void;

  /**
   * A message for the view of a session (`RuntimeToViewMessage` as JSON text).
   * The host hands it to the page unchanged, e.g.
   * `window.__tooleryReceive(messageJson)` in the web view.
   */
  postToView(sessionId: string, messageJson: string): void;

  /** The view reported its content height in CSS pixels. */
  viewResized?(sessionId: string, height: number): void;

  /**
   * The view declared its commands and parameter controls, or changed them.
   * `toolbarJson` is a complete, already checked `ViewToolbar`.
   */
  viewCommandsChanged?(sessionId: string, toolbarJson: string): void;

  /**
   * The follow-up state of the session changed in a way an input field and
   * its undo control care about: availability, a message starting, its kind
   * becoming known, its end, the number of undoable revisions, the
   * conversation being cleared; not for streamed parts of an answer.
   * `followUpJson` is a `FollowUpState` (the `followUp` of snapshots). Only
   * for tools that declare `followUp`; the first call comes during `start`.
   */
  followUpChanged?(sessionId: string, followUpJson: string): void;

  /**
   * A run of the session ended (done, error or cancelled). `stateJson` is its
   * final `PipelineState`. A run replaced by a rerun ends as cancelled; its
   * `runId` then differs from the session's current one.
   */
  runEnded?(sessionId: string, stateJson: string): void;

  /** A run without a view failed; `errorJson` is an `ErrorInfo`. */
  reportError?(sessionId: string, errorJson: string): void;

  /**
   * The answer to `CoreApi.checkProvider(checkId, …)`: JSON of
   * `Result<ProviderCheck>`. Required only by hosts that call `checkProvider`.
   */
  providerChecked?(checkId: string, resultJson: string): void;

  /**
   * Optional. Evaluates `source` (a parenthesised function expression) as a
   * script in this same context and returns its value, e.g.
   * `JSContext.current().evaluateScript(_:withSourceURL:)`. When present, step
   * scripts are evaluated through it, so errors thrown by them carry the
   * file name and line in `stack`. When absent, the core uses indirect `eval`,
   * whose stack traces have no location: JavaScriptCore ignores
   * `//# sourceURL` comments in eval code.
   */
  evaluateScript?(source: string, sourceUrl: string): unknown;
}

/** What `NativeHost.performAction` receives as `contextJson`. */
export interface ActionContext {
  sessionId: string;
  runId: string;
  toolId: string;
}

// ───────────────────────────── JS → called by the host ─────────────────────────────

/**
 * Returned by `createCore`. The host keeps it for the lifetime of the
 * context and calls its methods on the core's serial queue.
 *
 * Methods that return text return JSON of `Result<…>`. Methods that return
 * nothing never throw; problems are logged through `NativeHost.log`.
 */
export interface CoreApi {
  readonly nativeApiVersion: number;

  /**
   * Validates manifests and keeps the resolved tools for later `start` calls,
   * replacing the ones from the previous call. Request: a `LoadToolsRequest`.
   * Step files are not read here; a "./" step is read with `readText` and
   * evaluated when a run first needs it.
   * Returns a `LoadToolsResult` (never an error: broken manifests are listed
   * in `problems` and skipped). Cheap enough to call before every run.
   */
  loadTools(requestJson: string): string;

  /**
   * Starts a tool. Request: a `StartRequest`. Returns `Result<{ runId }>`.
   * Fails with "not_configured" for an unknown tool and "bad_request" for a
   * malformed request or a session id that is still open. Input problems
   * (wrong kind, malformed input) do not fail here: the run starts and ends in
   * an error, which the view shows.
   */
  start(requestJson: string): string;

  /** Stops the current run of a session. The session stays open. */
  cancel(sessionId: string): void;

  /**
   * Forgets a session: cancels its run, drops messages still held for it and
   * ignores anything its view sends afterwards. Call it whenever a panel goes
   * away, and for headless sessions once their run has ended.
   */
  close(sessionId: string): void;

  /**
   * Starts the pipeline of a session again, as the view's own "rerun" message
   * would: `changeJson` is `{ text?: string, params?: object }`. Parameters
   * accumulate over reruns. Returns `Result<{ runId }>`.
   */
  rerun(sessionId: string, changeJson: string): string;

  /** The user invoked a command of the session's view (native toolbar or shortcut). */
  command(sessionId: string, commandId: string): void;

  /**
   * The user typed a follow-up instruction in the host's input field.
   * Returns `Result<{}>`: "bad_request" for an unknown session, a tool without
   * `followUp`, a session without a run that ended done since the last rerun,
   * or an instruction that is empty after trimming. A follow-up still in
   * flight is stopped. An answer comes in snapshots; a revision shows as a
   * new run from its first partial on, whose end comes through `runEnded`.
   */
  followUp(sessionId: string, instruction: string): string;

  /**
   * The user pressed the host's undo control: the previous version of the
   * result becomes the session's run again (its run id and state; a snapshot
   * goes out at once; no `runEnded`). Returns `Result<{}>`: "bad_request" for
   * an unknown session, a tool without `followUp`, a follow-up in flight, or
   * nothing to go back to (`FollowUpState.undoable` is 0).
   */
  followUpUndo(sessionId: string): string;

  /**
   * A message from the session's view, as JSON text (`ViewToRuntimeMessage`).
   * Messages that arrive before `start` for that session are held and
   * delivered when it starts.
   */
  viewMessage(sessionId: string, messageJson: string): void;

  /**
   * Tells the core whether the session's panel draws the toolbar natively.
   * The last snapshot is sent again with the new value.
   */
  setNativeToolbar(sessionId: string, enabled: boolean): void;

  /**
   * The user changed the theme, the interface language or a display setting.
   * `appearanceJson` is `{ theme?: "light" | "dark", locale?: string,
   * textSize?: "small" | "default" | "large" | "larger", markRevisions?: boolean,
   * palette?: "neutral" | "paper" | "slate" }`; fields left out keep their value. Every
   * open view gets its last snapshot again with the new values, and later
   * snapshots of the open sessions carry them too.
   */
  setAppearance(appearanceJson: string): void;

  /** JSON of the current run's `PipelineState`, or "null" for an unknown session. */
  sessionState(sessionId: string): string;

  /** Answers a `readText` call with the file's text. */
  resolveText(callId: string, text: string): void;
  /** Answers a call with a JSON value. */
  resolveCall(callId: string, valueJson: string): void;
  /** Fails a call. `errorJson` is an `ErrorInfo` (at least `code` and `message`). */
  rejectCall(callId: string, errorJson: string): void;

  /** A timer started with `startTimer` fell due. */
  timerFired(timerId: string): void;

  /** Response head of an `httpSend` request. `headersJson`: an object of lower-case names to values. */
  httpHead(requestId: string, status: number, headersJson: string): void;
  /** A piece of the response body, already decoded. */
  httpText(requestId: string, chunk: string): void;
  /** The response body ended normally. */
  httpEnd(requestId: string): void;
  /** The request failed. `code` is one of the `TransportFailure` codes. */
  httpFail(requestId: string, code: TransportFailure["code"], message: string): void;

  /** Same as `tooleryCore.providerOrigin`. */
  providerOrigin(baseUrl: string): string;

  /**
   * Checks that a provider answers: sends its model one short message
   * through the gateway. `providerId` names a provider of the current
   * settings. Answered once with `NativeHost.providerChecked(checkId, …)`; a
   * failure carries the gateway's error (e.g. "auth", "network", or
   * "not_configured" for an unknown id).
   */
  checkProvider(checkId: string, providerId: string): void;

  /**
   * Cancels every session, timer, request and pending call. The core does
   * nothing useful afterwards; create a new one if needed.
   */
  dispose(): void;
}

/** What the bundled script leaves on the global object as `tooleryCore`. */
export interface CoreGlobal {
  readonly nativeApiVersion: number;
  /** Facts about the build, for logs and checks. */
  readonly build: BuildInfo;
  /** Creates a core bound to the native host. Throws when `native` lacks a required member. */
  createCore(native: NativeHost): CoreApi;
  /**
   * The origin (`scheme://host[:port]`, lower case) the gateway derives from a
   * base URL as the user typed it. Returns `Result<{ origin }>`; fails with
   * "not_configured" when the URL is unusable. Pure; needs no core.
   */
  providerOrigin(baseUrl: string): string;
  /**
   * Whether a request URL may carry the credential of a provider whose base
   * URL is `baseUrl`: both have the same origin under the gateway's rules.
   * False when either cannot be parsed. Pure; needs no core.
   */
  sameOrigin(baseUrl: string, url: string): boolean;
}

export interface BuildInfo {
  /** The esbuild targets the script was built for. */
  target: string[];
  /** The core steps, "core/<name>". */
  coreSteps: string[];
}

// ───────────────────────────── JSON shapes ─────────────────────────────

export type Result<T extends object> = ({ ok: true } & T) | { ok: false; error: ErrorInfo };

export interface ManifestSource {
  /** Folder handle the host chose for the tool's folder. Opaque to the core. */
  folder: string;
  /** How to name the manifest file in problems, e.g. "Tools/translate/tool.json". */
  file: string;
  /** The text of tool.json. */
  text: string;
}

export interface LoadToolsRequest {
  /**
   * Every tool, in order. A tool whose id an earlier one already has is
   * skipped and listed in `problems`, so a host passes the tools it bundles
   * first and a user's tool cannot replace one of them.
   */
  tools: ManifestSource[];
}

export interface LoadProblem {
  file: string;
  code: "invalid_manifest";
  message: string;
  toolId?: string;
}

/** What the host needs to show a tool and its view. */
export interface ToolSummary {
  id: string;
  name: LocalizedString;
  /** `name` in the interface language of the current settings. */
  displayName: string;
  description?: LocalizedString;
  version: string;
  folder: string;
  input: InputKind[];
  /** Which entry picking the tool in the panel stands for (`ToolManifest.panel`). */
  panel: PanelEntry;
  params: { [name: string]: ParamSpec };
  /** The names of `params` in the order the manifest declares them, for settings forms. */
  paramOrder: string[];
  actions: ActionName[];
  /** "core/<name>" for a core view, otherwise "./<path>" of the tool's own view page in `folder`. */
  view: { use: string };
  /**
   * Every "./" path the manifest names (the steps in `steps` and `on`, and
   * the view page), each once: the files that must exist in `folder`.
   */
  files: string[];
  icon?: ToolIcon;
  /** The manifest's `followUp` with the placeholder in the interface language, or null when the tool has none. */
  followUp: { step: string; placeholder: string | null } | null;
}

export interface LoadToolsResult {
  tools: ToolSummary[];
  problems: LoadProblem[];
}

export interface StartRequest {
  /** Chosen by the host, unique among open sessions; for a panel, the panel's id. */
  sessionId: string;
  toolId: string;
  input: PipelineInput;
  /** Parameter values that override the user's settings for this session. */
  params?: JsonObject;
  /** Present when a panel shows the run; absent or null for a headless run. */
  view?: { nativeToolbar?: boolean } | null;
}

/** What `checkProvider` reports when the provider answered. */
export interface ProviderCheck {
  /** Provider id and model id that served the request. */
  provider: string;
  model: string;
  /** From sending the request to the complete answer. */
  latencyMs: number;
  /** The answer, possibly empty or cut short: any answer counts. */
  text: string;
}

export interface AppearanceChange {
  theme?: Theme;
  locale?: string;
  textSize?: TextSize;
  markRevisions?: boolean;
  palette?: Palette;
}

/** Re-exported for the host documentation: the JSON shapes named above. */
export type {
  ErrorInfo,
  FollowUpState,
  HostSettings,
  ImageData,
  ImageDataOptions,
  ImageRef,
  PipelineState,
  ProviderHttpRequest,
  RuntimeToViewMessage,
  ViewToolbar,
  ViewToRuntimeMessage,
};
