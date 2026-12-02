import type { ImageRef, TooleryView, ViewSnapshot } from "@toolery/protocol";
import { renderMath, setHtml } from "@toolery/view-kit/math";
import {
  applyTheme,
  autoGrow,
  cancelCommand,
  closeCommand,
  COPIED_FEEDBACK_MS,
  copyText,
  copyWithFeedback,
  createCommandBar,
  el,
  ErrorArea,
  FollowUpThread,
  markEdits,
  clearMarks,
  retryCommand,
  revisionEdits,
  RevisionTracker,
  SHORTCUTS,
  StatusLine,
  stringProp,
  t,
  type CommandSpec,
  type ViewOptions,
} from "@toolery/view-kit/page";
import { strings } from "./strings.ts";

/** Delay after the last keystroke before the preview re-renders, in ms. */
const PREVIEW_DEBOUNCE_MS = 150;

/** Panel width in CSS px at which the view switches from stacked to side-by-side. */
const WIDE_LAYOUT_MIN_WIDTH = 560;

/** Longest edge, in px, of the source screenshot shown next to the preview. */
const SOURCE_IMAGE_MAX_EDGE = 800;

/**
 * The LaTeX preview view: prominent KaTeX preview card + editable LaTeX source card.
 *
 * Top toolbar stays clean: only a "Source image" toggle (when a screenshot was
 * provided) and Cancel while running. Copy lives in the top-right corner of the
 * LaTeX source card (with a tiny ▾ menu for `$…$` / `$$…$$`). Pressing Enter in
 * the LaTeX source field renders immediately (Shift+Enter inserts a newline).
 */
export function startLatexPreviewView(root: HTMLElement, view: TooleryView, options: ViewOptions = {}): () => void {
  const toolbar = el("div");

  // ── Optional source image comparison card (toggled from toolbar) ──
  const imageTitle = el("span", { class: "tb-pane-title" });
  const imageMeta = el("span", { class: "tb-pill" });
  const image = el("img", { class: "tb-source-image-img", attrs: { alt: "" } });
  const imageCard = el("section", { class: "tb-card tb-source-image", attrs: { hidden: "" } }, [
    el("header", { class: "tb-pane-header" }, [el("div", { class: "tb-pane-header-left" }, [imageTitle, imageMeta])]),
    image,
  ]);

  // ── Preview card (prominent first pane) ──
  const previewTitle = el("span", { class: "tb-pane-title" });
  const previewBadge = el("span", { class: "tb-pill tb-pill-accent", text: "KaTeX" });
  const preview = el("div", { class: "tb-preview", attrs: { "aria-live": "polite" } });
  const previewError = el("div", { class: "tb-preview-error", attrs: { hidden: "", role: "alert" } });
  const previewPane = el("section", { class: "tb-card tb-card-elevated tb-pane tb-latex-result" }, [
    el("header", { class: "tb-pane-header" }, [el("div", { class: "tb-pane-header-left" }, [previewTitle, previewBadge])]),
    preview,
    previewError,
  ]);

  // ── Source card (editable second pane with corner Copy + format menu) ──
  const sourceTitle = el("span", { class: "tb-pane-title" });
  const sourceBadge = el("span", { class: "tb-pill" });
  const copyPlainBtn = el("button", { class: "tb-card-btn tb-copy-latex", attrs: { type: "button" } });
  const copyCaretBtn = el("button", { class: "tb-split-caret", attrs: { type: "button", "aria-haspopup": "menu", "aria-expanded": "false" }, text: "▾" });
  const splitCopy = el("div", { class: "tb-split-copy" }, [copyPlainBtn, copyCaretBtn]);
  const copyMenu = el("div", { class: "tb-copy-menu", attrs: { role: "menu", hidden: "" } });
  const input = el("textarea", { class: "tb-latex-input", attrs: { spellcheck: "false", rows: "4", autocapitalize: "off", autocomplete: "off" } });
  // A textarea cannot hold marks: what the last follow-up revision changed is drawn on a layer
  // behind it, with the same text laid out the same way, in transparent ink.
  const backdrop = el("div", { class: "tb-latex-backdrop", attrs: { "aria-hidden": "true" } });
  const field = el("div", { class: "tb-latex-field" }, [backdrop, input]);
  const fitInput = autoGrow(input);
  const sourcePane = el("section", { class: "tb-card tb-pane tb-latex-source" }, [
    el("header", { class: "tb-pane-header" }, [
      el("div", { class: "tb-pane-header-left" }, [sourceTitle, sourceBadge]),
      el("div", { class: "tb-pane-header-right" }, [splitCopy, copyMenu]),
    ]),
    field,
  ]);

  const panes = el("div", { class: "tb-latex-panes" }, [previewPane, sourcePane]);
  const status = new StatusLine();
  const errors = new ErrorArea(view, SHORTCUTS.rerun);
  // The follow-up conversation, below the result. Answers as plain text: the view bundles no Markdown.
  const thread = new FollowUpThread();
  const container = el("div", { class: "tb-view tb-latex-view" }, [toolbar, imageCard, status.element, panes, errors.element, thread.element]);
  root.replaceChildren(container);

  let locale = "en";
  let dirty = false;
  let lastLatexProp: string | null = null;
  /** The run the view shows; a new one is a rerun or a follow-up turn. */
  let lastRunId: string | null = null;
  let lastGood = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  let imageId: string | null = null;
  let imageReady = false;
  let showImage = false;
  let menuOpen = false;
  const revisions = new RevisionTracker();
  /** The version text the revision marks are drawn for; null when none are shown. */
  let markedBefore: string | null = null;

  /** Draws (or, with null, removes) the marks of what the revision changed in the LaTeX source. */
  function paintRevision(before: string | null): void {
    markedBefore = before;
    clearMarks(backdrop);
    const edits = before === null ? null : revisionEdits(before, input.value);
    if (!edits || edits.length === 0) {
      backdrop.textContent = "";
      return;
    }
    // The trailing space keeps a final line break from collapsing, like the textarea's last line.
    backdrop.textContent = `${input.value} `;
    markEdits(backdrop, edits, t(locale, "removedPrefix"));
    backdrop.scrollTop = input.scrollTop;
  }

  type CopyForm = "plain" | "inline" | "display";

  /** The form ⌘C and the Copy button use: the tool's "copyFormat" setting. */
  function defaultForm(): CopyForm {
    const value = view.snapshot?.state.params.copyFormat;
    return value === "inline" || value === "display" ? value : "plain";
  }

  function formats(): { plain: string; inline: string; display: string } {
    const plain = input.value.trim();
    return { plain, inline: `$${plain}$`, display: `$$\n${plain}\n$$` };
  }

  function flashCopyButton(ok: boolean): void {
    if (copyTimer) clearTimeout(copyTimer);
    copyPlainBtn.textContent = t(locale, ok ? "copied" : "copyFailed");
    copyPlainBtn.classList.toggle("tb-copied", ok);
    copyTimer = setTimeout(() => {
      copyPlainBtn.textContent = t(locale, "copy");
      copyPlainBtn.classList.remove("tb-copied");
      copyTimer = null;
    }, COPIED_FEEDBACK_MS);
  }

  function copyForm(form: CopyForm): void {
    const text = formats()[form];
    if (!text) return;
    setMenuOpen(false);
    void copyText(view, view.snapshot, text).then((ok) => flashCopyButton(ok));
  }

  function setMenuOpen(open: boolean): void {
    menuOpen = open;
    copyMenu.hidden = !open;
    copyCaretBtn.setAttribute("aria-expanded", open ? "true" : "false");
  }

  /** The menu next to Copy: the three forms, the default one checked (it is what ⌘C copies). */
  function rebuildCopyMenu(): void {
    const chosen = defaultForm();
    const entries: Array<{ label: string; form: CopyForm }> = [
      { label: strings(locale).copyPlainShort, form: "plain" },
      { label: strings(locale).copyInlineShort, form: "inline" },
      { label: strings(locale).copyDisplayShort, form: "display" },
    ];
    copyMenu.replaceChildren(
      ...entries.map((entry) => {
        const item = el("button", { class: "tb-copy-menu-item", attrs: { type: "button", role: "menuitem", "data-copy-form": entry.form } }, [
          el("span", { text: entry.label }),
          el("span", { class: "tb-menu-key", text: entry.form === chosen ? "✓" : "" }),
        ]);
        item.addEventListener("click", (event) => {
          event.preventDefault();
          copyForm(entry.form);
        });
        return item;
      }),
    );
  }

  /** Renders `tex`. On failure keeps the last good preview, dimmed, and (unless `quiet`) shows why. */
  function renderPreview(tex: string, quiet = false, pulse = false): void {
    const source = tex.trim();
    preview.classList.remove("tb-pending");
    if (!source) {
      preview.replaceChildren();
      preview.classList.remove("tb-stale");
      previewError.hidden = true;
      lastGood = "";
      return;
    }
    const result = renderMath(source, { display: true });
    if (result.error === null) {
      if (result.html !== lastGood) setHtml(preview, result.html);
      lastGood = result.html;
      preview.classList.remove("tb-stale");
      previewError.hidden = true;
      if (pulse) {
        preview.classList.remove("tb-preview-pulse");
        void preview.offsetWidth;
        preview.classList.add("tb-preview-pulse");
        if (flashTimer) clearTimeout(flashTimer);
        flashTimer = setTimeout(() => {
          preview.classList.remove("tb-preview-pulse");
          flashTimer = null;
        }, 320);
      }
      return;
    }
    if (!lastGood) setHtml(preview, result.html);
    preview.classList.toggle("tb-stale", Boolean(lastGood));
    preview.classList.toggle("tb-pending", quiet && !lastGood);
    if (quiet) return;
    previewError.hidden = false;
    previewError.replaceChildren(el("strong", { text: strings(locale).previewError }), " ", el("span", { text: result.error }));
  }

  function syncImageVisibility(): void {
    imageCard.hidden = !imageReady || !showImage;
  }

  function syncCopyButtons(): void {
    const hasText = input.value.trim() !== "";
    copyPlainBtn.disabled = !hasText;
    copyCaretBtn.disabled = !hasText;
    if (!hasText) setMenuOpen(false);
  }

  const commands = (snapshot: ViewSnapshot): CommandSpec[] => {
    const loc = snapshot.locale;
    const hasText = input.value.trim() !== "";
    const list: CommandSpec[] = [...cancelCommand(view, snapshot), ...retryCommand(view, snapshot)];
    if (imageReady) {
      list.push({
        id: "toggle-image",
        label: strings(loc)[showImage ? "hideSourceImage" : "showSourceImage"],
        group: "view",
        run: () => {
          showImage = !showImage;
          syncImageVisibility();
          bar.refresh();
        },
      });
    }
    list.push(
      // One copy command, in the form chosen in the tool's settings; the Copy button's menu offers the others.
      {
        id: "copy",
        label: t(loc, "copy"),
        icon: "copy",
        toolbar: false,
        enabled: hasText,
        shortcut: SHORTCUTS.copy,
        group: "copy",
        run: () => {
          void copyWithFeedback(view, bar, "copy", formats()[defaultForm()]);
          flashCopyButton(true);
        },
      },
      ...closeCommand(view, snapshot).map((c) => ({ ...c, toolbar: false })),
    );
    return list;
  };
  const bar = createCommandBar(view, { container: toolbar, commands, mac: options.mac });

  copyPlainBtn.addEventListener("click", (event) => {
    event.preventDefault();
    copyForm(defaultForm());
  });

  copyCaretBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    setMenuOpen(!menuOpen);
  });

  const onDocumentClick = (event: MouseEvent): void => {
    if (!menuOpen) return;
    const target = event.target as Node | null;
    if (target && (copyMenu.contains(target) || splitCopy.contains(target))) return;
    setMenuOpen(false);
  };
  document.addEventListener("click", onDocumentClick);

  input.addEventListener("scroll", () => {
    backdrop.scrollTop = input.scrollTop;
  });

  input.addEventListener("input", () => {
    // The user's own edit: the marks no longer match the text.
    if (markedBefore !== null) paintRevision(null);
    syncCopyButtons();
    bar.refresh();
    dirty = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      renderPreview(input.value);
    }, PREVIEW_DEBOUNCE_MS);
  });

  input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      renderPreview(input.value, false, true);
    }
  });

  function loadImage(ref: ImageRef | null): void {
    if (!ref) {
      imageId = null;
      imageReady = false;
      showImage = false;
      syncImageVisibility();
      bar.refresh();
      return;
    }
    if (ref.id === imageId) return;
    imageId = ref.id;
    imageMeta.textContent = `${ref.width} × ${ref.height}`;
    view
      .imageUrl(ref, { maxEdge: SOURCE_IMAGE_MAX_EDGE })
      .then((url) => {
        if (imageId !== ref.id) return;
        image.src = url;
        imageReady = true;
        syncImageVisibility();
        bar.refresh();
      })
      .catch(() => {
        imageReady = false;
        syncImageVisibility();
        bar.refresh();
      });
  }

  function layout(): void {
    const width = (globalThis as { innerWidth?: number }).innerWidth ?? 0;
    container.dataset.layout = width >= WIDE_LAYOUT_MIN_WIDTH ? "wide" : "stacked";
  }
  layout();
  globalThis.addEventListener?.("resize", layout);

  const unsubscribe = view.subscribe((snapshot: ViewSnapshot) => {
    applyTheme(snapshot);
    locale = snapshot.locale;
    const running = snapshot.state.status === "running";
    const latex = stringProp(snapshot, "latex");
    const draft = stringProp(snapshot, "draft");
    if (snapshot.state.runId !== lastRunId) {
      // Another run while the follow-up conversation goes on is a new version (a revision) or an
      // earlier one (an undo): it replaces the source, also one the user edited. A rerun that
      // starts over clears the conversation and keeps an edit, as before.
      const conversation = snapshot.followUp;
      const followingUp = conversation !== undefined && (conversation.turns.length > 0 || conversation.pending !== null);
      if (lastRunId !== null && followingUp) {
        dirty = false;
        lastLatexProp = null;
      }
      lastRunId = snapshot.state.runId;
    }

    imageTitle.textContent = strings(locale).sourceImage;
    sourceTitle.textContent = strings(locale).latexSource;
    sourceBadge.textContent = strings(locale).editableRenderHint;
    previewTitle.textContent = strings(locale).preview;
    copyCaretBtn.title = strings(locale).moreCopyFormats;
    if (!copyTimer) copyPlainBtn.textContent = t(locale, "copy");
    rebuildCopyMenu();
    loadImage(isImageRef(snapshot.props.image) ? snapshot.props.image : null);

    if (latex !== null && latex !== lastLatexProp) {
      lastLatexProp = latex;
      if (!dirty) {
        input.value = latex;
        fitInput();
        renderPreview(latex);
      }
    } else if (latex === null && running && draft !== null && !dirty) {
      const rough = draftLatex(draft);
      input.value = rough;
      fitInput();
      renderPreview(rough, true);
    }
    input.readOnly = running && latex === null;
    const before = revisions.update(snapshot, latex ?? "");
    if (dirty) {
      if (markedBefore !== null) paintRevision(null);
    } else if (before !== markedBefore || (before !== null && backdrop.textContent !== `${input.value} `)) {
      paintRevision(before);
    }
    syncCopyButtons();
    status.update(running && latex === null && !draft, locale);
    errors.update(snapshot);
    thread.update(snapshot);
    bar.refresh();
  });
  const stopResize = view.autoResize(container);

  return () => {
    unsubscribe();
    bar.destroy();
    stopResize();
    thread.destroy();
    document.removeEventListener("click", onDocumentClick);
    if (timer) clearTimeout(timer);
    if (copyTimer) clearTimeout(copyTimer);
    if (flashTimer) clearTimeout(flashTimer);
    globalThis.removeEventListener?.("resize", layout);
  };
}

function isImageRef(value: unknown): value is ImageRef {
  return typeof value === "object" && value !== null && typeof (value as ImageRef).id === "string" && typeof (value as ImageRef).mime === "string";
}

/**
 * Rough clean-up of streaming model output for the live preview: the content
 * of the first code fence (closed or not), without outer math delimiters.
 * The tool's own step does the real clean-up when the run finishes.
 */
export function draftLatex(text: string): string {
  let out = text.trim();
  const fence = /```[^\n]*\n([\s\S]*?)(?:\n```|$)/.exec(out);
  if (fence) out = fence[1]!.trim();
  for (const [open, close] of [["$$", "$$"], ["\\[", "\\]"], ["\\(", "\\)"], ["$", "$"]] as const) {
    if (out.startsWith(open)) {
      out = out.slice(open.length);
      if (out.endsWith(close)) out = out.slice(0, -close.length);
      break;
    }
  }
  return out.trim();
}
