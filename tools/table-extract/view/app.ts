import type { ImageRef, TooleryView, ViewSnapshot } from "@toolery/protocol";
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
  markEdits,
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
import { COPY_FORMATS, formatTables, parseAnswer, type Align, type CopyFormat, type ParsedAnswer, type Table } from "../lib/table.ts";
import { previousCells } from "./revision.ts";
import { strings } from "./strings.ts";

/** Longest edge, in px, of the source screenshot shown above the table. */
const SOURCE_IMAGE_MAX_EDGE = 800;

/** How the view marks text the model could not read (the prompts ask for it). */
const UNREADABLE = "[?]";

/**
 * The table view: the tables in the open result card, rows appearing while
 * the answer streams, the model's note and a warning when the answer was cut
 * off, and the follow-up conversation below.
 *
 * Props: `tables`, `note`, `truncated` (the parse step's output), `draft`
 * (the AI step's text, parsed here while it streams) and `image` (the
 * screenshot, null for text).
 *
 * Toolbar: the source image toggle for a screenshot and Copy (primary, ⌘C),
 * which copies every table in the tool's `copyFormat`. "Copy as" in the
 * card's header copies in any of the four formats.
 */
export function startTableView(root: HTMLElement, view: TooleryView, options: ViewOptions = {}): () => void {
  const toolbar = el("div");

  // ── The source image, toggled from the toolbar ──
  const imageTitle = el("span", { class: "tb-pane-title" });
  const imageMeta = el("span", { class: "tb-pill" });
  const image = el("img", { class: "tb-source-image-img", attrs: { alt: "" } });
  const imageCard = el("section", { class: "tb-card tb-source-image", attrs: { hidden: "" } }, [
    el("header", { class: "tb-pane-header" }, [el("div", { class: "tb-pane-header-left" }, [imageTitle, imageMeta])]),
    image,
  ]);

  // ── The result: the tables, open on the panel ──
  const title = el("span", { class: "tb-pane-title" });
  const size = el("span", { class: "tb-pill", attrs: { hidden: "" } });
  const copyAsBtn = el("button", { class: "tb-card-btn tb-copy-as", attrs: { type: "button", "aria-haspopup": "menu", "aria-expanded": "false" } });
  const copyMenu = el("div", { class: "tb-copy-menu", attrs: { role: "menu", hidden: "" } });
  const status = new StatusLine();
  const tablesBox = el("div", { class: "tb-tables", attrs: { "aria-live": "polite" } });
  const note = el("p", { class: "tb-table-note", attrs: { hidden: "" } });
  const warning = el("p", { class: "tb-table-warning", attrs: { hidden: "", role: "status" } });
  const unreadableHint = el("p", { class: "tb-hint", attrs: { hidden: "" } });
  const errors = new ErrorArea(view, SHORTCUTS.rerun);
  const card = el("section", { class: "tb-card-open tb-table-result" }, [
    el("header", { class: "tb-pane-header" }, [
      el("div", { class: "tb-pane-header-left" }, [title, size]),
      el("div", { class: "tb-pane-header-right" }, [copyAsBtn, copyMenu]),
    ]),
    status.element,
    tablesBox,
    note,
    warning,
    unreadableHint,
    errors.element,
  ]);

  // The follow-up conversation, below the result. Answers as plain text: the view bundles no Markdown.
  const thread = new FollowUpThread();
  const container = el("div", { class: "tb-view tb-table-view" }, [toolbar, imageCard, card, thread.element]);
  root.replaceChildren(container);

  let locale = "en";
  let running = false;
  let tables: Table[] = [];
  /** What the tables were last drawn from; they are redrawn only when it changes. */
  let drawnKey = "";
  let menuOpen = false;
  /** The locale and default format the menu was built for; it is rebuilt only when they change, so an open menu keeps its items. */
  let menuKey = "";
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let imageId: string | null = null;
  let imageReady = false;
  let showImage = false;
  const revisions = new RevisionTracker();

  /** The format ⌘C and Copy use: the tool's "copyFormat" setting. */
  function defaultFormat(): CopyFormat {
    const value = view.snapshot?.state.params.copyFormat;
    return COPY_FORMATS.find((format) => format === value) ?? "tsv";
  }

  function formatLabel(format: CopyFormat): string {
    const s = strings(locale);
    return { tsv: s.formatTsv, markdown: s.formatMarkdown, csv: s.formatCsv, latex: s.formatLatex }[format];
  }

  const canCopy = (): boolean => !running && tables.length > 0;

  function setMenuOpen(open: boolean): void {
    menuOpen = open;
    copyMenu.hidden = !open;
    copyAsBtn.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function flashCopyAs(ok: boolean): void {
    if (copyTimer) clearTimeout(copyTimer);
    copyAsBtn.textContent = t(locale, ok ? "copied" : "copyFailed");
    copyAsBtn.classList.toggle("tb-copied", ok);
    copyTimer = setTimeout(() => {
      copyTimer = null;
      copyAsBtn.classList.remove("tb-copied");
      labelCopyAs();
    }, COPIED_FEEDBACK_MS);
  }

  function labelCopyAs(): void {
    if (copyTimer) return;
    copyAsBtn.replaceChildren(el("span", { text: strings(locale).copyAs }), el("span", { class: "tb-copy-as-caret", text: "▾" }));
  }

  function copyIn(format: CopyFormat): void {
    setMenuOpen(false);
    if (!canCopy()) return;
    void copyText(view, view.snapshot, formatTables(tables, format)).then((ok) => flashCopyAs(ok));
  }

  /** The four formats; the default one, which ⌘C copies, is ticked. */
  function rebuildCopyMenu(): void {
    const chosen = defaultFormat();
    if (`${locale} ${chosen}` === menuKey) return;
    menuKey = `${locale} ${chosen}`;
    copyMenu.replaceChildren(
      ...COPY_FORMATS.map((format) => {
        const item = el("button", { class: "tb-copy-menu-item", attrs: { type: "button", role: "menuitem", "data-copy-format": format } }, [
          el("span", { text: formatLabel(format) }),
          el("span", { class: "tb-menu-key", text: format === chosen ? "✓" : "" }),
        ]);
        item.addEventListener("click", (event) => {
          event.preventDefault();
          copyIn(format);
        });
        return item;
      }),
    );
  }

  copyAsBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    setMenuOpen(!menuOpen);
  });

  const onDocumentClick = (event: MouseEvent): void => {
    if (!menuOpen) return;
    const target = event.target as Node | null;
    if (target && (copyMenu.contains(target) || copyAsBtn.contains(target))) return;
    setMenuOpen(false);
  };
  document.addEventListener("click", onDocumentClick);

  function syncImageVisibility(): void {
    imageCard.hidden = !imageReady || !showImage;
  }

  const commands = (snapshot: ViewSnapshot): CommandSpec[] => {
    const loc = snapshot.locale;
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
      {
        id: "copy",
        label: t(loc, "copy"),
        icon: "copy",
        primary: true,
        enabled: canCopy(),
        shortcut: SHORTCUTS.copy,
        group: "output",
        run: () => void copyWithFeedback(view, bar, "copy", formatTables(tables, defaultFormat())),
      },
      ...closeCommand(view, snapshot).map((c) => ({ ...c, toolbar: false })),
    );
    return list;
  };
  const bar = createCommandBar(view, { container: toolbar, commands, mac: options.mac });

  function loadImage(ref: ImageRef | null): void {
    if (!ref) {
      imageId = null;
      imageReady = false;
      showImage = false;
      syncImageVisibility();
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

  /** Draws the tables; with `previous`, marks what changed in each cell since the version before. */
  function drawTables(list: Table[], previous: (string | null)[][][] | null): void {
    const removed = t(locale, "removedPrefix");
    tablesBox.replaceChildren(
      ...list.map((table, index) => {
        const before = previous?.[index];
        const row = (cells: string[], r: number, tag: "th" | "td"): HTMLElement =>
          el(
            "tr",
            {},
            cells.map((text, c) => {
              // The text sits in a block of its own: a table cell ignores max-width, the block does not.
              const content = el("div", { class: "tb-cell" });
              fillCell(content, text);
              if (before) markCell(content, text, before[r]?.[c] ?? null, removed);
              return el(tag, { class: alignClass(table.align[c] ?? null) }, [content]);
            }),
          );
        return el("div", { class: "tb-table-scroll" }, [
          el("table", { class: "tb-table" }, [
            el("thead", {}, [row(table.header, 0, "th")]),
            el("tbody", {}, table.rows.map((cells, r) => row(cells, r + 1, "td"))),
          ]),
        ]);
      }),
    );
  }

  /** The tables and note to show: the parse step's, or, until it has run, the answer parsed as it streams. */
  function result(snapshot: ViewSnapshot): ParsedAnswer {
    const parsed = tablesProp(snapshot.props.tables);
    if (parsed) return { tables: parsed, note: stringProp(snapshot, "note"), truncated: snapshot.props.truncated === true };
    const draft = stringProp(snapshot, "draft");
    return draft === null ? { tables: [], note: null, truncated: false } : { ...parseAnswer(draft, null), truncated: false };
  }

  const unsubscribe = view.subscribe((snapshot: ViewSnapshot) => {
    applyTheme(snapshot);
    locale = snapshot.locale;
    running = snapshot.state.status === "running";
    const shown = result(snapshot);
    tables = shown.tables;
    const s = strings(locale);

    // What the last follow-up revision changed, once it is done: compared with the answer it revised.
    const before = revisions.update(snapshot, stringProp(snapshot, "draft") ?? "");
    const key = JSON.stringify([tables, before, locale]);
    if (key !== drawnKey) {
      drawnKey = key;
      drawTables(tables, before === null ? null : previousCells(parseAnswer(before, "stop").tables, tables));
    }

    imageTitle.textContent = s.sourceImage;
    loadImage(isImageRef(snapshot.props.image) ? snapshot.props.image : null);
    title.textContent = tables.length > 1 ? s.tables : s.table;
    size.hidden = tables.length === 0;
    size.textContent = tables.length === 1 ? s.size(tables[0]!.rows.length, tables[0]!.header.length) : s.count(tables.length);
    labelCopyAs();
    copyAsBtn.disabled = !canCopy();
    if (copyAsBtn.disabled) setMenuOpen(false);
    rebuildCopyMenu();

    const settled = snapshot.state.status === "done";
    const noteText = shown.note ?? (settled && tables.length === 0 ? s.noTable : null);
    note.hidden = noteText === null;
    note.textContent = noteText ?? "";
    warning.hidden = !shown.truncated;
    warning.textContent = s.truncated;
    unreadableHint.hidden = !tables.some((table) => [table.header, ...table.rows].some((row) => row.some((cell) => cell.includes(UNREADABLE))));
    unreadableHint.textContent = s.unreadable;

    status.update(running && tables.length === 0, locale);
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
    if (copyTimer) clearTimeout(copyTimer);
  };
}

function alignClass(align: Align): string {
  return `tb-align-${align ?? "left"}`;
}

/** The cell's text, with each mark for unreadable text in a span of its own. */
function fillCell(cell: HTMLElement, text: string): void {
  const parts = text.split(UNREADABLE);
  parts.forEach((part, index) => {
    if (index > 0) cell.append(el("span", { class: "tb-unreadable", text: UNREADABLE }));
    if (part !== "") cell.append(part);
  });
}

/**
 * Marks what changed in a cell since the version before: the changed words
 * (the whole cell when most of it changed, or when the cell is new), or a
 * bar where text was removed.
 */
function markCell(cell: HTMLElement, text: string, before: string | null, removedLabel: string): void {
  if (before === text) return;
  if (text === "") {
    if (before === null || before.trim() === "") return;
    cell.append(document.createTextNode(""));
    markEdits(cell, [{ start: 0, end: 0, removed: before }], removedLabel);
    return;
  }
  const edits = before === null ? null : revisionEdits(before, text);
  markEdits(cell, edits ?? [{ start: 0, end: text.length, removed: before ?? "" }], removedLabel);
}

/** The `tables` prop as tables, or null when it is missing or malformed. */
function tablesProp(value: unknown): Table[] | null {
  if (!Array.isArray(value)) return null;
  const strings = (list: unknown): list is string[] => Array.isArray(list) && list.every((item) => typeof item === "string");
  const ok = value.every(
    (table: { header?: unknown; rows?: unknown; align?: unknown }) =>
      typeof table === "object" && table !== null && strings(table.header) && Array.isArray(table.rows) && table.rows.every(strings) && Array.isArray(table.align),
  );
  return ok ? (value as Table[]) : null;
}

function isImageRef(value: unknown): value is ImageRef {
  return typeof value === "object" && value !== null && typeof (value as ImageRef).id === "string" && typeof (value as ImageRef).mime === "string";
}
