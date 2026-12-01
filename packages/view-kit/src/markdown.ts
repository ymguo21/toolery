import MarkdownIt, { type Env, type Token } from "markdown-it";
import { healStreamingMarkdown } from "./heal.ts";
import { highlightCode } from "./highlight.ts";
import { escapeHtml } from "./html.ts";
import { renderMath } from "./math.ts";
import { sanitizeToFragment, serializeFragment } from "./sanitize.ts";
import { normalizeNewlines, scanMath, type MathSpan, type PendingMath } from "./scan.ts";

export interface RenderOptions {
  /** The text is still growing: tolerate half-written syntax at the end. */
  streaming?: boolean;
  /** A single line break inside a paragraph is shown as a line break (Markdown's "hard breaks"), not as a space. */
  breaks?: boolean;
}

/** One top-level Markdown block, rendered and sanitized. */
export interface RenderedBlock {
  /** Equal keys mean equal HTML, so a view can keep the existing DOM. */
  key: string;
  html: string;
}

const OPEN = "\uE000";
const CLOSE = "\uE001";
const PENDING_ID = "p";
const PLACEHOLDER = /\uE000([0-9a-z]+)\uE001/g;

/** Two parsers that differ only in `breaks`. */
const md = createParser(false);
const mdBreaks = createParser(true);

function createParser(breaks: boolean): InstanceType<typeof MarkdownIt> {
  const parser = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks });
  parser.core.ruler.push("tb_table_align", alignTableCells);
  parser.renderer.rules.fence = renderFence;
  return parser;
}

// Table cell alignment arrives as `style`, which the sanitizer drops; use a class instead.
function alignTableCells(state: { tokens: Token[] }): void {
  for (const token of state.tokens) {
    if (token.type !== "th_open" && token.type !== "td_open") continue;
    const style = token.attrGet("style");
    if (!style) continue;
    token.attrs = (token.attrs ?? []).filter(([name]) => name !== "style");
    const align = /text-align:\s*(left|right|center)/.exec(String(style));
    if (align) token.attrJoin("class", `tb-align-${align[1]!}`);
  }
}

function renderFence(tokens: Token[], idx: number): string {
  const token = tokens[idx]!;
  const language = (token.info.trim().split(/\s+/)[0] ?? "").toLowerCase().replace(/[^a-z0-9_+#.-]/g, "");
  const unclosed = (token.meta as { unclosed?: boolean } | null)?.unclosed === true;
  const code = token.content.replace(/\n$/, "");
  const body = unclosed ? escapeHtml(code) : highlightCode(code, language);
  const classes = ["hljs", language ? `language-${language}` : "", unclosed ? "tb-code-incomplete" : ""].filter(Boolean);
  return `<pre class="tb-code"><code class="${classes.join(" ")}">${body}</code></pre>\n`;
}

interface Prepared {
  source: string;
  math: Map<string, MathSpan | PendingMath>;
  openFence: boolean;
}

/** Scans math, swaps it for placeholders and, when streaming, heals the tail. */
function prepare(text: string, streaming: boolean): Prepared {
  const clean = normalizeNewlines(text).replace(/[\uE000\uE001]/g, "\uFFFD");
  const scan = scanMath(clean, { streaming });
  const math = new Map<string, MathSpan | PendingMath>();
  let source = "";
  let cursor = 0;
  scan.spans.forEach((span, index) => {
    const id = index.toString(36);
    math.set(id, span);
    source += clean.slice(cursor, span.start) + OPEN + id + CLOSE;
    cursor = span.end;
  });
  if (scan.pending) {
    math.set(PENDING_ID, scan.pending);
    source += clean.slice(cursor, scan.pending.start) + OPEN + PENDING_ID + CLOSE;
    cursor = clean.length;
  }
  source += clean.slice(cursor);
  if (streaming && !scan.openFence) source = healStreamingMarkdown(source);
  return { source, math, openFence: scan.openFence };
}

const blockCache = new Map<string, string>();
const BLOCK_CACHE_SIZE = 500;

/**
 * Renders Markdown to sanitized HTML, block by block. Math and code are
 * rendered; raw HTML is shown as text; links are kept only for http, https
 * and mailto; remote images become `a.tb-image-link` placeholders.
 * Math markup carries `data-tb-style` instead of `style` (see `setHtml`).
 */
export function renderMarkdownBlocks(text: string, options: RenderOptions = {}): RenderedBlock[] {
  const streaming = options.streaming ?? false;
  const parser = options.breaks ? mdBreaks : md;
  const prepared = prepare(text, streaming);
  const env: Env = {};
  const tokens = parser.parse(prepared.source, env);
  if (prepared.openFence) {
    for (let i = tokens.length - 1; i >= 0; i--) {
      const token = tokens[i]!;
      if (token.type === "fence") {
        token.meta = { unclosed: true };
        break;
      }
    }
  }
  const lines = prepared.source.split("\n");
  const references = env.references && Object.keys(env.references).length ? JSON.stringify(env.references) : "";
  const blocks: RenderedBlock[] = [];
  for (const slice of topLevelBlocks(tokens)) {
    const first = slice[0]!;
    const map = first.map;
    const sourceText = map ? lines.slice(map[0], map[1]).join("\n") : slice.map((t) => t.content).join("\n");
    const unclosed = slice.some((t) => (t.meta as { unclosed?: boolean } | null)?.unclosed === true);
    const key = expandPlaceholders(sourceText, prepared.math) + (unclosed ? "\u0000open" : "") + (references ? `\u0000${references}` : "") + (options.breaks ? "\u0000br" : "");
    let html = blockCache.get(key);
    if (html === undefined) {
      html = finalize(parser.renderer.render(slice, parser.options, env), prepared.math);
      blockCache.set(key, html);
      if (blockCache.size > BLOCK_CACHE_SIZE) blockCache.delete(blockCache.keys().next().value as string);
    }
    blocks.push({ key, html });
  }
  return blocks;
}

/** Renders Markdown to one sanitized HTML string. See `renderMarkdownBlocks`. */
export function renderMarkdown(text: string, options: RenderOptions = {}): string {
  return renderMarkdownBlocks(text, options)
    .map((block) => block.html)
    .join("");
}

/** Splits the token stream into top-level blocks (paragraph, list, table, fence…). */
function topLevelBlocks(tokens: Token[]): Token[][] {
  const blocks: Token[][] = [];
  let current: Token[] = [];
  for (const token of tokens) {
    current.push(token);
    if (token.level === 0 && token.nesting <= 0) {
      blocks.push(current);
      current = [];
    }
  }
  if (current.length) blocks.push(current);
  return blocks;
}

function expandPlaceholders(text: string, math: Map<string, MathSpan | PendingMath>): string {
  return text.replace(PLACEHOLDER, (whole, id: string) => {
    const span = math.get(id);
    return span ? `${OPEN}${span.display ? "D" : "I"}${id === PENDING_ID ? "P" : ""}${span.raw}${CLOSE}` : whole;
  });
}

/** Sanitizes rendered Markdown, then inserts math, which is trusted KaTeX output. */
function finalize(html: string, math: Map<string, MathSpan | PendingMath>): string {
  const fragment = sanitizeToFragment(html);
  const doc = fragment.ownerDocument;
  // Attribute values (image alt, link title) get the formula source as text.
  for (const element of Array.from(fragment.querySelectorAll("*"))) {
    for (const attr of Array.from(element.attributes)) {
      if (attr.value.includes(OPEN)) {
        element.setAttribute(attr.name, attr.value.replace(PLACEHOLDER, (w, id: string) => math.get(id)?.raw ?? ""));
      }
    }
  }
  const walker = doc.createTreeWalker(fragment, 4 /* NodeFilter.SHOW_TEXT */);
  const textNodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if ((node as Text).data.includes(OPEN)) textNodes.push(node as Text);
  }
  for (const node of textNodes) {
    const parts = node.data.split(PLACEHOLDER);
    const replacement = doc.createDocumentFragment();
    parts.forEach((part, index) => {
      if (index % 2 === 0) {
        if (part) replacement.appendChild(doc.createTextNode(part));
        return;
      }
      const span = math.get(part);
      if (!span) return;
      const template = doc.createElement("template");
      template.innerHTML = mathMarkup(part === PENDING_ID, span);
      replacement.appendChild(template.content);
    });
    node.replaceWith(replacement);
  }
  return serializeFragment(fragment);
}

function mathMarkup(isPending: boolean, span: MathSpan | PendingMath): string {
  if (isPending) {
    const kind = span.display ? "tb-math-pending tb-math-pending-display" : "tb-math-pending";
    return `<span class="${kind}">${escapeHtml(span.raw)}</span>`;
  }
  const result = renderMath(span.tex, { display: span.display });
  if (result.error === null) return result.html;
  const kind = span.display ? "tb-math-error tb-math-error-display" : "tb-math-error";
  return `<code class="${kind}" title="${escapeHtml(result.error)}">${escapeHtml(span.raw)}</code>`;
}
