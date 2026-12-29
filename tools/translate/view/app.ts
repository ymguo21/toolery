import type { TooleryView, ViewSnapshot } from "@toolery/protocol";
import {
  applyTheme,
  cancelCommand,
  closeCommand,
  COPIED_FEEDBACK_MS,
  copyText,
  copyWithFeedback,
  createCommandBar,
  el,
  ErrorArea,
  FollowUpThread,
  hostMarkdown,
  languageName,
  markdownAnswers,
  markRevision,
  autoGrow,
  ReasoningBlock,
  renderedText,
  renderMarkdown,
  RevisionTracker,
  selectedText,
  setHtml,
  replaceCommand,
  SHORTCUTS,
  speakButton,
  speakCommand,
  SpeechControl,
  StatusLine,
  stringProp,
  t,
  updateSpeakButton,
  type CommandSpec,
  type ViewOptions,
} from "@toolery/view-kit";
import { strings } from "./strings.ts";

/**
 * The translate view: the editable source in the well on top, the translation
 * (Markdown) open on the canvas below it.
 *
 * Props: source, translation, reasoning, sourceLanguage, targetLanguage, kind.
 *
 * Top toolbar: target language picker (`params: ["target"]`), cancel while running,
 * Swap (the translation becomes the source, translated into the old source
 * language), and Replace original (primary CTA, when input is from a
 * replaceable selection).
 * The source and the translation each have a Copy button at the head, and a
 * speaker button before it that reads the text aloud (a second click stops).
 * While selected text is read, which neither button stops, the toolbar has Stop.
 * Pressing Enter in the source field retranslates immediately
 * (Shift+Enter inserts a newline).
 */
export function startTranslateView(root: HTMLElement, view: TooleryView, options: ViewOptions = {}): () => void {
  const toolbar = el("div");

  // ── The source, in the well ──
  const sourceTitle = el("span", { class: "tb-pane-title" });
  const sourceLang = el("span", { class: "tb-lang tb-pill", attrs: { hidden: "" } });
  const retranslateBtn = el("button", { class: "tb-pill-button tb-retranslate-pill", attrs: { type: "button", hidden: "" } });
  const speakSourceBtn = speakButton("tb-speak-source", () => {
    // The detected language is that of the text that was translated, not of an edit since.
    speech.toggle("source", sourceInput.value, dirty ? null : view.snapshot && stringProp(view.snapshot, "sourceLanguage"));
  });
  const copySourceBtn = el("button", { class: "tb-card-btn tb-copy-source", attrs: { type: "button" } });
  const sourceInput = el("textarea", { class: "tb-source-input", attrs: { rows: "1", spellcheck: "false" } });
  const fitSource = autoGrow(sourceInput);
  const sourcePane = el("section", { class: "tb-card tb-pane tb-source-pane" }, [
    el("header", { class: "tb-pane-header" }, [
      el("div", { class: "tb-pane-header-left" }, [sourceTitle, sourceLang]),
      el("div", { class: "tb-pane-header-right" }, [retranslateBtn, speakSourceBtn, copySourceBtn]),
    ]),
    sourceInput,
  ]);

  // ── The translation, on the canvas ──
  const targetTitle = el("span", { class: "tb-pane-title" });
  const targetLang = el("span", { class: "tb-lang tb-pill", attrs: { hidden: "" } });
  const speakTranslationBtn = speakButton("tb-speak-translation", () => {
    const { id, text, language } = translationSpeech();
    speech.toggle(id, text, language);
  });
  const copyTranslationBtn = el("button", { class: "tb-card-btn tb-copy-translation", attrs: { type: "button" } });
  const reasoning = new ReasoningBlock(view);
  const status = new StatusLine();
  const content = el("div", { class: "tb-content", attrs: { "aria-live": "polite" } });
  const errors = new ErrorArea(view, SHORTCUTS.rerun);
  const targetPane = el("section", { class: "tb-card-open tb-pane tb-target-pane" }, [
    el("header", { class: "tb-pane-header" }, [
      el("div", { class: "tb-pane-header-left" }, [targetTitle, targetLang]),
      el("div", { class: "tb-pane-header-right" }, [speakTranslationBtn, copyTranslationBtn]),
    ]),
    reasoning.element,
    status.element,
    content,
    errors.element,
  ]);

  // The follow-up conversation (questions, and requests that change the translation), below it.
  const thread = new FollowUpThread({ renderAnswer: markdownAnswers(view) });
  const container = el("div", { class: "tb-view tb-translate-view" }, [toolbar, sourcePane, targetPane, thread.element]);
  root.replaceChildren(container);
  const markdown = hostMarkdown(content, view);

  let locale = "en";
  let translation = "";
  const revisions = new RevisionTracker();
  let markedKey = "";
  /** Follow the bottom while the first translation streams in; stops if the user scrolls up. */
  let followRunId: string | null = null;
  let followingBottom = false;
  let lastSourceProp: string | null = null;
  let dirty = false;
  let sourceCopyTimer: ReturnType<typeof setTimeout> | null = null;
  let translationCopyTimer: ReturnType<typeof setTimeout> | null = null;

  const speech = new SpeechControl(view, () => {
    syncSpeakButtons();
    bar.refresh();
  });

  /** The translation as it is shown, without Markdown syntax; as it is when nothing of it reads as text (a formula alone). */
  function translationSpeech(): { id: string; text: string; language: string | null } {
    return { id: "translation", text: renderedText(content) || translation, language: view.snapshot && stringProp(view.snapshot, "targetLanguage") };
  }

  function syncSpeakButtons(): void {
    const allowed = view.snapshot?.tool.actions.includes("speak") ?? false;
    speakSourceBtn.hidden = speakTranslationBtn.hidden = !allowed;
    updateSpeakButton(speakSourceBtn, locale, { speaking: speech.speaking === "source", enabled: sourceInput.value.trim() !== "" });
    updateSpeakButton(speakTranslationBtn, locale, { speaking: speech.speaking === "translation", enabled: translation.trim() !== "" });
  }

  function flashButton(btn: HTMLButtonElement, kind: "source" | "translation", ok: boolean): void {
    const prev = kind === "source" ? sourceCopyTimer : translationCopyTimer;
    if (prev) clearTimeout(prev);
    btn.textContent = t(locale, ok ? "copied" : "copyFailed");
    btn.classList.toggle("tb-copied", ok);
    const timer = setTimeout(() => {
      btn.textContent = t(locale, "copy");
      btn.classList.remove("tb-copied");
      if (kind === "source") sourceCopyTimer = null;
      else translationCopyTimer = null;
    }, COPIED_FEEDBACK_MS);
    if (kind === "source") sourceCopyTimer = timer;
    else translationCopyTimer = timer;
  }

  function rerunWithSource(): void {
    const text = sourceInput.value.trim();
    if (!text) return;
    dirty = false;
    syncDirtyUI();
    view.rerun({ text });
  }

  /**
   * The translation becomes the source and is translated into the language
   * the source was in: the target option with that language (exact tag, then
   * the same base language), or "auto" when there is none.
   */
  function swap(): void {
    const snapshot = view.snapshot;
    const text = translation.trim();
    if (!snapshot || !text) return;
    const sourceLanguage = stringProp(snapshot, "sourceLanguage") ?? "";
    const spec = snapshot.tool.params.target;
    const values = spec?.type === "enum" ? spec.options.map((option) => option.value) : [];
    const base = (tag: string) => tag.split("-")[0]!.toLowerCase();
    const target =
      values.find((value) => value === sourceLanguage) ??
      values.find((value) => value !== "auto" && base(value) === base(sourceLanguage)) ??
      (values.includes("auto") ? "auto" : undefined);
    sourceInput.value = text;
    fitSource();
    dirty = false;
    syncDirtyUI();
    view.rerun(target === undefined ? { text } : { text, params: { target } });
  }

  function replaceOriginal(): void {
    if (!translation || !view.snapshot?.tool.actions.includes("replace-selection")) return;
    view.act("replace-selection", { text: translation }).catch(() => {});
  }

  const commands = (snapshot: ViewSnapshot): CommandSpec[] => {
    const loc = snapshot.locale;
    const running = snapshot.state.status === "running";
    const list: CommandSpec[] = [
      {
        id: "retranslate",
        label: strings(loc).retranslate,
        icon: "retry",
        toolbar: false,
        enabled: sourceInput.value.trim() !== "",
        shortcut: SHORTCUTS.rerun,
        group: "source",
        run: rerunWithSource,
      },
      ...cancelCommand(view, snapshot),
      {
        id: "swap",
        label: strings(loc).swap,
        icon: "swap",
        enabled: translation.trim() !== "" && !running,
        group: "source",
        run: swap,
      },
      {
        id: "copy",
        label: t(loc, "copy"),
        icon: "copy",
        toolbar: false,
        enabled: translation !== "",
        shortcut: SHORTCUTS.copy,
        group: "output",
        run: () => void copyWithFeedback(view, bar, "copy", translation),
      },
    ];
    // The page has the buttons; the key reads selected text, else the translation.
    // Only the toolbar can show Stop for selected text, which has no button of its own.
    list.push(
      ...speakCommand(snapshot, speech, {
        enabled: translation.trim() !== "",
        what: () => {
          const selected = selectedText(container);
          return selected ? { id: "selection", text: selected } : translationSpeech();
        },
      }).map((c) => (speech.speaking === "selection" ? c : { ...c, toolbar: false })),
    );
    // Only a selection has a place to write back to (not the clipboard, typed text or a screenshot).
    list.push(...replaceCommand(view, snapshot, { label: strings(loc).replace, enabled: translation !== "", run: replaceOriginal }));
    return [
      ...list,
      ...closeCommand(view, snapshot).map((c) => ({ ...c, toolbar: false })),
    ];
  };
  const params = (snapshot: ViewSnapshot): string[] => (snapshot.tool.params.target?.type === "enum" ? ["target"] : []);
  const bar = createCommandBar(view, {
    container: toolbar,
    commands,
    params,
    optionLabel: (param, value, loc) => (param === "target" && value !== "auto" ? languageName(value, loc) : null),
    mac: options.mac,
  });

  function syncDirtyUI(): void {
    const hasText = sourceInput.value.trim() !== "";
    const show = dirty && hasText;
    retranslateBtn.hidden = !show;
    retranslateBtn.textContent = strings(locale).enterToRetranslate;
    // The ⇧↩ tip lives in the button's tooltip: a hint line under the field would push the translation down.
    retranslateBtn.title = strings(locale).retranslateHint;
    copySourceBtn.disabled = !hasText;
    syncSpeakButtons();
  }

  retranslateBtn.addEventListener("click", (event) => {
    event.preventDefault();
    rerunWithSource();
  });

  copySourceBtn.addEventListener("click", (event) => {
    event.preventDefault();
    const text = sourceInput.value;
    if (!text.trim()) return;
    void copyText(view, view.snapshot, text).then((ok) => flashButton(copySourceBtn, "source", ok));
  });

  copyTranslationBtn.addEventListener("click", (event) => {
    event.preventDefault();
    if (!translation) return;
    void copyText(view, view.snapshot, translation).then((ok) => flashButton(copyTranslationBtn, "translation", ok));
  });

  sourceInput.addEventListener("input", () => {
    dirty = sourceInput.value !== (lastSourceProp ?? "");
    syncDirtyUI();
    bar.refresh();
  });

  sourceInput.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey) {
      event.preventDefault();
      rerunWithSource();
    }
  });

  const scroller = (): Element | null => document.scrollingElement ?? null;
  const scrollToBottom = (): void => {
    const page = scroller();
    if (followingBottom && page) page.scrollTop = page.scrollHeight;
  };
  const onUserScroll = (): void => {
    const page = scroller();
    if (!page) return;
    followingBottom = page.scrollHeight - page.scrollTop - page.clientHeight < 48;
  };
  globalThis.addEventListener?.("scroll", onUserScroll, { passive: true });
  const Observer = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  const resizeObserver = Observer ? new Observer(() => scrollToBottom()) : null;
  resizeObserver?.observe(targetPane);

  const unsubscribe = view.subscribe((snapshot) => {
    applyTheme(snapshot);
    locale = snapshot.locale;
    const { state } = snapshot;
    const running = state.status === "running";
    const source = stringProp(snapshot, "source");
    const sourceLanguage = stringProp(snapshot, "sourceLanguage");
    const targetLanguage = stringProp(snapshot, "targetLanguage");
    translation = stringProp(snapshot, "translation") ?? "";

    if (source !== lastSourceProp) {
      if (!dirty || sourceInput.value === source) {
        sourceInput.value = source ?? "";
        fitSource();
        dirty = false;
      }
      lastSourceProp = source;
    }
    sourceTitle.textContent = strings(locale).source;
    // A screenshot with no recognised text goes to the model as an image: say so instead of an empty box.
    const fromScreenshot = state.input.kind === "text" && state.input.source === "screenshot";
    sourceInput.placeholder = fromScreenshot && !running && !(source ?? "").trim() ? strings(locale).noTextRecognized : "";
    sourceLang.textContent = sourceLanguage ? languageName(sourceLanguage, locale) : "";
    sourceLang.hidden = !sourceLanguage;
    targetTitle.textContent = strings(locale).translation;
    targetLang.textContent = targetLanguage ? languageName(targetLanguage, locale) : "";
    targetLang.hidden = !targetLanguage;

    if (!sourceCopyTimer) copySourceBtn.textContent = t(locale, "copy");
    if (!translationCopyTimer) copyTranslationBtn.textContent = t(locale, "copy");
    copyTranslationBtn.disabled = !translation;

    content.dataset.kind = stringProp(snapshot, "kind") ?? "";
    syncDirtyUI();

    reasoning.update(stringProp(snapshot, "reasoning"), running && !translation, locale);
    status.update(running && !translation, locale);
    markdown.update(translation, { streaming: running, breaks: true });
    // What the last follow-up revision changed in the translation, once it is done.
    const before = revisions.update(snapshot, translation);
    const markKey = JSON.stringify([state.runId, before, translation, locale]);
    if (markKey !== markedKey) {
      markedKey = markKey;
      markRevision(content, before, (source, into) => setHtml(into, renderMarkdown(source, { breaks: true })), t(locale, "removedPrefix"));
    }
    errors.update(snapshot);
    thread.update(snapshot);
    bar.refresh();

    // Scroll policy for Translate (focus content at the bottom): follow the bottom
    // during the initial translation unless there is an active follow-up conversation
    // (FollowUpThread handles scrolling then) or the user scrolled up manually.
    const hasFollowUp = (snapshot.followUp?.turns.length ?? 0) > 0 || snapshot.followUp?.pending != null;
    if (!hasFollowUp) {
      if (state.runId !== followRunId) {
        followRunId = state.runId;
        followingBottom = true;
      }
      if (translation.trim() !== "" && followingBottom) {
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(scrollToBottom);
        else scrollToBottom();
      }
    } else {
      followingBottom = false;
    }
  });
  const stopResize = view.autoResize(container);

  return () => {
    unsubscribe();
    speech.destroy();
    bar.destroy();
    stopResize();
    markdown.destroy();
    thread.destroy();
    resizeObserver?.disconnect();
    globalThis.removeEventListener?.("scroll", onUserScroll);
    if (sourceCopyTimer) clearTimeout(sourceCopyTimer);
    if (translationCopyTimer) clearTimeout(translationCopyTimer);
  };
}
