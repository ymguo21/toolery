import type { TooleryView, ViewSnapshot } from "@toolery/protocol";
import { FollowUpThread } from "../../src/follow-up.ts";
import { hostMarkdown, markdownAnswers, ReasoningBlock } from "../../src/markdown-parts.ts";
import { renderMarkdown } from "../../src/markdown.ts";
import { setHtml } from "../../src/dom.ts";
import { markRevision, RevisionTracker } from "../../src/revision.ts";
import {
  applyTheme,
  cancelCommand,
  closeCommand,
  copyWithFeedback,
  createCommandBar,
  el,
  ErrorArea,
  replaceCommand,
  retryCommand,
  SHORTCUTS,
  StatusLine,
  stringListProp,
  stringProp,
  t,
  type CommandSpec,
  type ViewOptions,
} from "../../src/page.ts";

/**
 * core/markdown: the generic result view. Shows `props.text` inside a
 * translucent macOS card, `props.reasoning` as a collapsible disclosure card,
 * a status line while running, and errors with retry. `props.params` names
 * the tool's parameters to offer as toolbar controls. The follow-up
 * conversation follows below the result; a new version from a revision or
 * an undo arrives as `props.text` like any result.
 */
export function startMarkdownView(root: HTMLElement, view: TooleryView, options: ViewOptions = {}): () => void {
  const toolbar = el("div");
  const reasoning = new ReasoningBlock(view);
  const status = new StatusLine();
  const content = el("div", { class: "tb-content" });
  const errors = new ErrorArea(view, SHORTCUTS.rerun);
  const card = el("section", { class: "tb-card tb-card-elevated tb-markdown-card" }, [status.element, content, errors.element]);
  const thread = new FollowUpThread({ renderAnswer: markdownAnswers(view) });
  const container = el("div", { class: "tb-view tb-markdown-view" }, [toolbar, reasoning.element, card, thread.element]);
  root.replaceChildren(container);
  const markdown = hostMarkdown(content, view);
  let currentText = "";
  const revisions = new RevisionTracker();
  let markedKey = "";

  const commands = (snapshot: ViewSnapshot): CommandSpec[] => [
    ...cancelCommand(view, snapshot),
    ...retryCommand(view, snapshot),
    {
      id: "copy",
      label: t(snapshot.locale, "copy"),
      icon: "copy",
      primary: true,
      enabled: currentText !== "",
      shortcut: SHORTCUTS.copy,
      group: "output",
      run: () => void copyWithFeedback(view, bar, "copy", currentText),
    },
    // A tool that declares "replace-selection" gets ⌘↩ like the built-in tools.
    ...replaceCommand(view, snapshot, {
      enabled: currentText !== "",
      run: () => void view.act("replace-selection", { text: currentText }).catch(() => {}),
    }).map((c) => ({ ...c, primary: false })),
    ...closeCommand(view, snapshot).map((c) => ({ ...c, toolbar: false })),
  ];
  const params = (snapshot: ViewSnapshot): string[] => stringListProp(snapshot, "params");
  const bar = createCommandBar(view, { container: toolbar, commands, params, mac: options.mac });

  const unsubscribe = view.subscribe((snapshot) => {
    applyTheme(snapshot);
    const { locale, state } = snapshot;
    const running = state.status === "running";
    const text = stringProp(snapshot, "text") ?? "";
    const thought = stringProp(snapshot, "reasoning");
    currentText = text;
    reasoning.update(thought, running && !text, locale);
    status.update(running && !text, locale);
    markdown.update(text, { streaming: running });
    // What the last follow-up revision changed, once it is done.
    const before = revisions.update(snapshot, text);
    const markKey = JSON.stringify([state.runId, before, text, locale]);
    if (markKey !== markedKey) {
      markedKey = markKey;
      markRevision(content, before, (source, into) => setHtml(into, renderMarkdown(source)), t(locale, "removedPrefix"));
    }
    errors.update(snapshot);
    thread.update(snapshot);
    bar.refresh();
  });
  const stopResize = view.autoResize(container);

  return () => {
    unsubscribe();
    bar.destroy();
    stopResize();
    markdown.destroy();
    thread.destroy();
  };
}
