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

/** The tints a host offers for a tool's badge (`ToolIcon.color`). */
export type IconColor = "blue" | "green" | "purple" | "orange" | "red" | "pink" | "teal" | "yellow" | "gray";

/**
 * How hosts draw the tool in their lists: a symbol on a tinted badge.
 * Without `icon` a host shows its default badge (`wand.and.stars`, orange).
 */
export interface ToolIcon {
  /**
   * An SF Symbols name, e.g. "character.bubble". A host without SF Symbols
   * ignores it; a name the host does not know shows the default symbol.
   */
  symbol: string;
  /** The badge tint; "orange" when absent. */
  color?: IconColor;
}

/** What the view may ask the host to do. Payloads: see ViewToRuntimeMessage in view.ts. */
export type ActionName = "copy" | "replace-selection" | "insert-after-selection" | "open-url" | "close";

/**
 * How a follow-up works (`ToolManifest.followUp`):
 *
 *   "revise"   the instruction changes the result: the step runs again with
 *              it, its new output replaces the old one, and the steps after
 *              it run again
 *   "thread"   the instruction is a question about the result: the result
 *              stays, and questions and answers accumulate beside it
 */
export type FollowUpMode = "revise" | "thread";

/** Lets the user keep working on a finished result by typing an instruction. */
export interface FollowUpSpec {
  /** Id of a step in the main `steps` list (not one under `on`). It gets `context.followUp`. */
  step: string;
  mode: FollowUpMode;
  /** The hint in the input field. */
  placeholder?: LocalizedString;
}

/** One completed follow-up turn. */
export interface FollowUpTurn {
  /** What the user typed. */
  instruction: string;
  /** revise: the version of the step's output the turn produced; thread: the answer. */
  output: JsonObject;
}

export interface ToolManifest {
  api: typeof API_VERSION;
  /** Lower-case letters, digits and "-". Unique among installed tools. */
  id: string;
  name: LocalizedString;
  version: string;
  description?: LocalizedString;
  /** The badge hosts show for the tool. */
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
  mode: FollowUpMode;
  /** What the user typed for this turn, trimmed. */
  instruction: string;
  /**
   * This step's own earlier output the follow-up is about. revise: the
   * current version (the output being replaced); thread: the step's output
   * in the finished run (the result the questions are about).
   */
  previous: JsonObject;
  /**
   * Completed earlier turns of this conversation, oldest first. revise: each
   * instruction and the version it produced; thread: each question and its answer.
   */
  turns: FollowUpTurn[];
}

/**
 * The opening of the request a `revise` follow-up sends to the AI (see
 * `reviseRequest`). The whole request goes into one message whatever the
 * number of turns: models do worse when requirements are spread over many
 * turns, and tend to build on their own earlier attempts.
 */
export const REVISE_FRAME =
  "Revise your previous reply as requested below. Change only what the request calls for and keep everything else as it is. " +
  "Reply with the complete revised result, in exactly the same format as your previous reply, with no explanation or commentary.";

/**
 * The last user message of a `revise` follow-up, after the original prompt
 * and the current version (`previous.text`) as the assistant's reply:
 * `REVISE_FRAME`, the earlier instructions oldest first (the later one wins
 * where they conflict), then "Request: " and the instruction. `core/llm`
 * sends this; a step of a tool's own can send it too.
 */
export function reviseRequest(followUp: Pick<StepFollowUp, "instruction" | "turns">): string {
  const parts = [REVISE_FRAME];
  if (followUp.turns.length > 0) {
    const earlier = followUp.turns.map((turn, index) => `${index + 1}. ${turn.instruction}`).join("\n");
    parts.push(
      "Earlier requests, oldest first. They still apply, but where requests conflict the later one wins, " +
        `and the new request below wins over all of them:\n${earlier}`,
    );
  }
  parts.push(`Request: ${followUp.instruction}`);
  return parts.join("\n\n");
}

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
