/**
 * The follow-up conversation of a panel, drawn below a view's result. No
 * Markdown here: a view that renders Markdown passes `renderAnswer`
 * (`markdownAnswers` from `@toolery/view-kit`); without it, answers are plain text.
 */

import type { ErrorInfo, FollowUpPending, FollowUpTurn, ViewSnapshot } from "@toolery/protocol";
import { errorText, t } from "./i18n.ts";
import { el } from "./ui.ts";

/** Draws the text of an answer into the element it was made for. */
export interface AnswerRenderer {
  update(text: string, streaming: boolean): void;
  destroy(): void;
}

export interface FollowUpThreadOptions {
  /** Makes the renderer of one answer. Default: plain text with its line breaks. */
  renderAnswer?: (element: HTMLElement) => AnswerRenderer;
}

function plainAnswers(element: HTMLElement): AnswerRenderer {
  element.classList.add("tb-thread-plain");
  return {
    update: (text) => {
      element.textContent = text;
    },
    destroy: () => {},
  };
}

/** What one item shows: a completed message, or the pending one. */
type ItemState =
  | { turn: FollowUpTurn }
  | { pending: FollowUpPending };

/** One message: the user's instruction, then the answer, or one line about the revision. */
class ThreadItem {
  readonly element = el("div", { class: "tb-thread-turn" });
  private readonly question = el("p", { class: "tb-thread-question" });
  private readonly answer = el("div", { class: "tb-card tb-thread-answer", attrs: { hidden: "" } });
  private readonly status = el("div", { class: "tb-status tb-thread-status", attrs: { hidden: "", role: "status" } });
  private readonly renderer: AnswerRenderer;
  /** What the item was last drawn from. */
  private key = "";

  constructor(
    readonly instruction: string,
    renderAnswer: (element: HTMLElement) => AnswerRenderer,
  ) {
    const content = el("div", { class: "tb-content" });
    this.answer.append(content);
    this.question.textContent = instruction;
    this.element.append(this.question, this.answer, this.status);
    this.renderer = renderAnswer(content);
  }

  update(state: ItemState, locale: string): void {
    const key = JSON.stringify([state, locale]);
    if (key === this.key) return;
    this.key = key;
    const turn = "turn" in state ? state.turn : null;
    const pending = "pending" in state ? state.pending : null;
    const kind = turn ? turn.kind : (pending?.kind ?? null);
    const running = pending?.status === "running";
    const text = turn?.kind === "answer" ? turn.text : kind === "answer" ? (pending?.text ?? "") : "";
    this.element.dataset.kind = kind ?? "pending";
    this.element.classList.toggle("tb-thread-undone", turn?.kind === "revision" && turn.undone === true);

    this.answer.hidden = text === "";
    if (text !== "") this.renderer.update(text, running);

    this.status.classList.remove("tb-thread-error", "tb-thread-revision");
    const line = (...parts: (Node | string)[]): void => {
      this.status.hidden = false;
      this.status.replaceChildren(...parts);
    };
    if (pending?.status === "error") {
      const error: ErrorInfo | undefined = pending.error;
      const stopped = error?.code === "cancelled";
      this.status.classList.toggle("tb-thread-error", !stopped);
      line(el("span", { text: stopped ? t(locale, "cancelled") : errorText(locale, error?.code ?? "unknown") }));
    } else if (running && kind === "revision") {
      line(el("span", { class: "tb-spinner" }), el("span", { text: t(locale, "revising") }));
    } else if (running && text === "") {
      line(el("span", { class: "tb-spinner" }), el("span", { text: t(locale, kind === "answer" ? "answering" : "running") }));
    } else if (turn?.kind === "revision") {
      this.status.classList.add("tb-thread-revision");
      const parts: (Node | string)[] = [el("span", { class: "tb-thread-mark", text: t(locale, turn.undone ? "undone" : "resultUpdated") })];
      if (turn.note) parts.push(el("span", { class: "tb-thread-note", text: turn.note }));
      line(...parts);
    } else {
      this.status.hidden = true;
      this.status.replaceChildren();
    }
  }

  destroy(): void {
    this.renderer.destroy();
    this.element.remove();
  }
}

/**
 * The follow-up conversation (`snapshot.followUp`): each message the user
 * sent, with its answer (Markdown when `renderAnswer` renders it), or one
 * line saying the result was updated (and how, dimmed when undone); the
 * message in progress as it streams; a failed or stopped one with what
 * happened. Hidden while there is nothing to show. The input field and the
 * undo control belong to the host, so this draws neither.
 *
 * Like a chat, the page follows the conversation: when a message appears it
 * scrolls to the bottom, and stays there while the answer streams in (and
 * while Markdown renders it), until the user scrolls up; scrolling back to
 * the bottom follows again.
 *
 *     const thread = new FollowUpThread({ renderAnswer: markdownAnswers(view) });
 *     container.append(resultCard, thread.element);
 *     view.subscribe((snapshot) => thread.update(snapshot));
 */
export class FollowUpThread {
  readonly element = el("section", { class: "tb-thread", attrs: { hidden: "" } });
  private readonly divider = el("div", { class: "tb-thread-divider", attrs: { "aria-hidden": "true" } });
  private items: ThreadItem[] = [];
  private pending: ThreadItem | null = null;
  private readonly renderAnswer: (element: HTMLElement) => AnswerRenderer;
  /** The page is kept at the bottom as the conversation grows. */
  private following = false;
  private readonly observer: ResizeObserver | null;
  private readonly onScroll = (): void => {
    this.following = this.atBottom();
  };

  constructor(options: FollowUpThreadOptions = {}) {
    this.renderAnswer = options.renderAnswer ?? plainAnswers;
    // The answer grows after `update` too (Markdown renders on the next frame): follow the size.
    const Observer = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    this.observer = Observer ? new Observer(() => this.keepAtBottom()) : null;
    this.observer?.observe(this.element);
    globalThis.addEventListener?.("scroll", this.onScroll, { passive: true });
  }

  /** What scrolls the page. */
  private scroller(): Element | null {
    return this.element.ownerDocument?.scrollingElement ?? null;
  }

  /** At the bottom, give or take a line. */
  private atBottom(): boolean {
    const page = this.scroller();
    return !page || page.scrollHeight - page.scrollTop - page.clientHeight < 48;
  }

  private keepAtBottom(): void {
    const page = this.scroller();
    if (this.following && page) page.scrollTop = page.scrollHeight;
  }

  update(snapshot: ViewSnapshot): void {
    const turns = snapshot.followUp?.turns ?? [];
    const pending = snapshot.followUp?.pending ?? null;
    const { locale } = snapshot;
    this.element.setAttribute("aria-label", t(locale, "followUps"));
    this.divider.textContent = t(locale, "followUpDivider");

    const items: ThreadItem[] = [];
    turns.forEach((turn, index) => {
      let item = this.items[index];
      if (item?.instruction !== turn.instruction) {
        item?.destroy();
        // The message that was in progress becomes this turn, so it is not drawn again.
        if (this.pending && index === this.items.length && this.pending.instruction === turn.instruction) {
          item = this.pending;
          this.pending = null;
        } else {
          item = new ThreadItem(turn.instruction, this.renderAnswer);
        }
      }
      item.update({ turn }, locale);
      items.push(item);
    });
    for (const stale of this.items.slice(items.length)) if (!items.includes(stale)) stale.destroy();
    this.items = items;

    /** A message that just appeared, to bring into view once it is in the page. */
    let appeared: ThreadItem | null = null;
    if (pending) {
      if (this.pending?.instruction !== pending.instruction) {
        this.pending?.destroy();
        this.pending = new ThreadItem(pending.instruction, this.renderAnswer);
        appeared = this.pending;
      }
      this.pending.update({ pending }, locale);
    } else {
      this.pending?.destroy();
      this.pending = null;
    }
    const children = this.pending ? [...items, this.pending] : items;
    if (children.length === 0) {
      this.divider.remove();
    } else {
      if (this.element.firstChild !== this.divider) this.element.insertBefore(this.divider, this.element.firstChild);
      children.forEach((item, index) => {
        const slot = index + 1;
        if (this.element.children[slot] !== item.element) this.element.insertBefore(item.element, this.element.children[slot] ?? null);
      });
    }
    this.element.hidden = children.length === 0;
    // A new message: follow the conversation from here, so its answer is seen as it streams.
    if (appeared) this.following = true;
    this.keepAtBottom();
  }

  destroy(): void {
    this.observer?.disconnect();
    globalThis.removeEventListener?.("scroll", this.onScroll);
    for (const item of this.items) item.destroy();
    this.pending?.destroy();
    this.items = [];
    this.pending = null;
  }
}
