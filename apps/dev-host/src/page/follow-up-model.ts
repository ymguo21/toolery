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
  /** A turn or an answer is in progress: offer to stop it. */
  running: boolean;
  /** One line about the conversation for the page, e.g. "2 turns · failed: network"; "" when there is nothing to say. */
  note: string;
}

export interface FollowUpBarStrings {
  /** Placeholder when the tool gives none. */
  placeholder: string;
  turns: (count: number) => string;
  failed: (code: string) => string;
  stopped: string;
}

/**
 * `declared`: the tool has `followUp`. `state`: the panel's last known
 * follow-up state, null before the first one (the bar then waits, disabled).
 * `placeholder`: the tool's placeholder in the page's language, or null.
 */
export function followUpBar(declared: boolean, state: FollowUpState | null, placeholder: string | null, strings: FollowUpBarStrings): FollowUpBar {
  if (!declared) return { visible: false, enabled: false, placeholder: "", running: false, note: "" };
  const pending = state?.pending ?? null;
  const parts: string[] = [];
  if (state && state.turns.length > 0) parts.push(strings.turns(state.turns.length));
  if (pending?.status === "error") parts.push(pending.error?.code === "cancelled" ? strings.stopped : strings.failed(pending.error?.code ?? "unknown"));
  return {
    visible: true,
    enabled: state?.available === true,
    placeholder: placeholder || state?.placeholder || strings.placeholder,
    running: pending?.status === "running",
    note: parts.join(" · "),
  };
}
