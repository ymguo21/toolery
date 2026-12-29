/**
 * `@toolery/view-kit/page`: what a view page is built from, without Markdown
 * or KaTeX, so a view that renders neither does not bundle them. Elements,
 * copy and close through the host, the command bar, theme, strings, and the
 * pieces most views share: the status line, the error area, the usual
 * commands, copy feedback and prop access.
 *
 * `@toolery/view-kit` exports all of this too, next to the Markdown and math
 * rendering.
 */

import type { CommandShortcut, TooleryView, ViewSnapshot } from "@toolery/protocol";
import type { CommandBar, CommandSpec } from "./commands.ts";
import type { SpeechControl } from "./speech.ts";
import { copyText, el, renderError, requestClose } from "./ui.ts";
import { t } from "./i18n.ts";

export { el, button, copyText, speakText, requestClose, openUrl, renderError, autoGrow } from "./ui.ts";
export {
  createCommandBar,
  formatShortcut,
  ariaShortcut,
  matchesShortcut,
  IS_MAC,
  type CommandBar,
  type CommandBarOptions,
  type CommandSpec,
} from "./commands.ts";
export { SpeechControl, speakButton, updateSpeakButton, selectedText, renderedText, headwordOf } from "./speech.ts";
export { applyTheme } from "./theme.ts";
export { t, pickStrings, errorText, localize, languageName, type MessageKey } from "./i18n.ts";
export { COPIED_FEEDBACK_MS } from "./constants.ts";
export { FollowUpThread, type AnswerRenderer, type FollowUpThreadOptions } from "./follow-up.ts";
export { RevisionTracker, revisionEdits, markEdits, markRevision, clearMarks, readableText, type TextEdit } from "./revision.ts";

/** The shortcuts views use for their usual commands. */
/**
 * The shortcuts every tool shares, so a key does the same thing everywhere:
 * ⌘C copies the result (selected text is copied as usual), ⌘↩ writes it over
 * the selection, ⌘R makes the result again, ⌥⌘S reads aloud (again: stops), Esc
 * closes the panel. Stopping a run has no shortcut: closing the panel stops it.
 */
export const SHORTCUTS = {
  copy: { key: "c", mod: true },
  replace: { key: "Enter", mod: true },
  rerun: { key: "r", mod: true },
  speak: { key: "s", mod: true, alt: true },
  close: { key: "Escape" },
} satisfies { [name: string]: CommandShortcut };

/** Options of a view's start function. */
export interface ViewOptions {
  /** Treat Command as the shortcut modifier and show ⌘ symbols. Default: guessed from the platform. */
  mac?: boolean;
}

/** "Working…" line with a spinner, shown while the run is going and nothing is visible yet. */
export class StatusLine {
  readonly element = el("div", { class: "tb-status", attrs: { hidden: "", role: "status" } }, [el("span", { class: "tb-spinner" })]);
  private readonly text = el("span");

  constructor() {
    this.element.append(this.text);
  }

  update(visible: boolean, locale: string): void {
    this.element.hidden = !visible;
    this.text.textContent = t(locale, "running");
  }
}

/** Error panel with a retry button that reruns the pipeline unchanged. */
export class ErrorArea {
  readonly element = el("div", { class: "tb-error", attrs: { hidden: "", role: "alert" } });

  /** `retryShortcut` is shown in the retry button's tooltip; the view's command bar handles the key. */
  constructor(
    private readonly view: TooleryView,
    private readonly retryShortcut?: CommandShortcut,
  ) {}

  update(snapshot: ViewSnapshot): void {
    const { state, locale } = snapshot;
    if (state.status === "error" && state.error) {
      this.element.hidden = false;
      this.element.classList.remove("tb-notice");
      renderError(this.element, locale, state.error, () => this.view.rerun({}), this.retryShortcut);
    } else if (state.status === "cancelled") {
      this.element.hidden = false;
      this.element.classList.add("tb-notice");
      this.element.replaceChildren(el("p", { class: "tb-muted", text: t(locale, "cancelled") }));
    } else {
      this.element.hidden = true;
      this.element.replaceChildren();
    }
  }
}

/** Copies `text` and shows "Copied" (or "Could not copy") on command `id` for a moment, in either toolbar. */
export async function copyWithFeedback(view: TooleryView, bar: CommandBar, id: string, text: string): Promise<void> {
  if (!text) return;
  const ok = await copyText(view, view.snapshot, text);
  bar.flash(id, t(view.snapshot?.locale ?? "en", ok ? "copied" : "copyFailed"));
}

/** "Close" on Escape, when the manifest allows the close action. Last group, so a short toolbar overflows it first. */
export function closeCommand(view: TooleryView, snapshot: ViewSnapshot): CommandSpec[] {
  if (!snapshot.tool.actions.includes("close")) return [];
  return [
    {
      id: "close",
      label: t(snapshot.locale, "close"),
      icon: "close",
      shortcut: SHORTCUTS.close,
      group: "window",
      run: () => requestClose(view, view.snapshot),
    },
  ];
}

/** "Cancel" while the run is going. A button only: Esc closes the panel, which stops the run too. */
export function cancelCommand(view: TooleryView, snapshot: ViewSnapshot): CommandSpec[] {
  if (snapshot.state.status !== "running") return [];
  return [
    {
      id: "cancel",
      label: t(snapshot.locale, "cancel"),
      icon: "cancel",
      group: "run",
      run: () => {
        if (view.snapshot?.state.status === "running") view.cancel();
      },
    },
  ];
}

/**
 * ⌘R: "Retry" after an error or a cancellation, "Regenerate" (keyboard
 * only) once a result is there. After an error the error panel already has
 * a retry button, so the default toolbar leaves it out.
 */
export function retryCommand(view: TooleryView, snapshot: ViewSnapshot): CommandSpec[] {
  const status = snapshot.state.status;
  if (status === "running") return [];
  const done = status === "done";
  return [
    {
      id: "retry",
      label: t(snapshot.locale, done ? "regenerate" : "retry"),
      icon: "retry",
      shortcut: SHORTCUTS.rerun,
      group: "run",
      ...(done ? { toolbar: false } : {}),
      inPageToolbar: status === "cancelled",
      run: () => view.rerun({}),
    },
  ];
}

/**
 * ⌘↩: writes `text()` over the selection the run started from, the view's
 * main action. Only for a tool that may replace the selection and a run
 * whose input is a selection (typed text, the clipboard and screenshots have
 * nowhere to write back to).
 */
export function replaceCommand(
  view: TooleryView,
  snapshot: ViewSnapshot,
  options: { label?: string; enabled: boolean; run: () => void },
): CommandSpec[] {
  if (!snapshot.tool.actions.includes("replace-selection") || snapshot.state.input.source !== "selection") return [];
  return [
    {
      id: "replace",
      label: options.label ?? t(snapshot.locale, "replace"),
      icon: "replace",
      primary: true,
      enabled: options.enabled && snapshot.state.status !== "running",
      shortcut: SHORTCUTS.replace,
      group: "output",
      run: options.run,
    },
  ];
}

/**
 * ⌥⌘S: reads aloud, or stops whatever the view is reading. Only for a tool
 * that may `speak`. `what` says what to read when the command runs: the text,
 * its language when known, and its id in `speech`.
 */
export function speakCommand(
  snapshot: ViewSnapshot,
  speech: SpeechControl,
  options: { enabled: boolean; what: () => { id: string; text: string; language?: string | null } },
): CommandSpec[] {
  if (!snapshot.tool.actions.includes("speak")) return [];
  const speaking = speech.speaking !== null;
  return [
    {
      id: "speak",
      label: t(snapshot.locale, speaking ? "stopSpeaking" : "speak"),
      icon: speaking ? "stop-speak" : "speak",
      enabled: speaking || options.enabled,
      shortcut: SHORTCUTS.speak,
      group: "output",
      run: () => {
        if (speech.speaking !== null) return speech.stop();
        const { id, text, language } = options.what();
        speech.toggle(id, text, language);
      },
    },
  ];
}

/** A prop as a string, or null when it is missing or not a string. */
export function stringProp(snapshot: ViewSnapshot, name: string): string | null {
  const value = snapshot.props[name];
  return typeof value === "string" ? value : null;
}

/** The strings of an array prop; empty when it is missing or not an array. */
export function stringListProp(snapshot: ViewSnapshot, name: string): string[] {
  const value = snapshot.props[name];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}
