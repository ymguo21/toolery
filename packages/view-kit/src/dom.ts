import { hydrateStyles } from "./math.ts";
import { isAllowedUrl } from "./sanitize.ts";

/**
 * Inserts HTML produced by this package and applies the formula styles it
 * carries (see `hydrateStyles`). Use this instead of assigning `innerHTML`
 * directly, so math also looks right under a CSP without `'unsafe-inline'`.
 */
export function setHtml(element: Element, html: string): void {
  element.innerHTML = html;
  hydrateStyles(element);
}

/**
 * Stops links inside `root` from navigating. A click on an http, https or
 * mailto link calls `open` with its address; other links do nothing.
 * Returns a function that removes the listener.
 */
export function interceptLinks(root: HTMLElement, open: (url: string) => void): () => void {
  const onClick = (event: MouseEvent): void => {
    const target = event.target as Element | null;
    const link = target?.closest?.("a");
    if (!link || !root.contains(link)) return;
    event.preventDefault();
    const href = link.getAttribute("href") ?? "";
    if (isAllowedUrl(href)) open(href);
  };
  root.addEventListener("click", onClick);
  return () => root.removeEventListener("click", onClick);
}

/**
 * Adds a sleek header strip (language label + copy button) to every finished
 * code block under `root` that does not have one yet.
 */
export function decorateCodeBlocks(root: ParentNode, label: string, copy: (code: string) => void): void {
  for (const pre of Array.from(root.querySelectorAll<HTMLElement>("pre.tb-code"))) {
    if (pre.querySelector(".tb-code-copy")) continue;
    const code = pre.querySelector("code");
    if (!code || code.classList.contains("tb-code-incomplete")) continue;
    const doc = pre.ownerDocument;
    const header = doc.createElement("div");
    header.className = "tb-code-header";

    const langMatch = /\blanguage-([a-z0-9_+#.-]+)\b/i.exec(code.className);
    const lang = doc.createElement("span");
    lang.className = "tb-code-lang";
    lang.textContent = langMatch ? langMatch[1]! : "";

    const button = doc.createElement("button");
    button.type = "button";
    button.className = "tb-code-copy";
    button.textContent = label;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      copy(code.textContent ?? "");
      button.classList.add("tb-copied");
      setTimeout(() => button.classList.remove("tb-copied"), 1100);
    });

    header.append(lang, button);
    pre.prepend(header);
  }
}
