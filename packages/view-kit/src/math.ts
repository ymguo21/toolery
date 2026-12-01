import katex from "katex";
import "katex/contrib/mhchem";
import { KATEX_MAX_EXPAND, KATEX_MAX_SIZE, MATH_CACHE_SIZE, MAX_FORMULA_CHARS } from "./constants.ts";
import { escapeHtml } from "./html.ts";

export interface MathResult {
  /**
   * Markup to insert. Inline styles are carried in `data-tb-style` attributes
   * instead of `style`, so a page whose CSP forbids inline styles still works;
   * insert it with `setHtml` (or call `hydrateStyles` afterwards). On failure
   * this is the escaped source in a `tb-math-error` element.
   */
  html: string;
  /** Why rendering failed, in words a user can read; null on success. */
  error: string | null;
}

/**
 * Renders one formula with KaTeX. Never throws.
 *
 * Before rendering, constructs KaTeX does not support but models often emit
 * are rewritten (see `adaptTex`). `\href`, `\url` and `\includegraphics` stay
 * disabled (`trust: false`).
 */
export function renderMath(tex: string, options: { display?: boolean } = {}): MathResult {
  const display = options.display ?? false;
  const key = `${display ? "D" : "I"}${tex}`;
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const result = renderUncached(tex, display);
  cache.set(key, result);
  if (cache.size > MATH_CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  return result;
}

const cache = new Map<string, MathResult>();

function renderUncached(tex: string, display: boolean): MathResult {
  const source = tex.trim();
  if (!source) return failure(tex, display, "Empty formula");
  if (source.length > MAX_FORMULA_CHARS) return failure(tex, display, "Formula is too long to render");
  const adapted = adaptTex(source, display);
  try {
    const markup = katex.renderToString(adapted.tex, {
      displayMode: adapted.display,
      throwOnError: true,
      strict: "ignore",
      trust: false,
      output: "htmlAndMathml",
      maxSize: KATEX_MAX_SIZE,
      maxExpand: KATEX_MAX_EXPAND,
      // A fresh object each time, so `\gdef` in one formula cannot leak into the next.
      macros: {},
    });
    const kind = adapted.display ? "tb-math-display" : "tb-math-inline";
    return { html: `<span class="tb-math ${kind}">${moveInlineStyles(markup)}</span>`, error: null };
  } catch (error) {
    return failure(tex, display, describeError(error));
  }
}

function failure(tex: string, display: boolean, error: string): MathResult {
  const tag = display ? "div" : "span";
  return {
    html: `<${tag} class="tb-math-error" title="${escapeHtml(error)}">${escapeHtml(tex)}</${tag}>`,
    error,
  };
}

/** KaTeX messages start with "KaTeX parse error: "; the rest names the problem and its position. */
function describeError(error: unknown): string {
  if (error instanceof katex.ParseError) return error.message.replace(/^KaTeX parse error:\s*/, "");
  if (error instanceof RangeError) return "Formula is nested too deeply";
  return error instanceof Error ? error.message : String(error);
}

/**
 * Rewrites constructs KaTeX does not support (KaTeX support table) into ones it does:
 *
 *   \label{…}, \require{…}   removed
 *   \eqref{x}, \ref{x}       \text{(x)}, \text{x}
 *   \mbox{…}                 \text{…}
 *   eqnarray(*)              array{rcl}
 *   \tag in inline math      rendered as display math instead
 */
export function adaptTex(tex: string, display: boolean): { tex: string; display: boolean } {
  let out = tex
    .replace(/\\(?:label|require)\{[^{}]*\}/g, "")
    .replace(/\\eqref\{([^{}]*)\}/g, "\\text{($1)}")
    .replace(/\\ref\{([^{}]*)\}/g, "\\text{$1}")
    .replace(/\\mbox(?![A-Za-z])/g, "\\text")
    .replace(/\\begin\{eqnarray\*?\}/g, "\\begin{array}{rcl}")
    .replace(/\\end\{eqnarray\*?\}/g, "\\end{array}");
  let mode = display;
  if (!mode && /\\tag\*?\{/.test(out)) mode = true;
  out = out.trim();
  return { tex: out, display: mode };
}

/**
 * Turns `style="…"` attributes in KaTeX markup into `data-tb-style="…"`.
 * KaTeX escapes `"` in text and attribute values, so the pattern only matches
 * real attributes.
 */
function moveInlineStyles(markup: string): string {
  return markup.replace(/ style="/g, ' data-tb-style="');
}

/**
 * Applies `data-tb-style` attributes inside `root` through the CSSOM
 * (`element.style.cssText`), which a Content Security Policy without
 * `'unsafe-inline'` does not block. Only elements inside `.tb-math` are
 * touched, because only renderMath produces them.
 */
export function hydrateStyles(root: ParentNode): void {
  for (const element of Array.from(root.querySelectorAll<HTMLElement | SVGElement>(".tb-math [data-tb-style]"))) {
    element.style.cssText = element.getAttribute("data-tb-style") ?? "";
    element.removeAttribute("data-tb-style");
  }
}

/** For tests. */
export function clearMathCache(): void {
  cache.clear();
}
