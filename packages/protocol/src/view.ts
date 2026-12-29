/**
 * The protocol between the pipeline runtime and a view.
 *
 * A view is a web page. It never talks to the network or the host directly:
 * it receives snapshots and sends requests over one message channel. In the
 * macOS app the channel is the web view's script message handler; in the
 * development host it is `postMessage` to the parent frame. The
 * `@toolery/view-bridge` package hides the difference.
 */

import type { ErrorInfo, ImageRef, Json, JsonObject, PipelineInput } from "./core.ts";
import type { ActionName, ParamSpec, PipelineState } from "./tool.ts";

export type Theme = "light" | "dark";

/** The size of the result text the user chose in Settings. A view scales its content, not its controls. */
export type TextSize = "small" | "default" | "large" | "larger";
export const TEXT_SIZES: readonly TextSize[] = ["small", "default", "large", "larger"];

/** The colours the user chose in Settings, for the app and its views alike. "neutral" follows the system accent colour. */
export type Palette = "neutral" | "paper" | "slate";
export const PALETTES: readonly Palette[] = ["neutral", "paper", "slate"];

/**
 * Everything a view needs to draw itself. Sent whole on every update.
 *
 * `theme` and `locale` are read when a run starts. When the user changes
 * either while a panel is open, the host may send the last snapshot again
 * with the new values; props that reference `$settings` keep their old values
 * until the next run.
 */
export interface ViewSnapshot {
  /** `view.with` from the manifest with references resolved; unresolved ones are null. */
  props: JsonObject;
  state: PipelineState;
  /** `params` are the declared parameters, so a view can offer controls for them; current values are in `state.params`. */
  tool: { id: string; name: string; actions: ActionName[]; params: { [name: string]: ParamSpec } };
  theme: Theme;
  /** BCP 47 tag of the user interface language. */
  locale: string;
  /** The result text size the user chose; absent means "default". Changes while a panel is open, like `theme`. */
  textSize?: TextSize;
  /**
   * Whether to mark what the last follow-up revision changed in the result
   * (relative to the version before it). Absent means true.
   */
  markRevisions?: boolean;
  /** The palette the user chose; absent means "neutral". Changes while a panel is open, like `theme`. */
  palette?: Palette;
  /**
   * True when the host draws the view's commands and parameter controls itself,
   * outside the page (the macOS app does, as a native toolbar). The view then
   * declares its commands but draws no buttons for them. False or absent: the
   * view draws its own toolbar from the same command list.
   */
  nativeToolbar?: boolean;
  /** Present whenever the tool declares `followUp`. */
  followUp?: FollowUpState;
}

/**
 * The follow-up conversation of a panel. It lives as long as the panel and
 * is cleared by a `rerun` that starts over. The input field (and the undo
 * control) belong to the host; a view shows the conversation, and shows the
 * current version of the result from its props as usual.
 */
export interface FollowUpState {
  /** The manifest's placeholder in the interface language, or null. */
  placeholder: string | null;
  /** True when a follow-up would be accepted now: the panel has a result that ended "done" to build on. */
  available: boolean;
  /** Completed messages, oldest first. Without the revisions' outputs: the current version is in `props`. */
  turns: FollowUpTurn[];
  /**
   * The message in progress, or the last one that failed or was stopped
   * (status "error", with the error; code "cancelled" when it was stopped); else null.
   */
  pending: FollowUpPending | null;
  /** How many revisions can be undone now, 0 to 5 (one more while a failed or stopped revision is shown). */
  undoable: number;
}

/** One completed follow-up message. */
export type FollowUpTurn =
  | { kind: "answer"; instruction: string; text: string }
  /** The result was replaced; `note` says how. `undone` once the user went back past this version. */
  | { kind: "revision"; instruction: string; note: string | null; undone?: boolean };

export interface FollowUpPending {
  instruction: string;
  status: "running" | "error";
  /** null until the step has said which it is. */
  kind: "answer" | "revision" | null;
  /** The partial answer. A revision's partial output is in `state`, as the follow-up step's output. */
  text?: string;
  error?: ErrorInfo;
}

// ───────────────────────────── commands ─────────────────────────────

/**
 * Icon names a host is expected to know. They say what a command means, not
 * what it looks like: each host maps them to its own icon set. A host that
 * does not know a name shows the label alone, so a view may use other names.
 */
export const COMMAND_ICONS = [
  "copy",
  "replace",
  "insert",
  "accept",
  "reject",
  "accept-all",
  "reject-all",
  "undo",
  "redo",
  "previous",
  "next",
  "explain",
  "explain-all",
  "retry",
  "cancel",
  "close",
  "edit",
  "swap",
  "speak",
  "stop-speak",
] as const;

export type CommandIcon = (typeof COMMAND_ICONS)[number];

export interface CommandShortcut {
  /** A `KeyboardEvent.key` value such as "c", "Enter" or "Escape". Letters are compared without regard to case. */
  key: string;
  /** Command on macOS, Control elsewhere. */
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
}

/** One thing the user can do in a view, drawn as a toolbar button by whoever owns the toolbar. */
export interface ViewCommand {
  /** Unique within the list. Lower-case letters, digits and "-". */
  id: string;
  /** Already in the user's language; the view picks it by `snapshot.locale`. */
  label: string;
  /** One of COMMAND_ICONS, or another name the host may not know. */
  icon?: CommandIcon | (string & {});
  /** Default true. A disabled command stays visible and does nothing. */
  enabled?: boolean;
  /** The main action of the view, drawn prominently. At most one command should set it. */
  primary?: boolean;
  /**
   * The view handles this shortcut itself while the page has keyboard focus.
   * A host with a native toolbar also handles it while focus is elsewhere in
   * the panel, and then sends "command"; it must not send it for a key press
   * the page already received.
   *
   * Either side ignores a shortcut without `mod` (other than Escape) while
   * focus is in a control the user types text into, and any shortcut while an
   * input method is composing. In such a control the standard editing
   * shortcuts (⌘Z, ⇧⌘Z, ⌘X, ⌘C, ⌘V, ⌘A) keep their editing meaning too, and
   * ⌘C copies the selection instead of running a command whenever text is
   * selected. When two enabled commands in one list declare the same
   * shortcut, the earlier one gets it.
   */
  shortcut?: CommandShortcut;
  /**
   * Commands with the same group are drawn together, in list order, with a
   * separator between groups. A host short of room moves the last groups into
   * an overflow menu.
   */
  group?: string;
  /**
   * Default true. False: no button is drawn for it (natively or in the page);
   * its shortcut still works. For actions the page offers in its content, or
   * that are only meant for the keyboard.
   */
  toolbar?: boolean;
}

/** What a view asks to have in the toolbar. */
export interface ViewToolbar {
  commands: ViewCommand[];
  /**
   * Names of tool parameters to offer as controls next to the commands, e.g.
   * the target language. Changing one starts the pipeline again with the new value.
   */
  params: string[];
}

// ───────────────────────────── runtime → view ─────────────────────────────

export type RuntimeToViewMessage =
  | { type: "snapshot"; snapshot: ViewSnapshot }
  /** Partial output of the handler started by `emit` with this request id. */
  | { type: "progress"; requestId: string; partial: JsonObject }
  | { type: "result"; requestId: string; ok: true; value: Json }
  | { type: "result"; requestId: string; ok: false; error: ErrorInfo }
  /**
   * The user invoked a command the view declared, through the host's toolbar
   * or a shortcut the host handled. The view carries it out, including any
   * host action it leads to. Never sent for a command declared disabled.
   */
  | { type: "command"; id: string };

// ───────────────────────────── view → runtime ─────────────────────────────

/**
 * A request that carries a `requestId` is always answered with one "result",
 * also when the request itself is malformed (code "bad_request").
 *
 * Payloads of host actions:
 *
 *   copy                    { text: string }
 *   replace-selection       { text: string }   replaces the text the input was taken from
 *   insert-after-selection  { text: string }
 *   open-url                { url: string }    the host shows the address and asks the user first
 *   speak                   { text: string; language?: string }
 *                                              reads the text aloud, offline, in place of whatever is being read;
 *                                              text that is empty or only whitespace stops reading. `language` is a
 *                                              BCP 47 tag; without it the host detects the language. Answered as
 *                                              soon as reading starts or stops, not when it ends. Closing the panel
 *                                              stops it.
 *   close                   {}                 closes the panel and cancels the run if it is still going
 */
export type ViewToRuntimeMessage =
  /** The view has loaded and wants the first snapshot. */
  | { type: "ready" }
  /** Run the `on[event]` handler. Answered by "progress" messages and one "result"; the value is the last step's output. */
  | { type: "emit"; requestId: string; event: string; payload: JsonObject }
  /** Ask the host to perform an action the manifest allows. Answered by one "result". */
  | { type: "action"; requestId: string; action: ActionName; payload: JsonObject }
  /** Start the pipeline again with changed text or parameters, e.g. after the user edited the source text. */
  | { type: "rerun"; text?: string; params?: JsonObject }
  /** Stop the current run, or the follow-up answer in flight. */
  | { type: "cancel" }
  /**
   * A follow-up instruction for the tool's `followUp` step. Ignored with a
   * warning when the tool declares no `followUp`, when there is no finished
   * result to build on yet, or when the instruction is empty after trimming.
   */
  | { type: "follow-up"; instruction: string }
  /** Height of the content in CSS pixels, so the host can size the panel. */
  | { type: "resize"; height: number }
  /** Ask for the bytes of an image as a data URL, to show it. Answered by one "result" whose value is `{ url: string }`. */
  | { type: "image"; requestId: string; image: ImageRef; maxEdge?: number }
  /**
   * Declares the view's commands and parameter controls. Always the complete
   * list: send it again whenever a label, an `enabled` flag or the set of
   * commands changes. Sent whether or not the host has a native toolbar.
   */
  | { type: "commands"; commands: ViewCommand[]; params?: string[] };

// ───────────────────────────── the API a view page uses ─────────────────────────────

export interface EmitOptions {
  onProgress?: (partial: JsonObject) => void;
}

/** Implemented by `@toolery/view-bridge`. */
export interface TooleryView {
  /** The latest snapshot, or null before the first one arrives. */
  readonly snapshot: ViewSnapshot | null;
  /** Calls `listener` with every snapshot, and at once with the current one if there is one. */
  subscribe(listener: (snapshot: ViewSnapshot) => void): () => void;
  /** Runs an `on` handler of the tool. Rejects with TooleryError. */
  emit<T extends Json = Json>(event: string, payload?: JsonObject, options?: EmitOptions): Promise<T>;
  /** Requests a host action. Rejects with TooleryError, code "permission_denied" if the manifest does not list it. */
  act(action: ActionName, payload?: JsonObject): Promise<Json>;
  rerun(change: { text?: string; params?: JsonObject }): void;
  cancel(): void;
  /**
   * Sends a follow-up instruction (see `ViewSnapshot.followUp`). Normally the
   * host's input field sends it; a view calls this only for follow-ups it
   * offers in its own content.
   */
  followUp(instruction: string): void;
  /**
   * Declares the commands of this view and the parameters to offer as controls.
   * Pass the complete list every time; a call that changes nothing sends nothing.
   */
  setCommands(commands: ViewCommand[], options?: { params?: string[] }): void;
  /** Calls `handler` with the id of a command the host says the user invoked. Returns an unsubscribe function. */
  onCommand(handler: (id: string) => void): () => void;
  /** Resolves with a data URL for an image the pipeline holds, e.g. the screenshot the input came from. */
  imageUrl(image: ImageRef, options?: { maxEdge?: number }): Promise<string>;
  /** Reports the content height once. Use `autoResize` for continuous reporting. */
  resize(height: number): void;
  /**
   * Reports the height of `element` whenever it changes. Returns a stop function.
   * The default is `document.body` with its margins. The element must take its
   * height from its content: one stretched to the web view (`height: 100%`,
   * or the document element itself) is never shorter than the panel, so the
   * panel could grow but never shrink.
   */
  autoResize(element?: unknown): () => void;
}

/** Convenience for views: the text of the input, whatever its kind. */
export function inputText(input: PipelineInput): string {
  return input.kind === "text" ? input.text : "";
}
