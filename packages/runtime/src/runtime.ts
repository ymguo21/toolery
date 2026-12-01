/**
 * The pipeline runtime: runs the steps of a resolved tool, keeps the
 * pipeline state, pushes snapshots to the view and answers its messages.
 */

import {
  TooleryError,
  createCancelSource,
  type AiClient,
  type AiGateway,
  type CancelSource,
  type CancelToken,
  type ErrorInfo,
  type FollowUpPending,
  type FollowUpState,
  type FollowUpTurn,
  type FollowUpResult,
  type HostBridge,
  type HostSettings,
  type Json,
  type JsonObject,
  type PipelineInput,
  type PipelineState,
  type RuntimeToViewMessage,
  type StepContext,
  type StepDefinition,
  type StepFollowUp,
  type StepFollowUpTurn,
  type StepState,
  type ViewChannel,
  type ViewSnapshot,
  type ViewToolbar,
  type ViewToRuntimeMessage,
} from "@toolery/protocol";
import { cloneJson, describeType, hasOwn, isPlainObject, normalizeJson } from "./json.ts";
import { localize } from "./locale.ts";
import { parseViewMessage } from "./messages.ts";
import { resolveParams } from "./params.ts";
import { providerFor } from "./provider.ts";
import { resolveWith, type RefScope } from "./refs.ts";
import { Throttle } from "./throttle.ts";
import type { ResolvedStep, ResolvedTool } from "./tool.ts";
import { checkRelativePath } from "./validate.ts";

/**
 * Built-in steps by full name ("core/llm"). A key without the "core/" prefix
 * is accepted too, so tables keyed by short names also work.
 */
export type CoreStepTable = { readonly [name: string]: StepDefinition };

export const DEFAULT_SNAPSHOT_INTERVAL_MS = 40;

export interface RuntimeOptions {
  host: HostBridge;
  /** Gives each run the AiClient of the provider chosen for its tool (see `providerFor`). */
  ai: AiGateway;
  /** Built-in steps contributed by all packages, merged by the integrator. */
  coreSteps: CoreStepTable;
  /** Minimum time between two throttled messages to a view. Default 40 ms; 0 disables throttling. */
  snapshotIntervalMs?: number;
  /** Run id generator, for tests. Ids must be unique per runtime. */
  createRunId?: () => string;
}

export interface StartOptions {
  /** The panel showing this run. Without one the tool runs headless. */
  view?: ViewChannel;
  /** Parameter values that override the user's settings, as a view's `rerun` would. */
  params?: JsonObject;
}

/** One pipeline run. */
export interface Run {
  readonly runId: string;
  readonly toolId: string;
  /** A copy of the current state. */
  readonly state: PipelineState;
  /**
   * Resolves with the final state when this run ends: done, error or
   * cancelled. Never rejects. A run replaced by a view's `rerun` ends as
   * cancelled; follow `current` for its successor.
   */
  readonly done: Promise<PipelineState>;
  /** Stops the run. No effect once it has ended. */
  cancel(): void;
  /** The latest run started on the same view channel by `rerun`, or this run if there was none. */
  readonly current: Run;
  /**
   * Starts the pipeline again on the same view, exactly as the view's own
   * `rerun` message would. Acts on the current run of the chain and returns
   * the new run.
   *
   * The host calls this when the user changes a native parameter control.
   * `params` accumulate over reruns, and values of the wrong type or for
   * undeclared parameters are ignored with a warning, as for the view's
   * message. A run without a view channel is replaced the same way and the
   * new run is headless too. Works on a run that has ended, including one
   * that was cancelled. Throws TooleryError "bad_request" when `change` is not
   * shaped like a rerun message (text not a string, params not a JSON object).
   */
  rerun(change: { text?: string; params?: JsonObject }): Run;
  /**
   * Tells the view the user invoked one of the commands it declared. Unknown
   * or disabled ids are ignored with a warning. Acts on the view channel, so
   * it does not matter which run of the chain it is called on, nor whether
   * the run has ended. Without a view channel it only warns.
   */
  command(id: string): void;
  /**
   * The toolbar the view last declared on this channel, or null if it has not
   * declared one. It belongs to the view page, so it stays across reruns. A
   * copy: changing it changes nothing.
   */
  readonly toolbar: ViewToolbar | null;
  /**
   * Sends a follow-up instruction, exactly as the view's "follow-up" message
   * would. The follow-up step decides: an answer goes to `followUpState`; a
   * revision shows as a new run from its first partial on (follow `current`).
   * A follow-up still in flight is stopped. Acts on the view channel, so it
   * does not matter which run of the chain it is called on. Throws
   * TooleryError "bad_request" when the follow-up is refused: the tool
   * declares no `followUp`, no run of the chain has ended "done" since the
   * last rerun, or the instruction is empty after trimming.
   */
  followUp(instruction: string): void;
  /**
   * Goes back one version: the run of the previous version becomes current
   * again (its state, its run id), and the revision it undoes is marked
   * `undone` in the conversation. While a failed or stopped revision is
   * shown, goes back to the version it tried to revise instead. Throws
   * TooleryError "bad_request" while a follow-up is in flight, and when there
   * is nothing to go back to.
   */
  undoFollowUp(): void;
  /**
   * The follow-up state snapshots carry (`ViewSnapshot.followUp`), or null
   * when the tool declares no `followUp`. A copy.
   */
  readonly followUpState: FollowUpState | null;
}

export interface Runtime {
  /** Starts a run. Returns at once; steps run asynchronously. */
  start(tool: ResolvedTool, input: PipelineInput, options?: StartOptions): Run;
}

const FALLBACK_SETTINGS: HostSettings = {
  ai: { providers: [] },
  languages: { primary: "en", secondary: "en" },
  locale: "en",
  theme: "light",
  toolParams: {},
  toolProviders: {},
};

function clone<T>(value: T): T {
  return cloneJson(value as unknown as Json) as unknown as T;
}

function errorFor(error: unknown, stepId: string): ErrorInfo {
  if (error instanceof TooleryError) return { ...error.info, step: stepId };
  const message = error instanceof Error ? error.message : String(error);
  return { code: "step_failed", message: `Step "${stepId}" failed: ${message}`, step: stepId };
}

function cancelledError(): ErrorInfo {
  return { code: "cancelled", message: "Cancelled" };
}

/** Creates a runtime. One runtime can serve any number of tools and concurrent runs. */
export function createRuntime(options: RuntimeOptions): Runtime {
  const intervalMs = options.snapshotIntervalMs ?? DEFAULT_SNAPSHOT_INTERVAL_MS;
  let counter = 0;
  const nextRunId =
    options.createRunId ??
    ((): string => `run-${(++counter).toString(36)}-${Math.floor(Math.random() * 0x100000000).toString(36)}`);
  const env: Env = { ...options, intervalMs, nextRunId };
  return {
    start(tool, input, startOptions = {}) {
      const session = new Session(env, tool, startOptions.view, startOptions.params);
      return session.begin(input);
    },
  };
}

interface Env extends RuntimeOptions {
  intervalMs: number;
  nextRunId: () => string;
}

/** How many versions back `undoFollowUp` can go. */
export const MAX_UNDO = 5;

/** What a revision run is made of; kept on the run so `rerun({})` can repeat it. */
interface Revision {
  instruction: string;
  /** The version it revises. */
  base: RunImpl;
}

/** A follow-up in flight: the step running on the current version, and once it said "revision", the run that shows it. */
interface FollowUpJob {
  instruction: string;
  /** The version it builds on. */
  base: RunImpl;
  /** Its own, so that stopping it leaves the version and its `emit` handlers alone. */
  source: CancelSource;
  /** The run of a revision, opened at its first partial. */
  run: RunImpl | null;
  note: string | null;
}

/** One completed follow-up message. A revision keeps its output for the step, and the run id of its version. */
type Turn = { kind: "answer"; instruction: string; text: string } | { kind: "revision"; instruction: string; output: JsonObject; note: string | null; undone: boolean; runId: string };

type StepResult = { ok: true; output: JsonObject } | { ok: false; error: ErrorInfo };

function stepFailed(message: string, step: string): ErrorInfo {
  return { code: "step_failed", message, step };
}

/** The follow-up step's result as one of the two kinds, or why it is neither. */
function followUpResult(output: JsonObject): FollowUpResult | string {
  if (output.kind === "answer") return typeof output.text === "string" ? { kind: "answer", text: output.text } : 'an answer needs "text", a string';
  if (output.kind === "revision") {
    if (!isPlainObject(output.output)) return 'a revision needs "output", an object';
    const note = output.note ?? null;
    if (note !== null && typeof note !== "string") return 'a revision\'s "note" must be a string or null';
    return { kind: "revision", output: output.output as JsonObject, note };
  }
  return 'it must return { kind: "answer", text } or { kind: "revision", output, note? }';
}

/**
 * A view channel plus the chain of runs shown on it. Messages from the view
 * always go to the current run.
 */
class Session {
  current!: RunImpl;
  overrides: JsonObject;
  viewReady = false;
  /** The toolbar the view last declared, already checked, and its serialised form for comparison. */
  toolbar: ViewToolbar | null = null;
  private toolbarKey: string | null = null;
  private readonly snapshots: Throttle | null;

  // The follow-up conversation (tools with `followUp` only). In memory, for the life of the channel.
  private turns: Turn[] = [];
  private pending: FollowUpPending | null = null;
  /** Runs that ended done, oldest first: the current version last, and up to MAX_UNDO earlier ones. Empty: nothing to build on. */
  private versions: RunImpl[] = [];
  /** The follow-up step's first output, where the conversation starts. */
  private original: JsonObject = {};
  private job: FollowUpJob | null = null;
  /** What `followUpChanged` was last called with, without streamed text. */
  private followUpKey: string | null = null;

  readonly env: Env;
  readonly tool: ResolvedTool;
  readonly view: ViewChannel | undefined;

  constructor(env: Env, tool: ResolvedTool, view: ViewChannel | undefined, params: JsonObject | undefined) {
    this.env = env;
    this.tool = tool;
    this.view = view;
    this.overrides = params ? clone(params) : {};
    this.snapshots = view ? new Throttle(env.host.timers, env.intervalMs, () => this.sendSnapshot()) : null;
  }

  /**
   * Starts the first run, then listens to the view. The channel delivers the
   * messages it held back as soon as the receiver is registered, so a view
   * that was quicker than the runtime ("ready", "commands") finds a run.
   */
  begin(input: PipelineInput): RunImpl {
    this.current = new RunImpl(this, input);
    this.notifyFollowUp();
    this.current.begin();
    this.view?.onMessage((raw) => {
      try {
        this.receive(raw);
      } catch (error) {
        this.warn(`Error while handling a view message: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
    return this.current;
  }

  warn(message: string, data?: Json): void {
    try {
      this.env.host.log("warn", `[${this.tool.id}] ${message}`, data);
    } catch {
      // Logging must never break the runtime.
    }
  }

  post(message: RuntimeToViewMessage): void {
    if (!this.view) return;
    try {
      this.view.post(message);
    } catch (error) {
      this.warn(`Posting to the view failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The current run's state changed. Urgent changes skip the throttle. */
  changed(run: RunImpl, urgent: boolean): void {
    if (run !== this.current || !this.viewReady || !this.snapshots) return;
    this.snapshots.request(urgent);
  }

  private sendSnapshot(): void {
    this.post({ type: "snapshot", snapshot: this.current.snapshot() });
  }

  /** True when the panel draws the toolbar natively. Read on every snapshot; a throwing getter counts as false. */
  nativeToolbar(): boolean {
    try {
      return this.view?.nativeToolbar === true;
    } catch {
      return false;
    }
  }

  private context(): { runId: string; toolId: string } {
    return { runId: this.current.runId, toolId: this.tool.id };
  }

  private receive(raw: unknown): void {
    const parsed = parseViewMessage(raw, { declaredParams: Object.keys(this.tool.params) });
    if (!parsed.ok) {
      this.warn(`Ignoring malformed view message: ${parsed.reason}`);
      // A request the view is waiting on must still be answered, or its promise never settles.
      const requestId = isPlainObject(raw) && typeof raw.requestId === "string" && raw.requestId !== "" ? raw.requestId : null;
      if (requestId !== null) {
        this.post({ type: "result", requestId, ok: false, error: { code: "bad_request", message: `Malformed view message: ${parsed.reason}` } });
      }
      return;
    }
    const message: ViewToRuntimeMessage = parsed.message;
    if (parsed.warnings.length > 0) this.warn(`Repaired "${message.type}" view message: ${parsed.warnings.join("; ")}`);
    const run = this.current;
    switch (message.type) {
      case "ready":
        this.viewReady = true;
        this.snapshots?.request(true);
        break;
      case "emit":
        void run.handleEmit(message.requestId, message.event, message.payload);
        break;
      case "action":
        run.handleAction(message.requestId, message.action, message.payload);
        break;
      case "image":
        run.handleImage(message.requestId, message.image, message.maxEdge);
        break;
      case "rerun":
        this.rerun(message.text, message.params);
        break;
      case "cancel":
        run.cancel();
        break;
      case "follow-up": {
        const problem = this.followUp(message.instruction);
        if (problem) this.warn(`Ignoring follow-up: ${problem}`);
        break;
      }
      case "resize":
        try {
          this.env.host.viewResized?.(message.height, { runId: run.runId, toolId: this.tool.id });
        } catch (error) {
          this.warn(`viewResized failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        break;
      case "commands":
        this.declareToolbar({ commands: message.commands, params: message.params ?? [] });
        break;
    }
  }

  /** Keeps a checked toolbar and tells the host, unless it equals the last one. */
  private declareToolbar(toolbar: ViewToolbar): void {
    const key = JSON.stringify(toolbar);
    if (key === this.toolbarKey) return;
    this.toolbarKey = key;
    this.toolbar = toolbar;
    try {
      this.env.host.viewCommandsChanged?.(clone(toolbar), this.context());
    } catch (error) {
      this.warn(`viewCommandsChanged failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Sends a command the host says the user invoked, if the view declared it and it is enabled. */
  command(id: unknown): void {
    const shown = typeof id === "string" ? `"${id}"` : describeType(id);
    if (!this.view) {
      this.warn(`Ignoring command ${shown}: the run has no view`);
      return;
    }
    const command = typeof id === "string" ? this.toolbar?.commands.find((c) => c.id === id) : undefined;
    if (!command) {
      this.warn(`Ignoring command ${shown}: the view has not declared it`);
      return;
    }
    if (command.enabled === false) {
      this.warn(`Ignoring command ${shown}: the view declared it disabled`);
      return;
    }
    this.post({ type: "command", id: command.id });
  }

  /** A rerun asked for by the host. Checked like the view's message; malformed requests throw. */
  rerunFromHost(change: unknown): RunImpl {
    const parsed = parseViewMessage(isPlainObject(change) ? { ...change, type: "rerun" } : change);
    if (!parsed.ok || parsed.message.type !== "rerun") {
      throw new TooleryError({ code: "bad_request", message: `Malformed rerun: ${parsed.ok ? "not a rerun" : parsed.reason.replace(/^"rerun" message: /, "")}` });
    }
    this.rerun(parsed.message.text, parsed.message.params);
    return this.current;
  }

  private rerun(text: string | undefined, params: JsonObject | undefined): void {
    const previous = this.current;
    // Retrying a revision that failed or was stopped (or is still going) repeats it.
    if (text === undefined && params === undefined && previous.revision && previous !== this.versions.at(-1)) {
      this.followUp(previous.revision.instruction);
      return;
    }
    let input = previous.input;
    if (text !== undefined) {
      if (input.kind === "text") {
        // Edited text no longer comes from the screenshot: its OCR geometry and image are dropped.
        const { ocr: _ocr, image: _image, ...rest } = input;
        input = { ...rest, text };
      } else {
        this.warn("Ignoring rerun text: the input is an image");
      }
    }
    if (params) this.overrides = { ...this.overrides, ...clone(params) };
    // The result the conversation was about is being regenerated.
    this.clearConversation();
    const next = new RunImpl(this, input);
    this.current = next;
    previous.cancel();
    next.begin();
    this.notifyFollowUp();
  }

  // ───────────── follow-up ─────────────

  /** Starts a follow-up. Returns why it was refused, or null when it was accepted. */
  followUp(raw: unknown): string | null {
    const spec = this.tool.followUp;
    if (!spec) return `tool "${this.tool.id}" declares no followUp`;
    if (typeof raw !== "string") return `the instruction is ${describeType(raw)}, not a string`;
    const instruction = raw.trim();
    if (instruction === "") return "the instruction is empty";
    const version = this.versions.at(-1);
    if (!version) return "there is no finished result to build on yet";
    this.stopFollowUp(null, false);
    // A failed or stopped revision gives way to the version the follow-up builds on.
    if (this.current !== version) this.show(version);
    const job: FollowUpJob = { instruction, base: version, source: createCancelSource(), run: null, note: null };
    this.job = job;
    this.pending = { instruction, status: "running", kind: null };
    this.changed(version, true);
    this.notifyFollowUp();
    const followUp: StepFollowUp = { instruction, current: version.outputOf(spec.step) ?? {}, original: clone(this.original), turns: this.stepTurns() };
    void version.runFollowUp(job.source.token, followUp, (partial) => this.followUpProgress(job, partial)).then((result) => this.followUpDone(job, result));
    return null;
  }

  /** A partial of the follow-up step: a growing answer, or a revision (which opens its run at the first one). */
  private followUpProgress(job: FollowUpJob, partial: JsonObject): void {
    if (this.job !== job || !this.pending) return;
    if (partial.kind === "revision" && isPlainObject(partial.output)) {
      if (!job.run) this.openRevision(job);
      job.run?.revisionProgress(partial.output as JsonObject);
    } else if (partial.kind === "answer" && typeof partial.text === "string" && !job.run) {
      const known = this.pending.kind === "answer";
      this.pending = { instruction: job.instruction, status: "running", kind: "answer", text: partial.text };
      this.changed(job.base, !known);
      if (!known) this.notifyFollowUp();
    }
  }

  /** Shows a revision as a new run: the version's earlier steps done, the follow-up step running, the later steps pending. */
  private openRevision(job: FollowUpJob): void {
    const run = new RunImpl(this, job.base.input, { instruction: job.instruction, base: job.base });
    job.run = run;
    this.pending = { instruction: job.instruction, status: "running", kind: "revision" };
    // The version it replaces stays as it is (not cancelled): undo may bring it back.
    this.current = run;
    run.begin();
    this.notifyFollowUp();
  }

  private followUpDone(job: FollowUpJob, result: StepResult): void {
    if (this.job !== job) return;
    const step = this.tool.followUp?.step ?? "";
    let outcome: FollowUpResult | ErrorInfo;
    if (!result.ok) outcome = result.error;
    else {
      const checked = followUpResult(result.output);
      outcome = typeof checked === "string" ? stepFailed(`Step "${step}" returned a follow-up result of the wrong shape: ${checked}`, step) : checked;
    }
    if ("kind" in outcome && outcome.kind === "revision") {
      if (!job.run) this.openRevision(job);
      job.note = outcome.note ?? null;
      // The run continues with the steps after; `runFinished` records the turn.
      job.run?.revisionDone(outcome.output);
      return;
    }
    if (job.run) {
      // `runFinished` keeps the error as the pending message.
      job.run.revisionFailed("kind" in outcome ? stepFailed(`Step "${step}" published a revision, then answered`, step) : outcome);
      return;
    }
    this.job = null;
    if ("kind" in outcome) {
      this.turns.push({ kind: "answer", instruction: job.instruction, text: outcome.text });
      this.pending = null;
    } else {
      const text = this.pending?.text;
      this.pending = { instruction: job.instruction, status: "error", kind: this.pending?.kind ?? null, ...(text !== undefined ? { text } : {}), error: outcome };
    }
    this.changed(this.current, true);
    this.notifyFollowUp();
  }

  /**
   * Stops the follow-up in flight, if `run` (any run when null) is the
   * version it builds on or its revision run. `record`: keep it as a stopped
   * pending message, as a stop by the user does. Returns whether there was
   * one to stop.
   */
  stopFollowUp(run: RunImpl | null, record: boolean): boolean {
    const job = this.job;
    if (!job || (run !== null && job.base !== run && job.run !== run)) return false;
    this.job = null;
    job.source.cancel();
    if (job.run) {
      // Ends "cancelled"; `runFinished` keeps it as the pending error.
      job.run.abort();
    } else if (record) {
      const text = this.pending?.text;
      this.pending = { instruction: job.instruction, status: "error", kind: this.pending?.kind ?? null, ...(text !== undefined ? { text } : {}), error: cancelledError() };
      this.changed(this.current, true);
      this.notifyFollowUp();
    }
    return true;
  }

  /** Goes back one version. Returns why it was refused, or null. */
  undoFollowUp(): string | null {
    if (!this.tool.followUp) return `tool "${this.tool.id}" declares no followUp`;
    if (this.job) return "a follow-up is in progress";
    const last = this.versions.at(-1);
    if (!last) return "there is nothing to undo";
    this.pending = null;
    if (this.current !== last) {
      // A failed or stopped revision: back to the version it tried to revise.
      this.show(last);
    } else {
      const previous = this.versions[this.versions.length - 2];
      if (!previous) return "there is nothing to undo";
      this.versions.pop();
      for (const turn of this.turns) if (turn.kind === "revision" && turn.runId === last.runId) turn.undone = true;
      this.show(previous);
    }
    this.notifyFollowUp();
    return null;
  }

  /** Makes a version that ended done the panel's run again, with a snapshot at once. */
  private show(run: RunImpl): void {
    this.current = run;
    this.changed(run, true);
  }

  private clearConversation(): void {
    this.stopFollowUp(null, false);
    this.turns = [];
    this.pending = null;
    this.versions = [];
    this.original = {};
  }

  /** A run of this channel ended. Called before its final snapshot goes out. */
  runFinished(run: RunImpl, status: "done" | "error" | "cancelled"): void {
    const spec = this.tool.followUp;
    if (!spec || run !== this.current) return;
    const revision = run.revision;
    if (!revision) {
      if (status === "done") {
        this.versions = [run];
        this.original = run.outputOf(spec.step) ?? {};
      }
    } else {
      const job = this.job?.run === run ? this.job : null;
      if (job) this.job = null;
      if (status === "done") {
        this.versions.push(run);
        if (this.versions.length > MAX_UNDO + 1) this.versions.shift();
        const output = run.outputOf(spec.step) ?? {};
        this.turns.push({ kind: "revision", instruction: revision.instruction, output, note: job?.note ?? null, undone: false, runId: run.runId });
        this.pending = null;
      } else {
        this.pending = { instruction: revision.instruction, status: "error", kind: "revision", error: run.error ?? cancelledError() };
      }
    }
    this.notifyFollowUp();
  }

  /** The conversation as the follow-up step sees it. */
  private stepTurns(): StepFollowUpTurn[] {
    return this.turns.map((turn): StepFollowUpTurn =>
      turn.kind === "answer"
        ? { kind: "answer", instruction: turn.instruction, text: turn.text }
        : { kind: "revision", instruction: turn.instruction, output: clone(turn.output), note: turn.note, undone: turn.undone },
    );
  }

  /** How many times undo is possible now: one per earlier version, and one more for a failed or stopped revision shown. */
  private undoable(): number {
    const last = this.versions.at(-1);
    if (!last) return 0;
    const failedShown = !this.job && this.current !== last && this.current.revision !== null;
    return this.versions.length - 1 + (failedShown ? 1 : 0);
  }

  /** The conversation as snapshots carry it, or null for a tool without `followUp`. A copy. */
  followUpState(): FollowUpState | null {
    const spec = this.tool.followUp;
    if (!spec) return null;
    const turns = this.turns.map((turn): FollowUpTurn =>
      turn.kind === "answer"
        ? { kind: "answer", instruction: turn.instruction, text: turn.text }
        : { kind: "revision", instruction: turn.instruction, note: turn.note, ...(turn.undone ? { undone: true } : {}) },
    );
    return {
      placeholder: spec.placeholder === undefined ? null : localize(spec.placeholder, this.current.locale),
      available: this.versions.length > 0,
      turns,
      pending: this.pending ? clone(this.pending) : null,
      undoable: this.undoable(),
    };
  }

  /** Tells the host when the state changed in a way its input field cares about (not for streamed output). */
  private notifyFollowUp(): void {
    const state = this.followUpState();
    if (!state) return;
    const key = JSON.stringify({ ...state, pending: state.pending ? { ...state.pending, text: undefined } : null });
    if (key === this.followUpKey) return;
    this.followUpKey = key;
    try {
      this.env.host.followUpChanged?.(state, this.context());
    } catch (error) {
      this.warn(`followUpChanged failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

class RunImpl implements Run {
  readonly runId: string;
  readonly toolId: string;
  readonly input: PipelineInput;
  readonly done: Promise<PipelineState>;
  private readonly settings: HostSettings;
  /** Bound to the provider chosen for the tool when the run started. */
  private readonly ai: AiClient;
  private readonly params: JsonObject;
  private readonly live: PipelineState;
  private readonly source: CancelSource = createCancelSource();
  private readonly loaded = new Map<string, Promise<StepDefinition>>();
  private resolveDone!: (state: PipelineState) => void;
  /** True once the run has ended. */
  finished = false;
  private settingsError: ErrorInfo | null = null;
  private inputProblem: string | null = null;
  /** Main steps before this index are carried over from the version a revision revises, not run. */
  private readonly carried: number;

  private readonly session: Session;
  /** Set when this run shows a revision: the follow-up step's output comes from the follow-up, not from running it. */
  readonly revision: Revision | null;

  constructor(session: Session, input: PipelineInput, revision?: Revision) {
    this.session = session;
    this.revision = revision ?? null;
    const turn = revision;
    const { env, tool } = session;
    this.runId = env.nextRunId();
    this.toolId = tool.id;
    const normalizedInput = normalizeJson(input);
    this.input = normalizedInput.ok ? (normalizedInput.value as unknown as PipelineInput) : input;
    if (!normalizedInput.ok) this.inputProblem = normalizedInput.reason;
    this.done = new Promise((resolve) => (this.resolveDone = resolve));
    let settings = FALLBACK_SETTINGS;
    try {
      settings = env.host.settings();
    } catch (error) {
      this.settingsError = { ...TooleryError.from(error).info };
    }
    this.settings = settings;
    this.ai = env.ai.client(providerFor(settings, tool.id));
    const userParams = hasOwn(settings.toolParams ?? {}, tool.id) ? settings.toolParams[tool.id] : undefined;
    // A revision runs with the input and parameters of the version it revises.
    this.params = turn
      ? clone(turn.base.params)
      : resolveParams(
          tool.params,
          [
            { origin: "settings", values: userParams },
            { origin: "view", values: session.overrides },
          ],
          (message, data) => session.warn(message, data),
        );
    this.carried = turn ? Math.max(0, tool.steps.findIndex((step) => step.id === tool.followUp?.step)) : 0;
    const steps: { [id: string]: StepState } = {};
    tool.steps.forEach((step, index) => {
      const earlier = index < this.carried ? turn?.base.live.steps[step.id]?.output : undefined;
      steps[step.id] = earlier ? { status: "done", output: clone(earlier) } : { status: turn && index === this.carried ? "running" : "pending" };
    });
    this.live = { runId: this.runId, toolId: tool.id, status: "running", input: this.input, params: this.params, steps };
  }

  get current(): Run {
    return this.session.current;
  }

  get toolbar(): ViewToolbar | null {
    return this.session.toolbar ? clone(this.session.toolbar) : null;
  }

  rerun(change: { text?: string; params?: JsonObject }): Run {
    return this.session.rerunFromHost(change);
  }

  command(id: string): void {
    this.session.command(id);
  }

  followUp(instruction: string): void {
    const problem = this.session.followUp(instruction);
    if (problem) throw new TooleryError({ code: "bad_request", message: `Follow-up refused: ${problem}` });
  }

  undoFollowUp(): void {
    const problem = this.session.undoFollowUp();
    if (problem) throw new TooleryError({ code: "bad_request", message: `Undo refused: ${problem}` });
  }

  get followUpState(): FollowUpState | null {
    return this.session.followUpState();
  }

  get state(): PipelineState {
    return clone(this.live);
  }

  /** The interface language of this run's settings. */
  get locale(): string {
    return this.settings.locale;
  }

  /** The run's error, once it has ended in one. */
  get error(): ErrorInfo | undefined {
    return this.live.error ? clone(this.live.error) : undefined;
  }

  /** A copy of a main step's output, if it has one. */
  outputOf(stepId: string): JsonObject | undefined {
    const output = this.live.steps[stepId]?.output;
    return output ? clone(output) : undefined;
  }

  begin(): void {
    this.session.changed(this, true);
    if (this.revision) {
      // The follow-up step's output arrives through `revisionProgress` and `revisionDone`.
      if (this.settingsError) this.finish("error", this.settingsError);
      return;
    }
    if (this.settingsError) {
      this.finish("error", this.settingsError);
      return;
    }
    const input = this.input as unknown;
    const kind = isPlainObject(input) ? input.kind : undefined;
    const malformed =
      this.inputProblem !== null ||
      (kind === "text" && typeof (input as { text?: unknown }).text !== "string") ||
      (kind === "image" && !isPlainObject((input as { image?: unknown }).image));
    if (malformed) {
      this.finish("error", { code: "unsupported_input", message: `Input is not a well-formed PipelineInput${this.inputProblem ? `: ${this.inputProblem}` : ""}` });
      return;
    }
    if (kind !== "text" && kind !== "image") {
      this.finish("error", { code: "unsupported_input", message: `Input is not a PipelineInput (kind ${JSON.stringify(kind) ?? describeType(kind)})` });
      return;
    }
    if (!this.session.tool.input.includes(kind)) {
      this.finish("error", {
        code: "unsupported_input",
        message: `Tool "${this.toolId}" accepts ${this.session.tool.input.join(", ")} input, not ${kind}`,
      });
      return;
    }
    void Promise.resolve().then(() => this.execute());
  }

  cancel(): void {
    // A follow-up building on this run, or shown by it, stops with it.
    const stopped = this.session.stopFollowUp(this, true);
    if (this.finished) {
      // On a finished run, a stop with a follow-up in flight means "stop the follow-up":
      // the run's own source (and with it every later `emit` handler) stays usable.
      if (!stopped) this.source.cancel();
      return;
    }
    this.abort();
  }

  /** Ends the run as cancelled, without touching the follow-up. */
  abort(): void {
    if (this.finished) return;
    this.source.cancel();
    this.finish("cancelled", cancelledError());
  }

  /** The step index whose output a revision provides. */
  private get followUpIndex(): number {
    return this.carried;
  }

  /** A partial output of the follow-up step of a revision. */
  revisionProgress(output: JsonObject): void {
    const id = this.session.tool.steps[this.followUpIndex]?.id;
    if (this.finished || !id || this.live.steps[id]?.status !== "running") return;
    this.live.steps[id] = { status: "running", output: clone(output) };
    this.session.changed(this, false);
  }

  /** The follow-up step of a revision returned its output: the steps after it run now. */
  revisionDone(output: JsonObject): void {
    const id = this.session.tool.steps[this.followUpIndex]?.id;
    if (this.finished || !id) return;
    this.live.steps[id] = { status: "done", output: clone(output) };
    this.session.changed(this, true);
    void Promise.resolve().then(() => this.execute(this.followUpIndex + 1));
  }

  /** The follow-up step of a revision failed. */
  revisionFailed(error: ErrorInfo): void {
    const id = this.session.tool.steps[this.followUpIndex]?.id;
    if (this.finished || !id) return;
    const info: ErrorInfo = { ...error, step: id };
    const partial = this.live.steps[id]?.output;
    this.live.steps[id] = { status: "error", error: info, ...(partial ? { output: partial } : {}) };
    this.finish("error", info);
  }

  /** What `$settings.…` references resolve against. */
  private refSettings(): JsonObject {
    return { locale: this.settings.locale, languages: { ...this.settings.languages }, theme: this.settings.theme };
  }

  snapshot(): ViewSnapshot {
    const tool = this.session.tool;
    const steps: RefScope["steps"] = {};
    for (const [id, step] of Object.entries(this.live.steps)) if (step.output) steps[id] = step.output;
    const followUp = this.session.followUpState();
    return {
      props: resolveWith(tool.view.with, { input: this.input, params: this.params, steps, settings: this.refSettings() }, "lenient"),
      state: clone(this.live),
      tool: { id: tool.id, name: localize(tool.name, this.settings.locale), actions: [...tool.actions], params: clone(tool.params) },
      theme: this.settings.theme,
      locale: this.settings.locale,
      nativeToolbar: this.session.nativeToolbar(),
      ...(followUp ? { followUp } : {}),
    };
  }

  // ───────────── main pipeline ─────────────

  private async execute(from = 0): Promise<void> {
    try {
      for (const [index, step] of this.session.tool.steps.entries()) {
        if (this.finished) return;
        if (index < from) continue;
        const ok = await this.runMainStep(step);
        if (!ok) return;
      }
      this.finish("done");
    } catch (error) {
      // Only reachable through a bug in the runtime itself.
      this.finish("error", { ...TooleryError.from(error).info });
    }
  }

  private async runMainStep(step: ResolvedStep): Promise<boolean> {
    const stepState: StepState = { status: "running" };
    this.live.steps[step.id] = stepState;
    this.session.changed(this, true);
    let active = true;
    const context = this.context(step, this.source.token, (partial) => {
      if (!active || this.finished) return;
      stepState.output = partial;
      this.session.changed(this, false);
    });
    try {
      const definition = await this.loadStep(step);
      if (this.finished) return false;
      const input = resolveWith(step.with, { input: this.input, params: this.params, steps: this.finalOutputs(), settings: this.refSettings() }, "strict");
      const output = this.checkOutput(step, definition, await definition.run(input, context));
      active = false;
      if (this.finished) return false;
      this.live.steps[step.id] = { status: "done", output };
      this.session.changed(this, true);
      return true;
    } catch (error) {
      active = false;
      if (this.finished) return false;
      const info = errorFor(error, step.id);
      const failed: StepState = { status: "error", error: info };
      if (stepState.output) failed.output = stepState.output;
      this.live.steps[step.id] = failed;
      this.finish("error", info);
      return false;
    }
  }

  private finish(status: "done" | "error" | "cancelled", error?: ErrorInfo): void {
    if (this.finished) return;
    this.finished = true;
    this.live.status = status;
    if (error) this.live.error = error;
    if (status === "cancelled") {
      for (const [id, step] of Object.entries(this.live.steps)) {
        if (step.status === "running") this.live.steps[id] = { ...step, status: "error", error: { ...cancelledError(), step: id } };
      }
    }
    this.session.runFinished(this, status);
    this.session.changed(this, true);
    const context = { runId: this.runId, toolId: this.toolId };
    if (status === "error" && error) {
      try {
        this.session.env.host.log("error", `[${this.toolId}] run ${this.runId} failed: ${error.message}`, error as unknown as Json);
        if (!this.session.view) this.session.env.host.reportError?.(error, context);
      } catch {
        // The host failing to log must not leave `done` unresolved.
      }
    }
    this.resolveDone(clone(this.live));
  }

  /** Outputs of main steps that have finished; with `before`, only of the steps listed before that one. */
  private finalOutputs(before?: string): RefScope["steps"] {
    const ids = this.session.tool.steps.map((step) => step.id);
    const end = before === undefined ? ids.length : ids.indexOf(before);
    const steps: RefScope["steps"] = {};
    for (const [id, step] of Object.entries(this.live.steps)) {
      if (step.status === "done" && step.output && ids.indexOf(id) < end) steps[id] = step.output;
    }
    return steps;
  }

  /**
   * Runs the follow-up step once more on this finished run: its `with`
   * resolved as in the main run, `context.followUp` set, its own cancel
   * token. Leaves the pipeline state alone. Never rejects.
   */
  async runFollowUp(token: CancelToken, followUp: StepFollowUp, onProgress: (partial: JsonObject) => void): Promise<StepResult> {
    const tool = this.session.tool;
    const step = tool.steps.find((candidate) => candidate.id === tool.followUp?.step);
    if (!step) return { ok: false, error: { code: "step_not_found", message: "The follow-up step is not in the pipeline" } };
    try {
      const definition = await this.loadStep(step);
      token.throwIfCancelled();
      const input = resolveWith(
        step.with,
        { input: this.input, params: this.params, steps: this.finalOutputs(step.id), settings: this.refSettings() },
        "strict",
      );
      const context = this.context(step, token, onProgress, followUp);
      const output = this.checkOutput(step, definition, await definition.run(input, context));
      token.throwIfCancelled();
      return { ok: true, output };
    } catch (error) {
      return { ok: false, error: token.cancelled ? cancelledError() : errorFor(error, step.id) };
    }
  }

  private checkOutput(step: ResolvedStep, definition: StepDefinition, output: unknown): JsonObject {
    const name = typeof definition.name === "string" ? definition.name : step.use;
    if (!isPlainObject(output)) {
      throw new TooleryError({ code: "step_failed", message: `Step "${step.id}" (${name}) returned ${describeType(output)}, not an object`, step: step.id });
    }
    const normalized = normalizeJson(output);
    if (!normalized.ok) {
      throw new TooleryError({ code: "step_failed", message: `Step "${step.id}" (${name}) returned a value JSON cannot carry: ${normalized.reason}`, step: step.id });
    }
    return normalized.value as JsonObject;
  }

  private loadStep(step: ResolvedStep): Promise<StepDefinition> {
    let promise = this.loaded.get(step.use);
    if (!promise) {
      promise = this.loadStepUncached(step);
      this.loaded.set(step.use, promise);
      promise.catch(() => this.loaded.delete(step.use));
    }
    return promise;
  }

  private async loadStepUncached(step: ResolvedStep): Promise<StepDefinition> {
    const { coreSteps, host } = this.session.env;
    let definition: unknown;
    if (step.use.startsWith("core/")) {
      const short = step.use.slice("core/".length);
      definition = hasOwn(coreSteps, step.use) ? coreSteps[step.use] : hasOwn(coreSteps, short) ? coreSteps[short] : undefined;
      if (definition === undefined) {
        throw new TooleryError({ code: "step_not_found", message: `No built-in step "${step.use}"`, step: step.id });
      }
    } else {
      try {
        definition = await host.loadStep(this.session.tool.folder, step.use);
      } catch (error) {
        if (error instanceof TooleryError) throw error;
        throw new TooleryError({
          code: "step_not_found",
          message: `Could not load step "${step.use}": ${error instanceof Error ? error.message : String(error)}`,
          step: step.id,
        });
      }
    }
    if (!isPlainObject(definition) && (typeof definition !== "object" || definition === null)) definition = undefined;
    if (!definition || typeof (definition as { run?: unknown }).run !== "function") {
      throw new TooleryError({ code: "step_not_found", message: `"${step.use}" is not a step definition (no run function)`, step: step.id });
    }
    return definition as StepDefinition;
  }

  private context(step: ResolvedStep, cancel: CancelToken, onProgress: (partial: JsonObject) => void, followUp?: StepFollowUp): StepContext {
    const { host } = this.session.env;
    const prefix = `[${this.toolId}/${step.id}]`;
    return {
      ...(followUp ? { followUp: clone(followUp) } : {}),
      host: {
        ai: this.ai,
        log: (level, message, data) => {
          try {
            host.log(level, `${prefix} ${message}`, data);
          } catch {
            // ignore
          }
        },
        now: () => host.timers.now(),
      },
      cancel,
      params: clone(this.params),
      input: clone(this.input),
      settings: { languages: clone(this.settings.languages), locale: this.settings.locale },
      readText: async (relativePath) => {
        if (typeof relativePath !== "string") throw new TooleryError({ code: "bad_request", message: "readText needs a path string", step: step.id });
        const problem = checkRelativePath(relativePath.startsWith("./") ? relativePath : `./${relativePath}`);
        if (problem) throw new TooleryError({ code: "permission_denied", message: `readText("${relativePath}"): path ${problem}`, step: step.id });
        return host.readText(this.session.tool.folder, relativePath);
      },
      progress: (partial) => {
        if (cancel.cancelled) return;
        const normalized = isPlainObject(partial) ? normalizeJson(partial) : ({ ok: false, reason: `progress got ${describeType(partial)}` } as const);
        if (!normalized.ok) {
          this.session.warn(`${prefix} ignoring progress: ${normalized.reason}`);
          return;
        }
        onProgress(normalized.value as JsonObject);
      },
    };
  }

  // ───────────── view requests ─────────────

  async handleEmit(requestId: string, event: string, payload: JsonObject): Promise<void> {
    const tool = this.session.tool;
    if (!hasOwn(tool.on, event)) {
      const events = Object.keys(tool.on);
      this.session.post({
        type: "result",
        requestId,
        ok: false,
        error: { code: "step_not_found", message: `Tool "${tool.id}" has no handler "${event}" (available: ${events.length ? events.join(", ") : "(none)"})` },
      });
      return;
    }
    const steps = tool.on[event]!;
    const source = createCancelSource(this.source.token);
    const outputs: { [id: string]: JsonObject } = {};
    let latest: JsonObject | null = null;
    let settled = false;
    const progress = new Throttle(this.session.env.host.timers, this.session.env.intervalMs, () => {
      if (latest && !settled) this.session.post({ type: "progress", requestId, partial: clone(latest) });
    });
    // Exactly one result per request; a cancel answers at once, whatever the step does later.
    const answer = (message: RuntimeToViewMessage): void => {
      if (settled) return;
      settled = true;
      progress.cancel();
      this.session.post(message);
    };
    const stopListening = source.token.onCancel(() => answer({ type: "result", requestId, ok: false, error: cancelledError() }));
    let last: JsonObject | null = null;
    let currentStep: ResolvedStep | undefined;
    try {
      for (const step of steps) {
        source.token.throwIfCancelled();
        currentStep = step;
        let active = true;
        const context = this.context(step, source.token, (partial) => {
          if (!active || settled) return;
          latest = partial;
          progress.request(false);
        });
        try {
          const definition = await this.loadStep(step);
          source.token.throwIfCancelled();
          const input = resolveWith(
            step.with,
            { input: this.input, params: this.params, steps: { ...this.finalOutputs(), ...outputs }, event: payload, settings: this.refSettings() },
            "strict",
          );
          const output = this.checkOutput(step, definition, await definition.run(input, context));
          source.token.throwIfCancelled();
          outputs[step.id] = output;
          last = output;
        } finally {
          active = false;
          progress.cancel();
          latest = null;
        }
      }
      answer({ type: "result", requestId, ok: true, value: last });
    } catch (error) {
      const info: ErrorInfo = source.token.cancelled
        ? cancelledError()
        : currentStep
          ? errorFor(error, currentStep.id)
          : { ...TooleryError.from(error).info };
      answer({ type: "result", requestId, ok: false, error: info });
    } finally {
      stopListening();
    }
  }

  handleAction(requestId: string, action: string, payload: JsonObject): void {
    const tool = this.session.tool;
    if (!(tool.actions as string[]).includes(action)) {
      this.session.post({
        type: "result",
        requestId,
        ok: false,
        error: { code: "permission_denied", message: `Tool "${tool.id}" does not allow the action "${action}"` },
      });
      return;
    }
    const context = { runId: this.runId, toolId: this.toolId };
    this.reply(requestId, () => this.session.env.host.performAction(action as never, clone(payload), context));
  }

  handleImage(requestId: string, image: { id: string; mime: string; width: number; height: number }, maxEdge: number | undefined): void {
    this.reply(requestId, async () => {
      const data = await this.session.env.host.images.getData(image, maxEdge === undefined ? undefined : { maxEdge });
      return { url: `data:${data.mime};base64,${data.base64}` };
    });
  }

  /** Runs `work` and answers the request with its value or error. */
  private reply(requestId: string, work: () => Promise<unknown>): void {
    Promise.resolve()
      .then(work)
      .then(
        (value) => {
          const normalized = normalizeJson(value === undefined ? null : value);
          if (normalized.ok) this.session.post({ type: "result", requestId, ok: true, value: normalized.value });
          else this.session.post({ type: "result", requestId, ok: false, error: { code: "unknown", message: `Result is not JSON: ${normalized.reason}` } });
        },
        (error: unknown) => this.session.post({ type: "result", requestId, ok: false, error: { ...TooleryError.from(error).info } }),
      );
  }
}
