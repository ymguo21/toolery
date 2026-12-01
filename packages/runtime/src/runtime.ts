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
   * would. In "revise" mode this starts a new run (follow `current`); in
   * "thread" mode the answer goes to `followUpState`. Acts on the view
   * channel, so it does not matter which run of the chain it is called on.
   * Throws TooleryError "bad_request" when the follow-up is refused: the tool
   * declares no `followUp`, no run of the chain has ended "done" since the
   * last rerun, or the instruction is empty after trimming.
   */
  followUp(instruction: string): void;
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

/** What a revise run is made from; kept on the run so `rerun({})` can repeat it. */
interface ReviseTurn {
  instruction: string;
  /** The run whose result the turn revises: the last run of the conversation that ended done. */
  base: RunImpl;
  /** The completed turns when this turn started. */
  before: FollowUpTurn[];
}

/** A thread answer in flight. */
interface ThreadAnswer {
  instruction: string;
  /** The finished run the question is about. */
  run: RunImpl;
  /** Its own, so that stopping one answer leaves the run and later answers alone. */
  source: CancelSource;
}

type AnswerResult = { ok: true; output: JsonObject } | { ok: false; error: ErrorInfo };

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
  private turns: FollowUpTurn[] = [];
  private pending: FollowUpPending | null = null;
  /** The last run of the conversation that ended done; follow-ups build on it. Null: none accepted. */
  private base: RunImpl | null = null;
  private answer: ThreadAnswer | null = null;
  /** What `followUpChanged` was last called with, without streamed output. */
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
    // Retrying a revise turn repeats it: same instruction, same base.
    if (text === undefined && params === undefined && previous.turn) {
      this.startTurn(previous.turn);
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
    if (!this.base) return "there is no finished result to build on yet";
    if (spec.mode === "revise") this.startTurn({ instruction, base: this.base, before: clone(this.turns) });
    else this.ask(instruction, this.base);
    return null;
  }

  /** A new run for a revise turn, replacing the current one as a rerun does. */
  private startTurn(turn: ReviseTurn): void {
    const previous = this.current;
    // Repeating a turn that had finished takes it back out of the turns.
    this.turns = clone(turn.before);
    this.base = turn.base;
    this.pending = { instruction: turn.instruction, status: "running" };
    const next = new RunImpl(this, turn.base.input, turn);
    this.current = next;
    previous.cancel();
    next.begin();
    this.notifyFollowUp();
  }

  /** Answers a thread question on the finished run, without a new run. */
  private ask(instruction: string, run: RunImpl): void {
    this.stopAnswer(null, false);
    const answer: ThreadAnswer = { instruction, run, source: createCancelSource() };
    this.answer = answer;
    this.pending = { instruction, status: "running" };
    this.changed(run, true);
    this.notifyFollowUp();
    const onProgress = (partial: JsonObject): void => {
      if (this.answer !== answer || !this.pending) return;
      this.pending.output = partial;
      this.changed(run, false);
    };
    void run.answer(answer, clone(this.turns), onProgress).then((result) => {
      if (this.answer !== answer) return;
      this.answer = null;
      if (result.ok) {
        this.turns.push({ instruction, output: result.output });
        this.pending = null;
      } else {
        const partial = this.pending?.output;
        this.pending = { instruction, status: "error", error: result.error, ...(partial ? { output: partial } : {}) };
      }
      this.changed(run, true);
      this.notifyFollowUp();
    });
  }

  /**
   * Stops the thread answer in flight, if `run` (any run when null) is the one
   * it is about. `record`: keep it as a cancelled pending turn, as a stop
   * by the user does; otherwise it is dropped without a trace. Returns
   * whether there was an answer to stop.
   */
  stopAnswer(run: RunImpl | null, record: boolean): boolean {
    const answer = this.answer;
    if (!answer || (run !== null && answer.run !== run)) return false;
    this.answer = null;
    answer.source.cancel();
    if (!record) return true;
    const partial = this.pending?.output;
    this.pending = { instruction: answer.instruction, status: "error", error: cancelledError(), ...(partial ? { output: partial } : {}) };
    this.changed(answer.run, true);
    this.notifyFollowUp();
    return true;
  }

  private clearConversation(): void {
    this.stopAnswer(null, false);
    this.turns = [];
    this.pending = null;
    this.base = null;
  }

  /** A run of this channel ended. Called before its final snapshot goes out. */
  runFinished(run: RunImpl, status: "done" | "error" | "cancelled"): void {
    const spec = this.tool.followUp;
    if (!spec || run !== this.current) return;
    const turn = run.turn;
    if (status === "done") {
      if (turn) {
        this.turns = [...clone(turn.before), { instruction: turn.instruction, output: run.outputOf(spec.step) ?? {} }];
        this.pending = null;
      }
      this.base = run;
    } else if (turn) {
      this.pending = { instruction: turn.instruction, status: "error", error: run.error ?? cancelledError() };
    }
    this.notifyFollowUp();
  }

  /** The conversation as snapshots carry it, or null for a tool without `followUp`. A copy. */
  followUpState(): FollowUpState | null {
    const spec = this.tool.followUp;
    if (!spec) return null;
    return {
      mode: spec.mode,
      placeholder: spec.placeholder === undefined ? null : localize(spec.placeholder, this.current.locale),
      available: this.base !== null,
      turns: clone(this.turns),
      pending: this.pending ? clone(this.pending) : null,
    };
  }

  /** Tells the host when the state changed in a way its input field cares about (not for streamed output). */
  private notifyFollowUp(): void {
    const state = this.followUpState();
    if (!state) return;
    const key = JSON.stringify({ ...state, pending: state.pending ? { ...state.pending, output: undefined } : null });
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
  private finished = false;
  private settingsError: ErrorInfo | null = null;
  private inputProblem: string | null = null;
  /** Main steps before this index are carried over from the base of a revise turn, not run. */
  private readonly carried: number;

  private readonly session: Session;
  /** Set when this run is a revise turn. */
  readonly turn: ReviseTurn | null;

  constructor(session: Session, input: PipelineInput, turn?: ReviseTurn) {
    this.session = session;
    this.turn = turn ?? null;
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
    // A revise turn runs with the input and parameters of the result it revises.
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
      steps[step.id] = earlier ? { status: "done", output: clone(earlier) } : { status: "pending" };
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
    // A thread answer about this run stops with it (also when the run itself has long finished).
    const stoppedAnswer = this.session.stopAnswer(this, true);
    if (this.finished) {
      // On a finished run, a stop with an answer in flight means "stop the answer": the
      // run's own source (and with it every later `emit` handler) stays usable.
      if (!stoppedAnswer) this.source.cancel();
      return;
    }
    this.source.cancel();
    this.finish("cancelled", cancelledError());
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

  private async execute(): Promise<void> {
    try {
      for (const [index, step] of this.session.tool.steps.entries()) {
        if (this.finished) return;
        if (index < this.carried) continue;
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
    const turn = this.turn;
    const followUp: StepFollowUp | undefined =
      turn && step.id === this.session.tool.followUp?.step
        ? { mode: "revise", instruction: turn.instruction, previous: turn.base.outputOf(step.id) ?? {}, turns: clone(turn.before) }
        : undefined;
    const context = this.context(
      step,
      this.source.token,
      (partial) => {
        if (!active || this.finished) return;
        stepState.output = partial;
        this.session.changed(this, false);
      },
      followUp,
    );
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
   * Runs the follow-up step once more on this finished run, for a thread
   * question: its `with` resolved as in the main run, `context.followUp` set.
   * Leaves the pipeline state alone. Never rejects.
   */
  async answer(answer: ThreadAnswer, turns: FollowUpTurn[], onProgress: (partial: JsonObject) => void): Promise<AnswerResult> {
    const tool = this.session.tool;
    const step = tool.steps.find((candidate) => candidate.id === tool.followUp?.step);
    const token = answer.source.token;
    if (!step) return { ok: false, error: { code: "step_not_found", message: "The follow-up step is not in the pipeline" } };
    try {
      const previous = this.outputOf(step.id);
      if (!previous) throw new TooleryError({ code: "step_failed", message: `Step "${step.id}" has no output to follow up on`, step: step.id });
      const definition = await this.loadStep(step);
      token.throwIfCancelled();
      const input = resolveWith(
        step.with,
        { input: this.input, params: this.params, steps: this.finalOutputs(step.id), settings: this.refSettings() },
        "strict",
      );
      const followUp: StepFollowUp = { mode: "thread", instruction: answer.instruction, previous, turns };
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
