/**
 * The layout of a dictionary entry: the headword with its pronunciation, the
 * senses, and the examples, which go in the well. The entry arrives as
 * Markdown, so its parts are told apart by their form (Explain's prompt asks
 * for it), never by their words:
 *
 *     ### run /rʌn/
 *     - *verb* to move fast on foot
 *
 *     **Examples**
 *     I run every morning.
 *     我每天早上跑步。
 *
 * Only classes and wrapping `<span>`s are added, so the text stays the same
 * and the Markdown renderer can go on replacing single blocks as they stream.
 */

import { el } from "../../src/page.ts";

const EXAMPLE = "tb-entry-example";

/**
 * Lays out `content`, rendered Markdown, when its first heading is an h3 in
 * which `headword` finds one; otherwise removes the layout. Call it after
 * every render.
 */
export function layOutEntry(content: HTMLElement, headword: (heading: HTMLElement) => string | null): void {
  const first = content.querySelector<HTMLElement>("h1, h2, h3, h4");
  const word = first?.tagName === "H3" ? headword(first) : null;
  const heading = word === null ? null : first;
  content.classList.toggle("tb-entry", heading !== null);
  const blocks = Array.from(content.children);
  const examples = heading ? exampleBlocks(blocks, heading) : [];
  for (const block of blocks) {
    const index = examples.indexOf(block);
    block.classList.toggle(EXAMPLE, index >= 0);
    block.classList.toggle(`${EXAMPLE}-first`, index === 0);
    block.classList.toggle(`${EXAMPLE}-last`, index >= 0 && index === examples.length - 1);
  }
  for (const list of content.querySelectorAll("ul, ol")) {
    list.classList.toggle("tb-entry-senses", heading !== null && !list.closest(`.${EXAMPLE}`) && isSenseList(list));
  }
  if (!heading || word === null) return;
  markPronunciation(heading, word);
  for (const block of examples) for (const lines of block.querySelectorAll("p, li")) markTranslations(lines);
}

/** The blocks of the examples: from the first paragraph after the senses that opens in bold, up to the next heading. */
function exampleBlocks(blocks: Element[], heading: HTMLElement): Element[] {
  const from = blocks.findIndex((block) => block.contains(heading));
  const senses = blocks.findIndex((block, index) => index > from && block.querySelector("ul, ol") !== null);
  if (senses < 0) return [];
  const start = blocks.findIndex((block, index) => {
    const paragraph = index > senses ? block.firstElementChild : null;
    return paragraph?.tagName === "P" && paragraph.firstChild?.nodeName === "STRONG";
  });
  if (start < 0) return [];
  const end = blocks.findIndex((block, index) => index > start && block.querySelector("h1, h2, h3, h4, hr") !== null);
  return blocks.slice(start, end < 0 ? undefined : end);
}

/** Every item of a list of senses opens with its part of speech, in italics. */
function isSenseList(list: Element): boolean {
  const items = Array.from(list.children);
  return items.length > 0 && items.every((item) => firstContent(item)?.nodeName === "EM");
}

function firstContent(parent: Node): Node | null {
  for (const node of parent.childNodes) if (node.nodeType !== 3 || node.textContent?.trim()) return node;
  return null;
}

/** Puts what follows the headword (its pronunciation, a note beside it) in spans of its own. */
function markPronunciation(heading: HTMLElement, word: string): void {
  if (heading.querySelector(".tb-entry-sound")) return;
  const start = heading.textContent?.indexOf(word) ?? -1;
  if (start < 0) return;
  const at = start + word.length;
  let seen = 0;
  for (const node of Array.from(heading.childNodes)) {
    const length = node.textContent?.length ?? 0;
    if ((node as Element).tagName === "BUTTON") break;
    let rest: Node | null = node;
    if (seen + length <= at) rest = null;
    else if (seen < at) rest = node.nodeType === 3 ? (node as Text).splitText(at - seen) : null;
    seen += length;
    if (!rest || rest.textContent === "") continue;
    const span = el("span", { class: "tb-entry-sound" });
    heading.replaceChild(span, rest);
    span.append(rest);
  }
}

/** Whether a line is a bold label and nothing else; its colon may stand outside the bold text. */
function isLabel([first, ...rest]: Node[]): boolean {
  return first?.nodeName === "STRONG" && rest.every((node) => /^[\s:：-]*$/.test(node.textContent ?? ""));
}

/**
 * An example is a sentence and, on the next line, its translation. The lines
 * of `parent` are taken in pairs, after a bold label on a line of its own, and
 * the second of each pair is wrapped.
 */
function markTranslations(parent: Element): void {
  if (parent.querySelector("p, ul, ol, .tb-entry-translation")) return;
  const lines: Node[][] = [[]];
  for (let node = parent.firstChild; node; ) {
    let next: ChildNode | null = node.nextSibling;
    if (node.nodeName === "BR") lines.push([]);
    else if (node.nodeType === 3 && node.textContent!.includes("\n")) {
      const text = node as Text;
      const at = text.data.indexOf("\n");
      // The line break stays outside the wrapped lines.
      const rest = text.splitText(at);
      if (text.data !== "") lines.at(-1)!.push(text);
      const after = rest.splitText(1);
      lines.push([]);
      next = after;
    } else if (node.textContent !== "") lines.at(-1)!.push(node);
    node = next;
  }
  const written = lines.filter((line) => line.some((node) => node.textContent?.trim()));
  if (written[0] && isLabel(written[0])) written.shift();
  written.forEach((line, index) => {
    if (index % 2 === 0) return;
    const span = el("span", { class: "tb-entry-translation" });
    parent.insertBefore(span, line[0]!);
    span.append(...line);
  });
}
