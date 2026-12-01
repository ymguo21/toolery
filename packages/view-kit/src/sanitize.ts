import { MAX_DATA_IMAGE_URL_LENGTH } from "./constants.ts";

/**
 * Elements Markdown may produce. Anything else is unwrapped (its text kept),
 * except the elements in DROP, which are removed with their content.
 */
const ALLOWED_TAGS = new Set([
  "a", "blockquote", "br", "code", "del", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "img",
  "li", "ol", "p", "pre", "s", "span", "strong", "sub", "sup", "table", "tbody", "td", "th", "thead", "tr", "ul",
]);

/** Removed together with everything inside them. */
const DROP_TAGS = new Set([
  "script", "style", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input", "button",
  "textarea", "select", "option", "svg", "math", "link", "meta", "base", "noscript", "template", "audio",
  "video", "source", "track", "canvas", "portal", "dialog", "title", "head",
]);

/** No `style`, no event handlers, no `data-*`, no `id` (ids could clobber globals). */
const ALLOWED_ATTR: { [tag: string]: Set<string> } = {
  "*": new Set(["class", "title"]),
  a: new Set(["href"]),
  img: new Set(["src", "alt"]),
  ol: new Set(["start"]),
};

const SAFE_LINK = /^(?:https?:|mailto:)/i;
const REMOTE = /^https?:\/\//i;
const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i;
const CLASS_NAME = /^[A-Za-z0-9_-]+$/;

/** True for addresses a view may hand to the host: http, https and mailto. */
export function isAllowedUrl(url: string): boolean {
  // Strip characters browsers ignore inside a scheme ("java\nscript:") before testing.
  return SAFE_LINK.test(url.replace(/[\u0000- \u007f-\u009f]/g, ""));
}

/**
 * Sanitizes HTML into a fragment with an allow-list, then applies the link
 * and image rules:
 *
 * - links other than http/https/mailto are unwrapped to their text;
 * - remaining links get `rel="noopener noreferrer"`;
 * - remote images become `a.tb-image-link` (a link the user can open), so
 *   nothing is fetched; small inline `data:` images stay; others become their alt text.
 *
 * Parsing happens inside a `<template>`, whose content is inert: scripts do
 * not run and images do not load while we work on it.
 */
export function sanitizeToFragment(html: string, doc: Document = document): DocumentFragment {
  const template = doc.createElement("template");
  template.innerHTML = html;
  const fragment = template.content;
  cleanChildren(fragment, doc);
  return fragment;
}

function cleanChildren(parent: ParentNode, doc: Document): void {
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === 3) continue; // text
    if (node.nodeType !== 1) {
      node.parentNode?.removeChild(node); // comments, processing instructions
      continue;
    }
    const element = node as Element;
    const tag = element.localName.toLowerCase();
    if (element.namespaceURI !== "http://www.w3.org/1999/xhtml" || DROP_TAGS.has(tag)) {
      element.remove();
      continue;
    }
    cleanChildren(element, doc);
    if (!ALLOWED_TAGS.has(tag)) {
      element.replaceWith(...Array.from(element.childNodes));
      continue;
    }
    cleanAttributes(element, tag);
    if (tag === "a") cleanLink(element);
    else if (tag === "img") cleanImage(element, doc);
  }
}

function cleanAttributes(element: Element, tag: string): void {
  const allowed = ALLOWED_ATTR[tag];
  for (const attr of Array.from(element.attributes)) {
    const name = attr.name.toLowerCase();
    if (!ALLOWED_ATTR["*"]!.has(name) && !allowed?.has(name)) {
      element.removeAttribute(attr.name);
      continue;
    }
    if (name === "class") {
      const classes = attr.value.split(/\s+/).filter((c) => CLASS_NAME.test(c));
      if (classes.length) element.setAttribute("class", classes.join(" "));
      else element.removeAttribute("class");
    }
    if (name === "start" && !/^-?\d{1,9}$/.test(attr.value)) element.removeAttribute(attr.name);
  }
}

function cleanLink(link: Element): void {
  const href = link.getAttribute("href") ?? "";
  if (!isAllowedUrl(href)) {
    link.replaceWith(...Array.from(link.childNodes));
    return;
  }
  link.setAttribute("href", href.trim());
  link.setAttribute("rel", "noopener noreferrer");
}

function cleanImage(image: Element, doc: Document): void {
  const src = (image.getAttribute("src") ?? "").trim();
  const alt = image.getAttribute("alt") ?? "";
  if (DATA_IMAGE.test(src) && src.length <= MAX_DATA_IMAGE_URL_LENGTH) return;
  if (REMOTE.test(src)) {
    const link = doc.createElement("a");
    link.className = "tb-image-link";
    link.setAttribute("href", src);
    link.setAttribute("rel", "noopener noreferrer");
    link.setAttribute("title", src);
    link.textContent = alt || hostOf(src);
    image.replaceWith(link);
    return;
  }
  image.replaceWith(doc.createTextNode(alt));
}

function hostOf(url: string): string {
  const match = /^https?:\/\/([^/?#]+)/i.exec(url);
  return match ? match[1]! : url;
}

/** Serializes a fragment back to an HTML string. */
export function serializeFragment(fragment: DocumentFragment): string {
  // Serialize inside the fragment's own (inert) document, so nothing is fetched.
  const container = (fragment.ownerDocument ?? document).createElement("div");
  container.appendChild(fragment);
  return container.innerHTML;
}
