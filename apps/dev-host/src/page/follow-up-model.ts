/**
 * What the follow-up input under the panel shows, from the tool's
 * declaration and the panel's follow-up state. No DOM, so it can be tested in Node.
 */

import type { FollowUpState } from "@toolery/protocol";

export interface FollowUpBar {
  /** The tool declares a follow-up. */
  visible: boolean;
  /** A follow-up would be accepted now. */
  enabled: boolean;
  placeholder: string;
  /** A follow-up is in progress: offer to stop it. */
  running: boolean;
  /** Undo is possible now: something to go back to, nothing in progress. */
  undo: boolean;
  /** One line about the conversation for the page, e.g. "2 turns · undoable: 1 · failed: network"; "" when there is nothing to say. */
  note: string;
}

export interface FollowUpBarStrings {
  /** Placeholder when the tool gives none. */
  placeholder: string;
  turns: (count: number) => string;
  undoable: (count: number) => string;
  failed: (code: string) => string;
  stopped: string;
}

/**
 * `declared`: the tool has `followUp`. `state`: the panel's last known
 * follow-up state, null before the first one (the bar then waits, disabled).
 * `placeholder`: the tool's placeholder in the page's language, or null.
 */
export function followUpBar(declared: boolean, state: FollowUpState | null, placeholder: string | null, strings: FollowUpBarStrings): FollowUpBar {
  if (!declared) return { visible: false, enabled: false, placeholder: "", running: false, undo: false, note: "" };
  const pending = state?.pending ?? null;
  const running = pending?.status === "running";
  const parts: string[] = [];
  if (state && state.turns.length > 0) parts.push(strings.turns(state.turns.length));
  if (state && state.undoable > 0) parts.push(strings.undoable(state.undoable));
  if (pending?.status === "error") parts.push(pending.error?.code === "cancelled" ? strings.stopped : strings.failed(pending.error?.code ?? "unknown"));
  return {
    visible: true,
    enabled: state?.available === true,
    placeholder: placeholder || state?.placeholder || strings.placeholder,
    running,
    undo: (state?.undoable ?? 0) > 0 && !running,
    note: parts.join(" · "),
  };
}
