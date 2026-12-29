/** Markdown pieces of a view page: Markdown wired to the host, and the reasoning block. */

import type { TooleryView } from "@toolery/protocol";
import type { AnswerRenderer } from "./follow-up.ts";
import { createMarkdownView, type MarkdownView, type MarkdownViewOptions } from "./view.ts";
import { copyText, el, openUrl } from "./ui.ts";
import { t } from "./i18n.ts";

/** A Markdown area whose links go to the host and whose code blocks can be copied. */
export function hostMarkdown(element: HTMLElement, view: TooleryView, options: Pick<MarkdownViewOptions, "onRender"> = {}): MarkdownView {
  return createMarkdownView(element, {
    ...options,
    coalesce: true,
    onOpenUrl: (url) => openUrl(view, url),
    onCopyCode: (code) => void copyText(view, view.snapshot, code),
    copyCodeLabel: () => t(view.snapshot?.locale ?? "en", "copyCode"),
  });
}

/** Follow-up answers as Markdown through the host, for `new FollowUpThread({ renderAnswer: markdownAnswers(view) })`. */
export function markdownAnswers(view: TooleryView): (element: HTMLElement) => AnswerRenderer {
  return (element) => {
    const markdown = hostMarkdown(element, view);
    return { update: (text, streaming) => markdown.update(text, { streaming }), destroy: () => markdown.destroy() };
  };
}

/** Collapsed-by-default block for the model's reasoning. Hidden when there is none. */
export class ReasoningBlock {
  readonly element = el("details", { class: "tb-reasoning", attrs: { hidden: "" } });
  private readonly summary = el("summary");
  private readonly body = el("div", { class: "tb-reasoning-body" });
  private readonly markdown: MarkdownView;

  constructor(view: TooleryView) {
    this.element.append(this.summary, this.body);
    this.markdown = hostMarkdown(this.body, view);
  }

  update(reasoning: string | null, thinking: boolean, locale: string): void {
    this.element.hidden = !reasoning;
    this.summary.textContent = t(locale, thinking ? "thinking" : "reasoning");
    if (reasoning) this.markdown.update(reasoning, { streaming: thinking });
  }
}

