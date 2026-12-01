/**
 * `@toolery/view-kit/math`: KaTeX rendering for a view that shows formulas
 * without Markdown. Insert the HTML with `setHtml`, so the formula styles
 * apply under a Content-Security-Policy without `'unsafe-inline'`.
 */

export { renderMath, adaptTex, type MathResult } from "./math.ts";
export { setHtml } from "./dom.ts";
