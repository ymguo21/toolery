/**
 * `@toolery/view-kit/testing`: drives a view in tests without a host. The
 * harness connects the view to an in-memory transport, records what it sends
 * and plays the host's side: snapshots, commands and answers. Needs a DOM
 * (e.g. vitest's happy-dom environment).
 */

import type {
  ActionName,
  ErrorInfo,
  FollowUpState,
  Json,
  JsonObject,
  Palette,
  ParamSpec,
  RunStatus,
  TextSize,
  RuntimeToViewMessage,
  TooleryView,
  ViewSnapshot,
  ViewToRuntimeMessage,
} from "@toolery/protocol";
import { connect, type ViewTransport } from "@toolery/view-bridge";

export interface Harness {
  view: TooleryView;
  sent: ViewToRuntimeMessage[];
  push(snapshot: ViewSnapshot): void;
  /** The host says the user invoked command `id` (native toolbar or a host-handled shortcut). */
  command(id: string): void;
  /** The latest declared toolbar, or undefined before the first declaration. */
  commands(): Extract<ViewToRuntimeMessage, { type: "commands" }> | undefined;
  /** Answers the latest request of `type` (action/image/emit) with `value`. */
  answer(type: "action" | "image", value: Json): void;
  actions(name?: ActionName): Extract<ViewToRuntimeMessage, { type: "action" }>[];
}

export function harness(): Harness {
  const sent: ViewToRuntimeMessage[] = [];
  let receive: (message: RuntimeToViewMessage) => void = () => {};
  const transport: ViewTransport = {
    send: (message) => sent.push(message),
    listen: (receiver) => {
      receive = receiver;
    },
  };
  const view = connect(transport);
  return {
    view,
    sent,
    push: (snapshot) => receive({ type: "snapshot", snapshot }),
    command: (id) => receive({ type: "command", id }),
    commands: () =>
      [...sent].reverse().find((m): m is Extract<ViewToRuntimeMessage, { type: "commands" }> => m.type === "commands"),
    answer(type, value) {
      const request = [...sent].reverse().find((m) => m.type === type) as { requestId: string } | undefined;
      if (request) receive({ type: "result", requestId: request.requestId, ok: true, value });
    },
    actions: (name) =>
      sent.filter((m): m is Extract<ViewToRuntimeMessage, { type: "action" }> => m.type === "action" && (!name || m.action === name)),
  };
}

export interface SnapshotOptions {
  props?: JsonObject;
  status?: RunStatus;
  error?: ErrorInfo;
  actions?: ActionName[];
  params?: { [name: string]: ParamSpec };
  paramValues?: JsonObject;
  theme?: "light" | "dark";
  locale?: string;
  nativeToolbar?: boolean;
  /** Default "run-1". A revision, an undo or a rerun shows up as another run id. */
  runId?: string;
  followUp?: FollowUpState;
  /** Where the input came from. Default "selection". */
  source?: "selection" | "screenshot" | "typed" | "file";
  textSize?: TextSize;
  markRevisions?: boolean;
  palette?: Palette;
}

export function snapshot(options: SnapshotOptions = {}): ViewSnapshot {
  return {
    props: options.props ?? {},
    state: {
      runId: options.runId ?? "run-1",
      toolId: "test",
      status: options.status ?? "done",
      input: { kind: "text", text: "hello", source: options.source ?? "selection" },
      params: options.paramValues ?? {},
      steps: {},
      ...(options.error ? { error: options.error } : {}),
    },
    tool: { id: "test", name: "Test", actions: options.actions ?? ["copy", "close"], params: options.params ?? {} },
    theme: options.theme ?? "light",
    locale: options.locale ?? "en",
    ...(options.nativeToolbar !== undefined ? { nativeToolbar: options.nativeToolbar } : {}),
    ...(options.followUp ? { followUp: options.followUp } : {}),
    ...(options.textSize ? { textSize: options.textSize } : {}),
    ...(options.markRevisions !== undefined ? { markRevisions: options.markRevisions } : {}),
    ...(options.palette ? { palette: options.palette } : {}),
  };
}

export function key(
  keyName: string,
  options: { mod?: boolean; shift?: boolean; alt?: boolean; isComposing?: boolean; target?: EventTarget } = {},
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key: keyName,
    metaKey: options.mod ?? false,
    ctrlKey: options.mod ?? false,
    shiftKey: options.shift ?? false,
    altKey: options.alt ?? false,
    isComposing: options.isComposing ?? false,
    bubbles: true,
    cancelable: true,
  });
  (options.target ?? document).dispatchEvent(event);
  return event;
}

export const tick = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
