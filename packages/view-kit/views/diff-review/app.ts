/**
 * The `core/diff-review` view: inline proofreading diff with an editable
 * document card and a collapsible accordion change list so every change's
 * accepted / rejected / pending state is immediately visible. Questions the
 * user sends about the review (follow-ups) follow below it. A new diff for the same
 * original, from a revision, an undo or a rerun, keeps the decisions already made (`carryReview`).
 */

import {
  inputText,
  type ErrorInfo,
  type Json,
  type JsonObject,
  type TooleryView,
  type ViewSnapshot,
} from "@toolery/protocol";
import { changeContext, previewRewrite, type DiffResult, type ReviewChange } from "@toolery/steps-diff";
import { createCommandBar, IS_MAC, type CommandSpec } from "../../src/commands.ts";
import { setHtml } from "../../src/dom.ts";
import { FollowUpThread } from "../../src/follow-up.ts";
import { markdownAnswers } from "../../src/markdown-parts.ts";
import { autoGrow, closeCommand, retryCommand, SHORTCUTS, stringListProp } from "../../src/page.ts";
import { RevisionTracker } from "../../src/revision.ts";
import { applyTheme } from "../../src/theme.ts";
import { carryReview, ReviewSession, type ReviewMemory } from "./session.ts";
import { format, stringsFor, type Strings } from "./strings.ts";

/** Renders Markdown to sanitised HTML (view-kit's `renderMarkdown`). */
export type MarkdownRenderer = (text: string, options?: { streaming?: boolean }) => string;

export interface MountOptions {
  /** Markdown renderer for explanations; null shows plain text. */
  renderMarkdown?: MarkdownRenderer | null;
  /** Command (not Control) is the shortcut modifier, and hints show ⌘. Defaults to a guess from the platform. */
  mac?: boolean;
}

export interface MountedReview {
  /** Removes listeners and the view's DOM. */
  destroy(): void;
}

type Necessity = "required" | "recommended" | "optional";

interface Explanation {
  status: "loading" | "done" | "error";
  text: string;
  necessity?: Necessity;
  error?: ErrorInfo;
}

const NECESSITY_LINE = /^\s*\[(required|recommended|optional)\][ \t]*(?:\r?\n)?/i;

/** Splits the "[required]" style label off the start of an explanation, also while it streams. */
export function parseExplanation(text: string): { necessity?: Necessity; body: string } {
  const match = NECESSITY_LINE.exec(text);
  if (!match) return { body: /^\s*\[[a-z]*$/i.test(text) ? "" : text };
  return { necessity: (match[1] as string).toLowerCase() as Necessity, body: text.slice(match[0].length) };
}

function isDiffResult(value: Json | undefined): value is DiffResult & JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Array.isArray(value.changes) && Array.isArray(value.segments) && typeof value.identical === "boolean";
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: Array<Node | string | null | undefined>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name === "class") node.className = value;
    else node.setAttribute(name, value);
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

/** Mounts the review view into `root` and keeps it in sync with `view`. */
export function mountDiffReview(root: HTMLElement, view: TooleryView, options: MountOptions = {}): MountedReview {
  const renderMarkdown = options.renderMarkdown ?? null;
  const mac = options.mac ?? IS_MAC;

  let snapshot: ViewSnapshot | null = null;
  let strings: Strings = stringsFor("en");
  let session: ReviewSession | null = null;
  let sessionKey = "";
  /** The last review and the original text it was of, kept while a new diff is being made. */
  let memory: (ReviewMemory & { original: string }) | null = null;
  /** The original text the current session reviews. */
  let sessionOriginal = "";
  let status: { kind: "ok" | "error"; text: string } | null = null;
  const explanations = new Map<string, Explanation>();
  let scrollPending = false;
  /** The one change whose details are open; null when none is (all decided, or the user closed it). */
  let expandedId: string | null = null;
  /** Which runs came from a follow-up revision, and the changes each revision brought in (blue dots). */
  const revisions = new RevisionTracker();
  const freshByRun = new Map<string, Set<string>>();
  let fresh: ReadonlySet<string> = new Set();
  let editing = false;
  let editDraft = "";
  let copiedFlash = false;
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  const container = el("div", { class: "dr", role: "application" });
  const toolbar = el("div");
  const body = el("div", { class: "dr-body" });
  // The follow-up conversation, below the review. Outside
  // `body`, which every render rebuilds: a streaming answer keeps its place.
  const thread = new FollowUpThread({ renderAnswer: markdownAnswers(view) });
  container.append(toolbar, body, thread.element);
  root.append(container);

  // ── data from the snapshot ──

  const props = (): { original: string; revised: string | null; diff: DiffResult | null } => {
    const p = snapshot?.props ?? {};
    const original = typeof p.original === "string" ? p.original : snapshot ? inputText(snapshot.state.input) : "";
    const revised = typeof p.revised === "string" ? p.revised : null;
    const diff = isDiffResult(p.diff) ? (p.diff as DiffResult) : null;
    return { original, revised, diff };
  };

  const allowed = (action: string): boolean => snapshot?.tool.actions.includes(action as never) ?? false;

  const keyOf = (diff: DiffResult): string =>
    `${snapshot?.state.runId ?? ""}|${diff.changes.map((c) => `${c.beforeStart}:${c.before}\u0000${c.after}`).join("|")}`;

  const syncSession = (diff: DiffResult | null, original: string): void => {
    const runId = snapshot?.state.runId ?? "";
    // Only the run's status and conversation matter to the tracker; the text compared is the revised one.
    if (snapshot) revisions.update(snapshot, props().revised ?? "");
    if (!diff) {
      if (session) memory = { ...session.memory(), original: sessionOriginal };
      session = null;
      sessionKey = "";
      expandedId = null;
      return;
    }
    const key = keyOf(diff);
    if (key !== sessionKey) {
      const previous = session ? { ...session.memory(), original: sessionOriginal } : memory;
      session = new ReviewSession(diff.changes);
      // A new diff of the same text (a revision, an undo, a rerun): keep what the user decided.
      if (previous && previous.original === original) {
        const carried = carryReview(previous, diff.changes);
        session.adopt(carried.decisions, carried.currentId);
        // A revision's new changes get a blue dot, kept with its run so an undo and a redo of it show them again.
        if (revisions.isRevision(runId) && !freshByRun.has(runId)) freshByRun.set(runId, new Set(carried.fresh));
      }
      memory = null;
      sessionOriginal = original;
      sessionKey = key;
      status = null;
      editing = false;
      // Open the first change still to decide (from the top, also after a revision); none when all are decided.
      const first = session.firstPending;
      if (first) session.selectId(first.id);
      expandedId = first?.id ?? null;
      // Focus content is at the top: keep scroll at the top on the initial result.
      scrollPending = false;
      const page = document.scrollingElement;
      if (page && !revisions.isRevision(runId)) page.scrollTop = 0;
    }
    if (!revisions.isRevision(runId)) freshByRun.clear();
    fresh = snapshot?.markRevisions === false ? new Set() : (freshByRun.get(runId) ?? new Set());
  };

  /** After a decision: open the next change still to decide, or close them all when none is left. */
  const openNextPending = (): void => {
    if (!session) return;
    const next = session.currentChange;
    expandedId = next && session.decision(next.id) === "pending" ? next.id : null;
  };

  // ── helpers ──

  const describePiece = (text: string): string => {
    if (text === "") return strings.nothing;
    if (/^ +$/.test(text)) return text.length === 1 ? strings.space : format(strings.spaces, { n: text.length });
    if (/^\t+$/.test(text)) return strings.tab;
    if (/^\s+$/.test(text) && /\n/.test(text)) return strings.lineBreak;
    return text;
  };

  const visible = (text: string, change: ReviewChange): Node => {
    const showAll = change.kind === "whitespace" || /^\s*$/.test(text);
    const frag = document.createDocumentFragment();
    const parts = text.split(/(\r?\n|\t| )/);
    parts.forEach((part, index) => {
      if (part === "") return;
      const atEdge =
        index === 0 ||
        index === parts.length - 1 ||
        /^\s*$/.test(parts.slice(0, index).join("")) ||
        /^\s*$/.test(parts.slice(index + 1).join(""));
      if (part === "\n" || part === "\r\n") {
        frag.append(el("span", { class: "dr-ws", "aria-hidden": "true" }, "¶"), part);
      } else if (part === "\t" && (showAll || atEdge)) {
        frag.append(el("span", { class: "dr-ws", "aria-hidden": "true" }, "→"), "\t");
      } else if (part === " " && (showAll || atEdge)) {
        frag.append(el("span", { class: "dr-ws dr-space", "aria-hidden": "true" }, "·"));
      } else {
        frag.append(part);
      }
    });
    return frag;
  };

  const explanationKey = (change: ReviewChange, context: string): string => `${change.before}\u0000${change.after}\u0000${context}`;

  // ── actions ──

  const rerender = (): void => render();

  /** Decides a change (the current one, or `id`), closes it and opens the next one still to decide. */
  const decide = (decision: "accepted" | "rejected", id?: string): void => {
    if (!session) return;
    session.decide(decision, id);
    openNextPending();
    scrollPending = true;
    rerender();
  };

  const decideAll = (decision: "accepted" | "rejected"): void => {
    session?.decideAll(decision);
    openNextPending();
    rerender();
  };

  const undo = (): void => {
    if (session?.undo()) {
      expandedId = session.currentChange?.id ?? null;
      scrollPending = true;
      rerender();
    }
  };

  const move = (delta: number): void => {
    if (!session) return;
    session.select(session.current + delta);
    expandedId = session.currentChange?.id ?? null;
    scrollPending = true;
    rerender();
  };

  const finalText = (): string => {
    const { original, diff } = props();
    if (!diff || !session) return original;
    return session.compose(original, "accept");
  };

  const enterEdit = (): void => {
    editing = true;
    editDraft = finalText();
    rerender();
    const area = container.querySelector<HTMLTextAreaElement>(".dr-edit-input");
    if (area) {
      area.focus();
      area.selectionStart = area.selectionEnd = area.value.length;
    }
  };

  const submitEdit = (): void => {
    const text = editDraft.trim();
    if (!text) return;
    editing = false;
    view.rerun({ text });
    rerender();
  };

  const cancelEdit = (): void => {
    editing = false;
    rerender();
  };

  const runAction = async (action: "replace-selection" | "copy" | "close"): Promise<void> => {
    if (!allowed(action)) return;
    const payload: JsonObject = action === "close" ? {} : { text: editing ? editDraft : finalText() };
    try {
      await view.act(action, payload);
      if (action === "replace-selection") status = { kind: "ok", text: strings.replaced };
      if (action === "copy") {
        status = { kind: "ok", text: strings.copied };
        copiedFlash = true;
        if (copyTimer) clearTimeout(copyTimer);
        copyTimer = setTimeout(() => {
          copiedFlash = false;
          copyTimer = null;
          rerender();
        }, 1200);
      }
    } catch (error) {
      const info = (error as { info?: ErrorInfo }).info;
      const reason = info ? strings.errors[info.code] ?? strings.errors.unknown : strings.errors.unknown;
      status = { kind: "error", text: format(strings.actionFailed, { reason }) };
    }
    rerender();
  };

  const canExplain = (change: ReviewChange | undefined): boolean => {
    const { original, diff } = props();
    if (!change || !diff) return false;
    const entry = explanations.get(explanationKey(change, changeContext(original, diff.changes, change).context));
    return !entry || entry.status === "error";
  };

  const explain = (change: ReviewChange | undefined): Promise<void> => {
    const { original, diff } = props();
    if (!change || !diff) return Promise.resolve();
    const ctx = changeContext(original, diff.changes, change);
    const key = explanationKey(change, ctx.context);
    const existing = explanations.get(key);
    if (existing && existing.status !== "error") return Promise.resolve();
    const entry: Explanation = { status: "loading", text: "" };
    explanations.set(key, entry);
    expandedId = change.id;
    rerender();
    const payload: JsonObject = {
      changeId: change.id,
      before: describePiece(change.before),
      after: describePiece(change.after),
      context: ctx.context,
      contextAfter: ctx.contextAfter,
      locale: snapshot?.locale ?? "en",
    };
    return view
      .emit("explain", payload, {
        onProgress: (partial) => {
          if (typeof partial.text === "string" && entry.status === "loading") {
            entry.text = partial.text;
            rerender();
          }
        },
      })
      .then((value) => {
        const text = value && typeof value === "object" && !Array.isArray(value) && typeof value.text === "string" ? value.text : entry.text;
        entry.status = "done";
        entry.text = text;
        rerender();
      })
      .catch((error: unknown) => {
        entry.status = "error";
        entry.error = (error as { info?: ErrorInfo }).info ?? { code: "unknown", message: String(error) };
        rerender();
      });
  };

  const explainAll = async (): Promise<void> => {
    const { diff } = props();
    for (const change of diff?.changes ?? []) await explain(change);
  };

  const phase = (): "error" | "cancelled" | "working" | "identical" | "review" => {
    const runStatus = snapshot?.state.status;
    const { diff } = props();
    if (runStatus === "error" || (runStatus === "done" && !diff)) return "error";
    if (!diff) return runStatus === "cancelled" ? "cancelled" : "working";
    if (diff.identical || diff.changes.length === 0) return "identical";
    return "review";
  };

  // ── rendering ──

  const button = (label: string, keys: string | null, onClick: () => void, extra: Record<string, string> = {}): HTMLButtonElement => {
    const b = el("button", { type: "button", ...extra }, label, keys ? el("kbd", {}, keys) : null);
    b.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });
    return b;
  };

  const renderChange = (change: ReviewChange, current: boolean, index: number): HTMLElement => {
    const decision = session?.decision(change.id) ?? "pending";
    const span = el("span", {
      class: "dr-chg",
      "data-id": change.id,
      "data-state": decision,
      "data-kind": change.kind,
      "data-type": change.type,
      title: `${strings.kind[change.kind]} · ${strings.decision[decision]}`,
    });
    if (current) span.setAttribute("data-current", "true");
    if (fresh.has(change.id)) span.setAttribute("data-fresh", "true");
    if (decision === "accepted") {
      if (change.after) span.append(el("span", { class: "dr-ins dr-final" }, change.after));
      else span.append(el("span", { class: "dr-gone", "aria-label": strings.deleted }, "⌫"));
    } else if (decision === "rejected") {
      if (change.before) span.append(el("span", { class: "dr-del dr-final" }, change.before));
      else span.append(el("span", { class: "dr-gone", "aria-label": strings.inserted }, "∅"));
    } else {
      span.append(el("span", { class: "dr-idx", "aria-hidden": "true" }, String(index + 1)));
      if (change.before) span.append(el("del", { class: "dr-del", "aria-label": strings.deleted }, visible(change.before, change)));
      if (change.after) span.append(el("ins", { class: "dr-ins", "aria-label": strings.inserted }, visible(change.after, change)));
    }
    span.addEventListener("click", (event) => {
      event.stopPropagation();
      session?.selectId(change.id);
      expandedId = change.id;
      rerender();
    });
    return span;
  };

  const renderDocumentCard = (diff: DiffResult | null, original: string): HTMLElement => {
    const left = el("div", { class: "tb-pane-header-left dr-doc-summary" });
    if (diff && session) {
      left.append(
        el("span", { class: "dr-progress dr-sr-summary", role: "status" }, format(strings.progress, { total: diff.changes.length, done: session.decidedCount })),
      );
    } else {
      left.append(el("span", { class: "dr-ok" }, "✓ ", strings.noChanges));
    }

    const right = el("div", { class: "tb-pane-header-right" });
    if (editing) {
      const recheckBtn = el("button", { class: "tb-pill-button", type: "button", "data-action": "recheck" }, strings.recheck);
      recheckBtn.addEventListener("click", (event) => {
        event.preventDefault();
        submitEdit();
      });
      const cancelBtn = el("button", { class: "tb-card-btn", type: "button", "data-action": "cancel-edit" }, strings.cancel);
      cancelBtn.addEventListener("click", (event) => {
        event.preventDefault();
        cancelEdit();
      });
      right.append(recheckBtn, cancelBtn);
    } else {
      const editBtn = el("button", { class: "tb-card-btn", type: "button", "data-action": "edit-source" }, strings.edit);
      editBtn.addEventListener("click", (event) => {
        event.preventDefault();
        enterEdit();
      });
      right.append(editBtn);
    }

    if (allowed("copy")) {
      const copyBtn = el(
        "button",
        {
          class: copiedFlash ? "tb-card-btn tb-copied" : "tb-card-btn",
          type: "button",
          "data-action": "copy",
        },
        copiedFlash ? strings.copiedShort : strings.copy,
      );
      copyBtn.addEventListener("click", (event) => {
        event.preventDefault();
        void runAction("copy");
      });
      right.append(copyBtn);
    }

    const card = el("section", { class: "tb-card-open dr-doc-card" }, el("header", { class: "tb-pane-header" }, left, right));

    if (diff && session && diff.changes.length > 0) {
      const fill = el("div", { class: "dr-progress-fill" });
      fill.style.width = `${Math.round((session.decidedCount / diff.changes.length) * 100)}%`;
      card.append(el("div", { class: "dr-progress-track", "aria-hidden": "true" }, fill));
    }

    if (editing) {
      const area = el("textarea", { class: "dr-edit-input", rows: "2", spellcheck: "false" });
      area.value = editDraft;
      const fit = autoGrow(area);
      // Sized once it is in the page.
      queueMicrotask(fit);
      area.addEventListener("input", () => {
        editDraft = area.value;
      });
      area.addEventListener("keydown", (event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey) {
          event.preventDefault();
          submitEdit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          cancelEdit();
        }
      });
      card.append(area, el("p", { class: "tb-hint" }, strings.editHint));
    } else if (diff) {
      const text = el("div", { class: "dr-text" });
      const byId = new Map(diff.changes.map((c, i) => [c.id, { change: c, index: i }]));
      const currentId = session?.currentChange?.id;
      for (const segment of diff.segments) {
        if (segment.type === "equal") text.append(segment.text);
        else {
          const hit = byId.get(segment.id);
          if (hit) text.append(renderChange(hit.change, hit.change.id === currentId, hit.index));
        }
      }
      text.addEventListener("dblclick", () => enterEdit());
      card.append(text);
      card.append(el("p", { class: "tb-hint dr-hint" }, strings.pendingHint));
    } else {
      const text = el("div", { class: "dr-text" }, original);
      text.addEventListener("dblclick", () => enterEdit());
      card.append(text);
    }
    return card;
  };

  const renderExplanation = (change: ReviewChange, diff: DiffResult): HTMLElement | null => {
    const ctx = changeContext(props().original, diff.changes, change);
    const entry = explanations.get(explanationKey(change, ctx.context));
    if (!entry) return null;
    const box = el("div", { class: "dr-explain", "aria-live": "polite" });
    if (entry.status === "error") {
      box.append(
        el("p", { class: "dr-error-text" }, strings.explainFailed, " ", strings.errors[entry.error?.code ?? "unknown"] ?? ""),
        button(strings.retry, null, () => explain(change)),
      );
      return box;
    }
    const { necessity, body: explainBody } = parseExplanation(entry.text);
    if (necessity) box.append(el("span", { class: `dr-badge dr-${necessity}` }, strings.necessity[necessity]));
    const content = el("div", { class: "dr-explain-body" });
    if (renderMarkdown) {
      content.classList.add("tb-markdown");
      setHtml(content, renderMarkdown(explainBody, { streaming: entry.status === "loading" }));
    } else {
      content.classList.add("dr-plain");
      content.textContent = explainBody;
    }
    box.append(content);
    if (entry.status === "loading") box.append(el("p", { class: "dr-muted" }, strings.explaining));
    return box;
  };

  const renderAccordion = (diff: DiffResult): HTMLElement | null => {
    if (!session || diff.changes.length === 0) return null;
    const list = el("div", { class: "dr-acc-list" });
    diff.changes.forEach((change, index) => {
      const decision = session!.decision(change.id);
      const isExpanded = expandedId === change.id;
      const iconChar = decision === "accepted" ? "✓" : decision === "rejected" ? "✕" : String(index + 1);

      const quickAccept = el(
        "button",
        {
          class: `dr-acc-mini dr-mini-accept${decision === "accepted" ? " is-active" : ""}`,
          type: "button",
          title: strings.accept,
          "aria-label": strings.accept,
          "data-quick": "accept",
        },
        "✓",
      );
      quickAccept.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        decide("accepted", change.id);
      });

      const quickReject = el(
        "button",
        {
          class: `dr-acc-mini dr-mini-reject${decision === "rejected" ? " is-active" : ""}`,
          type: "button",
          title: strings.reject,
          "aria-label": strings.reject,
          "data-quick": "reject",
        },
        "✕",
      );
      quickReject.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        decide("rejected", change.id);
      });

      const row = el(
        "div",
        {
          class: "dr-acc-row",
          role: "button",
          tabindex: "0",
          "aria-expanded": isExpanded ? "true" : "false",
        },
        el("span", { class: `dr-acc-dot dr-dot-${decision}`, title: strings.decision[decision] }, iconChar),
        fresh.has(change.id) ? el("span", { class: "dr-fresh", title: strings.freshChange, "aria-label": strings.freshChange }) : null,
        el(
          "div",
          { class: "dr-acc-preview" },
          el("span", { class: "dr-acc-before" }, describePiece(change.before)),
          el("span", { class: "dr-arrow", "aria-hidden": "true" }, "→"),
          el("span", { class: "dr-acc-after" }, describePiece(change.after)),
        ),
        el("span", { class: "dr-tag" }, strings.kind[change.kind]),
        el("div", { class: "dr-acc-quick" }, quickAccept, quickReject),
        el("span", { class: "dr-acc-chevron", "aria-hidden": "true" }, "▸"),
      );

      const toggleRow = (): void => {
        if (expandedId === change.id) {
          expandedId = null;
        } else {
          session?.selectId(change.id);
          expandedId = change.id;
        }
        rerender();
      };
      row.addEventListener("click", toggleRow);
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          toggleRow();
        }
      });

      const item = el(
        "div",
        {
          class: isExpanded ? "dr-acc-item is-expanded" : "dr-acc-item",
          "data-id": change.id,
          "data-state": decision,
        },
        row,
      );

      if (isExpanded) {
        const detail = el(
          "section",
          { class: "dr-detail", "aria-label": format(strings.changeOf, { n: index + 1, total: diff.changes.length }) },
          el(
            "div",
            { class: "dr-pair" },
            el("del", { class: "dr-del" }, describePiece(change.before)),
            el("span", { class: "dr-arrow", "aria-hidden": "true" }, "→"),
            el("ins", { class: "dr-ins" }, describePiece(change.after)),
          ),
        );
        if (session!.autoRejected.has(change.id) && decision === "rejected") {
          detail.append(el("p", { class: "dr-muted" }, strings.autoRejected));
        }
        const explainButton = button(strings.explain, "E", () => explain(change), {
          class: "dr-btn-explain",
          "data-action": "explain",
        });
        explainButton.disabled = !canExplain(change);
        detail.append(
          el(
            "div",
            { class: "dr-buttons" },
            button(strings.accept, mac ? "↩" : "Enter", () => decide("accepted", change.id), { class: "dr-btn-accept", "data-action": "accept" }),
            button(strings.reject, mac ? "⌫" : "Backspace", () => decide("rejected", change.id), { class: "dr-btn-reject", "data-action": "reject" }),
            explainButton,
          ),
        );
        const explanation = renderExplanation(change, diff);
        if (explanation) detail.append(explanation);
        item.append(detail);
      }

      list.append(item);
    });
    return list;
  };

  const renderError = (info: ErrorInfo | undefined): HTMLElement => {
    const code = info?.code ?? "unknown";
    const truncated = code === "step_failed" && (info?.detail as JsonObject | undefined)?.finishReason === "length";
    const text = truncated ? strings.truncated : strings.errors[code] ?? strings.errors.unknown;
    const box = el("div", { class: "dr-error", role: "alert", "data-code": code }, el("p", {}, text));
    if (info?.message) box.append(el("details", {}, el("summary", {}, strings.details), el("code", {}, info.message)));
    box.append(button(strings.retry, null, () => view.rerun({}), { "data-action": "retry" }));
    return box;
  };

  function render(): void {
    if (!snapshot) return;
    strings = stringsFor(snapshot.locale);
    applyTheme(snapshot);
    container.dataset.theme = snapshot.theme;
    container.lang = snapshot.locale.toLowerCase().startsWith("zh") ? "zh-Hans" : "en";
    const { original, revised, diff } = props();
    syncSession(diff, original);
    const current = phase();
    const parts: HTMLElement[] = [];

    if (current === "error") {
      const failing = Object.values(snapshot.state.steps).find((s) => s.status === "error")?.error;
      parts.push(renderError(snapshot.state.error ?? failing));
    } else if (current === "cancelled") {
      parts.push(
        el(
          "div",
          { class: "dr-error", "data-code": "cancelled" },
          el("p", {}, strings.cancelled),
          button(strings.retry, null, () => view.rerun({}), { "data-action": "retry" }),
        ),
      );
    } else if (current === "working" || !diff) {
      const preview = revised ? previewRewrite(revised) : "";
      parts.push(
        el(
          "div",
          { class: "tb-card tb-card-elevated dr-working", "aria-busy": "true" },
          el("p", { class: "dr-muted" }, el("span", { class: "dr-spinner", "aria-hidden": "true" }), strings.working),
          preview ? el("div", { class: "dr-text dr-streaming" }, preview) : el("div", { class: "dr-text dr-dim" }, original),
        ),
      );
    } else if (current === "identical") {
      parts.push(el("div", { class: "dr-empty", role: "status" }, renderDocumentCard(null, original)));
    } else if (session) {
      if (diff.largeChange) {
        parts.push(
          el(
            "div",
            { class: "dr-banner", role: "note", "data-banner": "large-change" },
            el("span", {}, format(strings.largeChange, { pct: Math.round(diff.changeRatio * 100) })),
            button(strings.retry, null, () => view.rerun({}), { "data-action": "retry" }),
          ),
        );
      }
      if (diff.coarse) parts.push(el("div", { class: "dr-banner", role: "note", "data-banner": "coarse" }, strings.coarse));
      parts.push(renderDocumentCard(diff, original));
      const accordion = renderAccordion(diff);
      if (accordion) {
        parts.push(
          el("div", { class: "dr-eyebrow", "aria-hidden": "true" }, el("span", {}, strings.suggestions), el("span", { class: "dr-eyebrow-line" })),
          accordion,
        );
      }
    }
    if (status) parts.push(el("p", { class: `dr-status dr-status-${status.kind}`, role: "status" }, status.text));
    body.replaceChildren(...parts);
    bar.refresh();

    if (scrollPending) {
      scrollPending = false;
      const cur = container.querySelector<HTMLElement>(".dr-chg[data-current]");
      cur?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }

  // ── commands and keys ──

  // The keys, kept few: ↑ ↓ move, ↩ accepts, ⌫ rejects, ⌘Z undoes a decision, and the keys
  // every tool shares (⌘↩ replace, ⌘C copy, ⌘R again, Esc close). The rest is a click away.
  const commands = (): CommandSpec[] => {
    if (!snapshot) return [];
    const current = phase();
    const list: CommandSpec[] = [];
    if (current === "working") {
      list.push({ id: "cancel", label: strings.cancel, icon: "cancel", group: "run", run: () => view.cancel() });
    } else {
      // ⌘R. The error and stopped boxes have their own retry button, so no toolbar button.
      list.push(...retryCommand(view, snapshot).map((c) => ({ ...c, toolbar: false })));
    }
    const s = current === "review" ? session : null;
    if (s) {
      const last = s.changes.length - 1;
      list.push(
        {
          id: "previous",
          toolbar: false,
          label: strings.previous,
          icon: "previous",
          enabled: s.current > 0,
          shortcut: { key: "ArrowUp" },
          group: "navigate",
          run: () => move(-1),
        },
        {
          id: "next",
          toolbar: false,
          label: strings.next,
          icon: "next",
          enabled: s.current < last,
          shortcut: { key: "ArrowDown" },
          group: "navigate",
          run: () => move(1),
        },
        {
          id: "accept",
          label: strings.accept,
          icon: "accept",
          toolbar: false,
          shortcut: { key: "Enter" },
          group: "decide",
          run: () => decide("accepted"),
        },
        {
          id: "reject",
          label: strings.reject,
          icon: "reject",
          toolbar: false,
          shortcut: { key: "Backspace" },
          aliases: [{ key: "Delete" }],
          group: "decide",
          run: () => decide("rejected"),
        },
        {
          id: "explain",
          label: strings.explain,
          icon: "explain",
          toolbar: false,
          enabled: canExplain(s.currentChange),
          shortcut: { key: "e" },
          group: "decide",
          run: () => void explain(s.currentChange),
        },
      );

      const notAll = (decision: "accepted" | "rejected"): boolean => s.changes.some((c) => s.decision(c.id) !== decision);
      // The toolbar: Accept all, Explain all and Replace original. These have no keys.
      list.push(
        {
          id: "accept-all",
          label: strings.acceptAll,
          icon: "accept-all",
          enabled: notAll("accepted"),
          group: "all",
          run: () => decideAll("accepted"),
        },
        {
          id: "explain-all",
          label: strings.explainAll,
          icon: "explain-all",
          enabled: s.changes.some((c) => canExplain(c)),
          group: "all",
          run: () => void explainAll(),
        },
        {
          id: "undo",
          label: strings.undo,
          icon: "undo",
          enabled: s.canUndo,
          shortcut: { key: "z", mod: true },
          group: "all",
          toolbar: false,
          run: undo,
        },
      );
    }
    const canReplace = s !== null && allowed("replace-selection") && snapshot?.state.input.source === "selection";
    if (canReplace) {
      list.push({
        id: "replace",
        label: strings.replace,
        icon: "replace",
        primary: true,
        shortcut: SHORTCUTS.replace,
        group: "output",
        run: () => void runAction("replace-selection"),
      });
    }
    // Copy lives in the first card's top-right corner; ⌘C copies the result unless text is selected.
    if (allowed("copy") && (current === "review" || current === "identical")) {
      list.push({
        id: "copy",
        label: strings.copy,
        icon: "copy",
        toolbar: false,
        shortcut: SHORTCUTS.copy,
        group: "output",
        run: () => void runAction("copy"),
      });
    }
    if (allowed("close")) {
      list.push(...closeCommand(view, snapshot).map((c) => ({ ...c, label: strings.close, toolbar: false, run: () => void runAction("close") })));
    }
    return list;
  };
  const params = (current: ViewSnapshot): string[] => stringListProp(current, "params");
  const bar = createCommandBar(view, { container: toolbar, commands, params, mac });

  /** The snapshot the review was last drawn from, without `followUp`. */
  let drawnKey = "";
  const unsubscribe = view.subscribe((next) => {
    snapshot = next;
    // A question and its streaming answer change only `followUp`: the review
    // (decisions, current change, an explanation, an edit in progress) is not
    // redrawn for them.
    const { followUp: _followUp, ...rest } = next;
    const key = JSON.stringify(rest);
    if (key !== drawnKey) {
      drawnKey = key;
      render();
    }
    thread.update(next);
  });
  const stopResize = view.autoResize(container);

  return {
    destroy() {
      unsubscribe();
      stopResize();
      bar.destroy();
      thread.destroy();
      if (copyTimer) clearTimeout(copyTimer);
      container.remove();
    },
  };
}
