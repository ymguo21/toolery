/** The conversation of a "thread" follow-up, drawn below a view's result. */

import type { FollowUpPending, FollowUpTurn, JsonObject, TooleryView, ViewSnapshot } from "@toolery/protocol";
import { hostMarkdown } from "./markdown-parts.ts";
import { errorText, t } from "./i18n.ts";
import { el } from "./ui.ts";
import type { MarkdownView } from "./view.ts";

/** One question and its answer. */
class ThreadItem {
  readonly element = el("div", { class: "tb-thread-turn" });
  private readonly question = el("p", { class: "tb-thread-question" });
  private readonly answer = el("div", { class: "tb-card tb-thread-answer", attrs: { hidden: "" } });
  private readonly status = el("div", { class: "tb-status tb-thread-status", attrs: { hidden: "", role: "status" } });
  private readonly markdown: MarkdownView;
  /** What the item was last drawn from. */
  key = "";

  constructor(
    view: TooleryView,
    readonly instruction: string,
  ) {
    const content = el("div", { class: "tb-content" });
    this.answer.append(content);
    this.question.textContent = instruction;
    this.element.append(this.question, this.answer, this.status);
    this.markdown = hostMarkdown(content, view);
  }

  /** Draws a completed turn, or the pending one (`pending` set). */
  update(output: JsonObject | undefined, pending: FollowUpPending | null, locale: string): void {
    const text = typeof output?.text === "string" ? output.text : "";
    const running = pending?.status === "running";
    const key = JSON.stringify([text, pending?.status ?? null, pending?.error?.code ?? null, locale]);
    if (key === this.key) return;
    this.key = key;
    this.answer.hidden = text === "";
    if (text !== "") this.markdown.update(text, { streaming: running });
    this.status.classList.remove("tb-thread-error");
    if (running && text === "") {
      this.status.hidden = false;
      this.status.replaceChildren(el("span", { class: "tb-spinner" }), el("span", { text: t(locale, "answering") }));
    } else if (pending?.status === "error") {
      const cancelled = pending.error?.code === "cancelled";
      this.status.hidden = false;
      this.status.classList.toggle("tb-thread-error", !cancelled);
      this.status.replaceChildren(el("span", { text: cancelled ? t(locale, "cancelled") : errorText(locale, pending.error?.code ?? "unknown") }));
    } else {
      this.status.hidden = true;
      this.status.replaceChildren();
    }
  }

  destroy(): void {
    this.markdown.destroy();
    this.element.remove();
  }
}

/**
 * The questions and answers of a "thread" follow-up (`snapshot.followUp`):
 * each question, each answer as Markdown, the pending one streaming, a
 * failed or stopped one with what happened. Hidden when there is nothing to
 * show or the tool's follow-up is not a thread. The input field belongs to
 * the host, so this draws none.
 *
 *     const thread = new FollowUpThread(view);
 *     container.append(resultCard, thread.element);
 *     view.subscribe((snapshot) => thread.update(snapshot));
 */
export class FollowUpThread {
  readonly element = el("section", { class: "tb-thread", attrs: { hidden: "" } });
  private items: ThreadItem[] = [];
  private pending: ThreadItem | null = null;

  constructor(private readonly view: TooleryView) {}

  update(snapshot: ViewSnapshot): void {
    const followUp = snapshot.followUp;
    const turns: FollowUpTurn[] = followUp?.mode === "thread" ? followUp.turns : [];
    const pending = followUp?.mode === "thread" ? followUp.pending : null;
    const { locale } = snapshot;
    this.element.setAttribute("aria-label", t(locale, "followUps"));

    const items: ThreadItem[] = [];
    turns.forEach((turn, index) => {
      let item = this.items[index];
      if (item?.instruction !== turn.instruction) {
        item?.destroy();
        // The answer that was streaming becomes this turn, so it is not drawn again.
        if (this.pending && index === this.items.length && this.pending.instruction === turn.instruction) {
          item = this.pending;
          this.pending = null;
        } else {
          item = new ThreadItem(this.view, turn.instruction);
        }
      }
      item.update(turn.output, null, locale);
      items.push(item);
    });
    for (const stale of this.items.slice(items.length)) if (!items.includes(stale)) stale.destroy();
    this.items = items;

    /** A question that just appeared, to bring into view once it is in the page. */
    let appeared: ThreadItem | null = null;
    if (pending) {
      if (this.pending?.instruction !== pending.instruction) {
        this.pending?.destroy();
        this.pending = new ThreadItem(this.view, pending.instruction);
        appeared = this.pending;
      }
      this.pending.update(pending.output, pending, locale);
    } else {
      this.pending?.destroy();
      this.pending = null;
    }
    const children = this.pending ? [...items, this.pending] : items;
    children.forEach((item, index) => {
      if (this.element.children[index] !== item.element) this.element.insertBefore(item.element, this.element.children[index] ?? null);
    });
    this.element.hidden = children.length === 0;
    // In a panel already at its full height the new question would be below the fold:
    // show it, so the answer is seen to start. Only when it appears, not on each streamed part.
    if (appeared && typeof appeared.element.scrollIntoView === "function") appeared.element.scrollIntoView({ block: "nearest" });
  }

  destroy(): void {
    for (const item of this.items) item.destroy();
    this.pending?.destroy();
    this.items = [];
    this.pending = null;
  }
}
