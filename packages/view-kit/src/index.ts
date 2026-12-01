/**
 * @toolery/view-kit: what a view page is made of. Markdown, math and code
 * rendering, the page pieces of `@toolery/view-kit/page`, and Markdown wired
 * to the host. Runs in a browser; the production target is WKWebView.
 *
 * Entry points:
 *   @toolery/view-kit            everything below
 *   @toolery/view-kit/page       page pieces without Markdown or KaTeX
 *   @toolery/view-kit/math       KaTeX rendering without Markdown
 *   @toolery/view-kit/testing    a harness that drives a view in tests
 *   @toolery/view-kit/styles/*   base.css (tokens, controls, cards, Markdown, KaTeX), tokens.css, commandbar.css
 */

export { renderMarkdown, renderMarkdownBlocks, type RenderOptions, type RenderedBlock } from "./markdown.ts";
export { normalizeMathDelimiters } from "./normalize.ts";
export { renderMath, hydrateStyles, adaptTex, type MathResult } from "./math.ts";
export { scanMath, normalizeNewlines, BARE_ENVIRONMENTS, type MathSpan, type PendingMath, type ScanResult, type ScanOptions } from "./scan.ts";
export { createMarkdownView, type MarkdownView, type MarkdownViewOptions } from "./view.ts";
export { hostMarkdown, ReasoningBlock } from "./markdown-parts.ts";
export { FollowUpThread } from "./follow-up.ts";
export { healStreamingMarkdown, holdBackTableHeader } from "./heal.ts";
export { highlightCode, isHighlightable } from "./highlight.ts";
export { isAllowedUrl } from "./sanitize.ts";
export { setHtml, interceptLinks, decorateCodeBlocks } from "./dom.ts";
export * from "./page.ts";
export { escapeHtml } from "./html.ts";
export * as constants from "./constants.ts";
