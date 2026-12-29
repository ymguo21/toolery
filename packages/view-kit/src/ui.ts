/**
 * Small DOM helpers for view pages: element creation, copy and close
 * through the host, error panels. Commands and shortcuts live in
 * `commands.ts`.
 */

import type { CommandShortcut, ErrorInfo, TooleryView, ViewSnapshot } from "@toolery/protocol";
import { ariaShortcut, formatShortcut } from "./commands.ts";
import { errorText, t } from "./i18n.ts";

type Props = { class?: string; text?: string; attrs?: { [name: string]: string } };

/** Creates an element with optional class, text, attributes and children. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props.class) element.className = props.class;
  if (props.text !== undefined) element.textContent = props.text;
  for (const [name, value] of Object.entries(props.attrs ?? {})) element.setAttribute(name, value);
  for (const child of children) element.append(child);
  return element;
}

/** A `<button type="button">` that runs `onClick`. For controls that belong to the content, not the toolbar. */
export function button(className: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", { class: `tb-button ${className}`, attrs: { type: "button" } });
  b.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });
  return b;
}

/**
 * Copies through the host when the manifest allows the `copy` action, and
 * through the Clipboard API otherwise. Resolves true on success.
 */
export async function copyText(view: TooleryView, snapshot: ViewSnapshot | null, text: string): Promise<boolean> {
  try {
    if (snapshot?.tool.actions.includes("copy")) {
      await view.act("copy", { text });
      return true;
    }
    const clipboard = (globalThis as { navigator?: { clipboard?: { writeText(text: string): Promise<void> } } }).navigator?.clipboard;
    if (!clipboard) return false;
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads `text` aloud through the host, in place of whatever it is reading;
 * empty text stops it. `language` is a BCP 47 tag; without one (or with "und")
 * the host detects the language. Resolves true once reading has started or
 * stopped, false when the manifest does not allow `speak` or the host refused.
 */
export async function speakText(view: TooleryView, snapshot: ViewSnapshot | null, text: string, language?: string | null): Promise<boolean> {
  if (!snapshot?.tool.actions.includes("speak")) return false;
  try {
    await view.act("speak", language && language !== "und" ? { text, language } : { text });
    return true;
  } catch {
    return false;
  }
}

/** Asks the host to close the panel, if the manifest allows it. */
export function requestClose(view: TooleryView, snapshot: ViewSnapshot | null): void {
  if (snapshot && !snapshot.tool.actions.includes("close")) return;
  view.act("close", {}).catch(() => {});
}

/** Hands a link to the host, which shows it and asks the user before opening. */
export function openUrl(view: TooleryView, url: string): void {
  view.act("open-url", { url }).catch(() => {});
}

/**
 * Fills `container` with a localized error message and, when `onRetry` is
 * given, a retry button. `retryShortcut` only adds a hint to the button's
 * tooltip; handling the key is the command bar's job.
 */
export function renderError(
  container: HTMLElement,
  locale: string,
  error: ErrorInfo,
  onRetry?: () => void,
  retryShortcut?: CommandShortcut,
): void {
  container.replaceChildren();
  container.append(el("p", { class: "tb-error-text", text: errorText(locale, error.code) }));
  if (onRetry) {
    const retry = button("tb-retry", onRetry);
    const text = t(locale, "retry");
    retry.textContent = text;
    retry.title = retryShortcut ? `${text} (${formatShortcut(retryShortcut)})` : text;
    if (retryShortcut) retry.setAttribute("aria-keyshortcuts", ariaShortcut(retryShortcut));
    container.append(retry);
  }
}

/**
 * Makes a textarea grow with its text, as text fields do in Mac apps (Messages,
 * Notes): no resize grip, one line more for each line typed, up to the
 * stylesheet's `max-height`, then it scrolls. Returns `fit`, to call after
 * setting the value from code (typing calls it by itself).
 */
export function autoGrow(area: HTMLTextAreaElement): () => void {
  area.classList.add("tb-autogrow");
  let observer: MutationObserver | null = null;
  let attached = false;
  const detach = (): void => {
    globalThis.removeEventListener?.("resize", fit);
    observer?.disconnect();
    observer = null;
    attached = false;
  };
  const attach = (): void => {
    if (attached) return;
    attached = true;
    // Another width wraps the text differently.
    globalThis.addEventListener?.("resize", fit);
    // Another text size (Settings) changes the line height without a resize.
    const root = area.ownerDocument?.documentElement;
    if (root && typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(fit);
      observer.observe(root, { attributes: true, attributeFilter: ["data-text-size"] });
    }
  };
  function fit(): void {
    if (!area.isConnected) {
      // A textarea that left the page (grammar review's edit box) stops listening.
      if (attached) detach();
      return;
    }
    attach();
    // Measuring collapses the box for a moment: keep where a long text was scrolled to.
    const scrollTop = area.scrollTop;
    area.style.height = "auto";
    const height = area.scrollHeight;
    // No layout (a hidden page, a test DOM): leave the stylesheet's height.
    if (height > 0) area.style.height = `${height}px`;
    else area.style.removeProperty("height");
    area.scrollTop = scrollTop;
  }
  area.addEventListener("input", fit);
  attach();
  return fit;
}
