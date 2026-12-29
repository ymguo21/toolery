/**
 * Tools: the manifest, the step API, and pipeline state.
 *
 * A tool is a folder with `tool.json` (the manifest), optional step files,
 * optional view files and prompt files. The manifest wires three kinds of
 * building blocks together:
 *
 *   steps  — functions, run in order, each producing a JSON object
 *   view   — a web page that shows the state and sends events back
 *   on     — short step lists run when the view emits a named event
 *
 * A pipeline is a straight sequence. There are no branches or loops in the
 * manifest; logic belongs inside a step.
 */

import type { AiClient } from "./ai.ts";
import type {
  API_VERSION,
  CancelToken,
  ErrorInfo,
  InputKind,
  Json,
  JsonObject,
  LocalizedString,
  PipelineInput,
  UserLanguages,
} from "./core.ts";

// ───────────────────────────── manifest ─────────────────────────────

/** See `ToolManifest.panel`. */
export type PanelEntry = "hotkey" | "screenshot";

/**
 * How a manifest names a step or a view:
 *
 *   "core/<name>"   built into the app
 *   "./<path>"      a file in the tool's folder
 */
export type BlockRef = string;

/**
 * Values under `with` are JSON. A string that starts with "$" is a reference,
 * replaced by the value it points to when the step runs:
 *
 *   "$input.text"          the pipeline input
 *   "$params.target"       a tool parameter
 *   "$steps.fix.text"      the output of the step with id "fix"
 *   "$event.changeId"      the payload of the event (inside `on` handlers only)
 *   "$settings.locale"     user settings: `locale`, `theme`, `languages.primary`, `languages.secondary`
 *
 * The whole string must be the reference; there is no interpolation inside
 * strings. Write "$$" for a literal leading "$". A reference that has no value
 * (a step that has not produced it yet, a field that is absent) resolves to
 * null in view props, and is an error ("unresolved_reference") in step input.
 * End the reference with "?" to make it optional: "$input.ocr?" resolves to
 * null in step input too.
 */
export type WithMap = { [key: string]: Json };

export interface StepSpec {
  /** Unique within its list. Lower-case letters, digits and "-". Not one of: input, params, steps, event, settings. */
  id: string;
  use: BlockRef;
  with?: WithMap;
}

export interface ViewSpec {
  use: BlockRef;
  with?: WithMap;
}

export type ParamSpec =
  | { type: "string"; label?: LocalizedString; default: string; multiline?: boolean }
  | { type: "boolean"; label?: LocalizedString; default: boolean }
  | { type: "number"; label?: LocalizedString; default: number; min?: number; max?: number }
  | {
      type: "enum";
      label?: LocalizedString;
      default: string;
      options: { value: string; label?: LocalizedString }[];
    };

/** The tints a tool can name for its symbol (`ToolIcon.color`). A host may leave them out. */
export type IconColor = "blue" | "green" | "purple" | "orange" | "red" | "pink" | "teal" | "yellow" | "gray";

/**
 * How hosts draw the tool in their lists. Without `icon` a host shows its
 * default symbol (`wrench.and.screwdriver`).
 */
export interface ToolIcon {
  /**
   * An SF Symbols name, e.g. "character.bubble". A host without SF Symbols
   * ignores it; a name the host does not know shows the default symbol.
   */
  symbol: string;
  /** The tint, in hosts that draw one; "orange" when absent. */
  color?: IconColor;
}

/** What the view may ask the host to do. Payloads: see ViewToRuntimeMessage in view.ts. */
export type ActionName = "copy" | "replace-selection" | "insert-after-selection" | "open-url" | "speak" | "close";

/**
 * Lets the user keep working on a finished result by typing below it. For
 * each message the step named here decides whether it is a question (the
 * answer joins the conversation, the result stays) or a request to change
 * the result (a revision: the step's new output replaces the old one and the
 * steps after it run again). Revisions can be undone, up to 5 steps back.
 */
export interface FollowUpSpec {
  /** Id of a step in the main `steps` list (not one under `on`). It gets `context.followUp`. */
  step: string;
  /** The hint in the input field. */
  placeholder?: LocalizedString;
}

export interface ToolManifest {
  api: typeof API_VERSION;
  /** Lower-case letters, digits and "-". Unique among installed tools. */
  id: string;
  name: LocalizedString;
  version: string;
  description?: LocalizedString;
  /** The symbol hosts show for the tool. */
  icon?: ToolIcon;
  /**
   * Input kinds the pipeline accepts. If only "text" is listed and the user
   * supplies a screenshot, the host runs OCR first and passes a TextInput that
   * carries the OCR lines and the image.
   */
  input: InputKind[];
  /**
   * Which of the tool's own entries picking it in the panel stands for:
   * "hotkey" (the default) works on the selected text, like the tool's
   * hotkey; "screenshot" takes a region screenshot first, like the tool's
   * screenshot hotkey. Not a user setting: the tool's author decides.
   */
  panel?: PanelEntry;
  params?: { [name: string]: ParamSpec };
  steps: StepSpec[];
  view: ViewSpec;
  /** Event name to the steps run when the view emits it. */
  on?: { [event: string]: StepSpec[] };
  /** Actions the view is allowed to request. Anything else is refused. */
  actions?: ActionName[];
  /** Absent: the tool has no follow-up. */
  followUp?: FollowUpSpec;
}

// ───────────────────────────── step API ─────────────────────────────

/** What a step can reach. Deliberately small. */
export interface StepHost {
  ai: AiClient;
  log(level: "debug" | "info" | "warn" | "error", message: string, data?: Json): void;
  /** Milliseconds since an arbitrary start; for measuring, not for dates. */
  now(): number;
}

export interface StepContext {
  host: StepHost;
  cancel: CancelToken;
  /** Resolved parameter values of the tool. */
  params: JsonObject;
  /** The pipeline input, for steps that want more than what `with` passed in. */
  input: PipelineInput;
  /** The user's languages and the interface language, from the host settings. */
  settings: { languages: UserLanguages; locale: string };
  /** Reads a UTF-8 text file in the tool's folder. The path is relative to that folder. */
  readText(relativePath: string): Promise<string>;
  /**
   * Publishes a partial output while the step is still running, e.g. streamed
   * text. Each call replaces the previous partial output. The view sees it.
   */
  progress(partial: JsonObject): void;
  /**
   * Present only for the step named by the manifest's `followUp.step`, and
   * only while it runs for a follow-up.
   */
  followUp?: StepFollowUp;
}

/** What the follow-up step sees of the follow-up it runs for. */
export interface StepFollowUp {
  /** What the user typed for this message, trimmed. */
  instruction: string;
  /** This step's output in the version the panel shows now. */
  current: JsonObject;
  /** This step's first output: where the conversation starts. */
  original: JsonObject;
  /** The conversation so far, oldest first. */
  turns: StepFollowUpTurn[];
}

/** One completed follow-up message, as the step sees it. */
export type StepFollowUpTurn =
  | { kind: "answer"; instruction: string; text: string }
  /** `output` is the step's output in the version the revision made; `undone` once the user went back past it. */
  | { kind: "revision"; instruction: string; output: JsonObject; note: string | null; undone: boolean };

/**
 * What the follow-up step returns (and publishes as partials with
 * `context.progress`, in the same shape). Anything else fails the follow-up
 * with "step_failed". `answerFollowUp` produces it.
 */
export type FollowUpResult =
  /** An answer: it joins the conversation, the result stays. */
  | { kind: "answer"; text: string }
  /** A new version: `output` has the shape of the step's ordinary output. `note` says what changed. */
  | { kind: "revision"; output: JsonObject; note?: string | null };

export interface StepDefinition<I extends JsonObject = JsonObject, O extends JsonObject = JsonObject> {
  /** For error messages and logs. */
  name: string;
  run(input: I, context: StepContext): Promise<O> | O;
}

/** Identity helper so step files get type checking: `export default defineStep({...})`. */
export function defineStep<I extends JsonObject = JsonObject, O extends JsonObject = JsonObject>(
  definition: StepDefinition<I, O>,
): StepDefinition<I, O> {
  return definition;
}

// ───────────────────────────── pipeline state ─────────────────────────────

/** A step that was running when the run was cancelled ends as "error" with code "cancelled" and keeps its partial output. */
export type StepStatus = "pending" | "running" | "done" | "error";

export interface StepState {
  status: StepStatus;
  /** Partial while running, final when done. */
  output?: JsonObject;
  error?: ErrorInfo;
}

export type RunStatus = "running" | "done" | "error" | "cancelled";

/** The whole state of one pipeline run. This is what references resolve against. */
export interface PipelineState {
  runId: string;
  toolId: string;
  status: RunStatus;
  input: PipelineInput;
  params: JsonObject;
  /** Keyed by step id, main steps only. */
  steps: { [stepId: string]: StepState };
  error?: ErrorInfo;
}
