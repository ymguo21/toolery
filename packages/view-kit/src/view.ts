import { LARGE_CONTENT_CHARS, SLOW_FRAME_INTERVAL_MS, SLOW_RENDER_MS } from "./constants.ts";
import { decorateCodeBlocks, interceptLinks, setHtml } from "./dom.ts";
import { renderMarkdownBlocks, type RenderOptions } from "./markdown.ts";

export interface MarkdownViewOptions {
  /** Called when the user clicks an http, https or mailto link. Without it links do nothing. */
  onOpenUrl?: (url: string) => void;
  /** Called by the copy button of a finished code block. Without it there is no button. */
  onCopyCode?: (code: string) => void;
  /** Label of the code copy button; a function is asked again on every render (for locale changes). */
  copyCodeLabel?: string | (() => string);
  /**
   * Coalesce streaming updates to at most one render per animation frame
   * (or per `SLOW_FRAME_INTERVAL_MS` after a slow render, or once the text is
   * longer than `LARGE_CONTENT_CHARS`). The first update
   * and every non-streaming update render at once. Default false.
   */
  coalesce?: boolean;
  /**
   * Called after every render, also a coalesced one that runs after `update`
   * returned. For what a view adds to the content: new blocks come without it.
   */
  onRender?: () => void;
}

export interface MarkdownView {
  /** Shows `text`. Blocks whose source has not changed keep their DOM nodes. */
  update(text: string, options?: RenderOptions): void;
  /** Renders a pending coalesced update now. */
  flush(): void;
  /** Removes listeners and content. */
  destroy(): void;
}

/**
 * Renders Markdown into `element` and keeps it updated with as little DOM
 * work as possible: when text grows at the end, the blocks before the first
 * changed block are left alone, so selection and scroll position survive.
 */
export function createMarkdownView(element: HTMLElement, options: MarkdownViewOptions = {}): MarkdownView {
  element.classList.add("tb-markdown");
  let rendered: { key: string; node: HTMLElement }[] = [];
  let pending: { text: string; options: RenderOptions } | null = null;
  let frame: number | null = null;
  let frameIsTimer = false;
  let interval = 0;
  let renderedOnce = false;
  const stopLinks = options.onOpenUrl ? interceptLinks(element, options.onOpenUrl) : () => {};
  const w = globalThis as { requestAnimationFrame?: (cb: () => void) => number; cancelAnimationFrame?: (id: number) => void };

  const copyLabel = (): string => {
    const value = options.copyCodeLabel;
    return typeof value === "function" ? value() : (value ?? "Copy");
  };

  const render = (text: string, renderOptions: RenderOptions): void => {
    const started = Date.now();
    const blocks = renderMarkdownBlocks(text, renderOptions);
    let same = 0;
    while (same < rendered.length && same < blocks.length && rendered[same]!.key === blocks[same]!.key) same++;
    for (const stale of rendered.splice(same)) stale.node.remove();
    for (const block of blocks.slice(same)) {
      const node = element.ownerDocument.createElement("div");
      node.className = "tb-block";
      setHtml(node, block.html);
      if (options.onCopyCode) decorateCodeBlocks(node, copyLabel(), options.onCopyCode);
      element.appendChild(node);
      rendered.push({ key: block.key, node });
    }
    element.classList.toggle("tb-streaming", renderOptions.streaming === true);
    const slow = Date.now() - started > SLOW_RENDER_MS || text.length > LARGE_CONTENT_CHARS;
    interval = slow ? SLOW_FRAME_INTERVAL_MS : 0;
    renderedOnce = true;
    options.onRender?.();
  };

  const cancelFrame = (): void => {
    if (frame === null) return;
    if (frameIsTimer) clearTimeout(frame);
    else w.cancelAnimationFrame?.(frame);
    frame = null;
  };

  const flush = (): void => {
    cancelFrame();
    if (!pending) return;
    const next = pending;
    pending = null;
    render(next.text, next.options);
  };

  return {
    update(text, renderOptions = {}) {
      pending = { text, options: renderOptions };
      const immediate = !options.coalesce || !renderOptions.streaming || !renderedOnce;
      if (immediate) {
        flush();
        return;
      }
      if (frame !== null) return;
      if (interval > 0 || !w.requestAnimationFrame) {
        frameIsTimer = true;
        frame = setTimeout(flush, interval || 16) as unknown as number;
      } else {
        frameIsTimer = false;
        frame = w.requestAnimationFrame(flush);
      }
    },
    flush,
    destroy() {
      cancelFrame();
      pending = null;
      stopLinks();
      for (const entry of rendered) entry.node.remove();
      rendered = [];
    },
  };
}
