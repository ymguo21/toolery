/**
 * What a host must provide so the portable core can run.
 *
 * There are two hosts: the macOS app (Swift, with the core running in
 * JavaScriptCore and views in WKWebView) and the development host (Node and a
 * browser). Both implement this interface; nothing else in the core touches
 * the platform.
 */

import type { AiConfig, ImageStore, ProviderTransport } from "./ai.ts";
import type { ErrorInfo, Json, JsonObject, UserLanguages } from "./core.ts";
import type { ActionName, ToolManifest, StepDefinition } from "./tool.ts";
import type { FollowUpState, RuntimeToViewMessage, Theme, ViewToolbar, ViewToRuntimeMessage } from "./view.ts";

/** The folder a tool was loaded from. Opaque to the core; the host understands it. */
export type FolderHandle = string;

export interface LoadedTool {
  manifest: ToolManifest;
  folder: FolderHandle;
}

export interface HostTimers {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(handle: number): void;
  /** Milliseconds since an arbitrary start. */
  now(): number;
}

export interface HostSettings {
  ai: AiConfig;
  languages: UserLanguages;
  /** BCP 47 tag of the user interface language. */
  locale: string;
  theme: Theme;
  /** Per tool, parameter values the user changed in settings. */
  toolParams: { [toolId: string]: JsonObject };
  /**
   * Per tool, the id of the provider its AI calls go to. A tool that is not
   * listed, or names a provider that does not exist, uses the first provider.
   */
  toolProviders: { [toolId: string]: string };
}

/** One open panel. The runtime talks to its view through this. */
export interface ViewChannel {
  post(message: RuntimeToViewMessage): void;
  /**
   * Registers the single receiver of messages from the view. The channel must
   * hold back messages that arrive before a receiver is registered and deliver
   * them then; the runtime sends its first snapshot only after the view's "ready".
   */
  onMessage(receiver: (message: ViewToRuntimeMessage) => void): void;
  /**
   * True when the panel behind this channel draws commands and parameter
   * controls natively. The runtime copies it into every snapshot as
   * `nativeToolbar` and reads it each time, so it may change while the panel is open.
   */
  readonly nativeToolbar?: boolean;
}

export interface HostBridge {
  timers: HostTimers;
  transport: ProviderTransport;
  images: ImageStore;

  /** Current settings. Called at the start of every run, so changes apply to the next run. */
  settings(): HostSettings;

  /** Reads a UTF-8 text file from a tool folder. Paths that leave the folder are refused. */
  readText(folder: FolderHandle, relativePath: string): Promise<string>;

  /**
   * Loads a step file ("./steps/foo.js") from a tool folder and
   * returns its default export. The host decides how to isolate tool code.
   */
  loadStep(folder: FolderHandle, relativePath: string): Promise<StepDefinition>;

  /**
   * Performs an action for the view. The runtime has already checked the
   * manifest allows it. Resolves with a result value or rejects with TooleryError.
   */
  performAction(action: ActionName, payload: JsonObject, context: { runId: string; toolId: string }): Promise<Json>;

  log(level: "debug" | "info" | "warn" | "error", message: string, data?: Json): void;

  /** The view reported a new content height in CSS pixels. */
  viewResized?(height: number, context: { runId: string; toolId: string }): void;

  /**
   * The view declared its commands and parameter controls, or changed them.
   * `toolbar` is complete and already checked: ids are unique and well formed,
   * and `params` names only parameters the tool declares. A host with a
   * native toolbar redraws it from this; when the user invokes a command the
   * host calls `command(id)` on the run, and when the user changes a parameter
   * control it calls `rerun({ params })` on the run (see the runtime package).
   *
   * The toolbar belongs to the view page, not to one run: it stays valid
   * after a rerun, and this may be called before the view is ready and after
   * a run has ended. `context.runId` is only the run that was current when
   * the view declared it, so a host keeps the toolbar per panel, not per run.
   * The toolbar carries no parameter values; controls show
   * `snapshot.state.params`.
   */
  viewCommandsChanged?(toolbar: ViewToolbar, context: { runId: string; toolId: string }): void;

  /**
   * The follow-up state of a panel changed in a way an input field cares
   * about: availability, a turn starting or ending, the turns being cleared.
   * Not called for streamed parts of an answer. Only for tools that declare
   * `followUp`; the first call comes when the panel's first run starts.
   * `followUp` is the state snapshots carry (`ViewSnapshot.followUp`); the
   * host sends follow-ups with `followUp(instruction)` on the run.
   */
  followUpChanged?(followUp: FollowUpState, context: { runId: string; toolId: string }): void;

  /** Called when a run ends in an error no view is showing, so the host can surface it. */
  reportError?(error: ErrorInfo, context: { runId: string; toolId: string }): void;
}
