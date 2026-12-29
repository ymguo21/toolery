import type { TooleryView, ViewSnapshot } from "@toolery/protocol";
import { FollowUpThread } from "../../src/follow-up.ts";
import { hostMarkdown, markdownAnswers, ReasoningBlock } from "../../src/markdown-parts.ts";
import { renderMarkdown } from "../../src/markdown.ts";
import { setHtml } from "../../src/dom.ts";
import { markRevision, readableText, RevisionTracker } from "../../src/revision.ts";
import {
  applyTheme,
  cancelCommand,
  closeCommand,
  copyWithFeedback,
  createCommandBar,
  el,
  ErrorArea,
  headwordOf,
  renderedText,
  replaceCommand,
  retryCommand,
  selectedText,
  SHORTCUTS,
  speakButton,
  speakCommand,
  SpeechControl,
  StatusLine,
  stringListProp,
  stringProp,
  t,
  updateSpeakButton,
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
 *
 * For a tool that may `speak`, a dictionary-style heading ("run /rʌn/") gets
 * a button that reads its headword, and a command reads the selected text,
 * else the headword, else `props.speak`, else the whole result.
 */
export function startMarkdownView(root: HTMLElement, view: TooleryView, options: ViewOptions = {}): () => void {
  const toolbar = el("div");
  const reasoning = new ReasoningBlock(view);
  const status = new StatusLine();
  const content = el("div", { class: "tb-content" });
  const errors = new ErrorArea(view, SHORTCUTS.rerun);
  const card = el("section", { class: "tb-card-open tb-markdown-card" }, [status.element, content, errors.element]);
  const thread = new FollowUpThread({ renderAnswer: markdownAnswers(view) });
  const container = el("div", { class: "tb-view tb-markdown-view" }, [toolbar, reasoning.element, card, thread.element]);
  root.replaceChildren(container);
  // While streaming, a render may come after the snapshot that caused it and draw a heading anew.
  const markdown = hostMarkdown(content, view, { onRender: () => updateHeadwords() });
  let currentText = "";
  const revisions = new RevisionTracker();
  let markedKey = "";
  const speech = new SpeechControl(view, () => {
    updateHeadwords();
    bar.refresh();
  });

  /** The dictionary headings of the result, with the word each is about. */
  const headwords = (): { heading: HTMLElement; word: string }[] =>
    Array.from(content.querySelectorAll<HTMLElement>("h3")).flatMap((heading) => {
      const word = headwordOf(readableText(heading));
      return word === null ? [] : [{ heading, word }];
    });

  /** Gives each dictionary heading its button, and every button its current state. */
  function updateHeadwords(): void {
    const snapshot = view.snapshot;
    if (!snapshot?.tool.actions.includes("speak")) return;
    for (const { heading, word } of headwords()) {
      let button = heading.querySelector<HTMLButtonElement>(".tb-speak-btn");
      if (!button) {
        button = speakButton("tb-speak-headword", () => speech.toggle(word, word));
        heading.append(button);
      }
      updateSpeakButton(button, snapshot.locale, { speaking: speech.speaking === word, enabled: true });
    }
  }

  const whatToSpeak = (): { id: string; text: string } => {
    const prop = view.snapshot ? stringProp(view.snapshot, "speak")?.trim() : "";
    const text = selectedText(container) || headwords()[0]?.word || prop || renderedText(content);
    return { id: text, text };
  };

  const commands = (snapshot: ViewSnapshot): CommandSpec[] => [
    ...cancelCommand(view, snapshot),
    ...retryCommand(view, snapshot),
    ...speakCommand(snapshot, speech, {
      enabled: currentText.trim() !== "" || (stringProp(snapshot, "speak") ?? "").trim() !== "",
      what: whatToSpeak,
    }),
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
    updateHeadwords();
    errors.update(snapshot);
    thread.update(snapshot);
    bar.refresh();
  });
  const stopResize = view.autoResize(container);

  return () => {
    unsubscribe();
    speech.destroy();
    bar.destroy();
    stopResize();
    markdown.destroy();
    thread.destroy();
  };
}
