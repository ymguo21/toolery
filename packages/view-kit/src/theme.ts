import type { Theme, ViewSnapshot } from "@toolery/protocol";

/**
 * Marks the page with the snapshot's theme, language and text size:
 * `data-theme`, `lang` and `data-text-size` on the root element, plus
 * `color-scheme` so form controls and scroll bars follow. All colours come
 * from CSS variables keyed on `data-theme`, the content's font size from
 * `--tb-text-scale` keyed on `data-text-size` (see styles/tokens.css).
 * Accepts a snapshot or a bare theme.
 */
export function applyTheme(
  source: (Pick<ViewSnapshot, "theme"> & Partial<Pick<ViewSnapshot, "locale" | "textSize">>) | Theme,
  root?: HTMLElement,
): void {
  const element = root ?? (globalThis as { document?: Document }).document?.documentElement;
  if (!element) return;
  const theme: Theme = typeof source === "string" ? source : source.theme;
  const resolved: Theme = theme === "dark" ? "dark" : "light";
  if (element.dataset.theme !== resolved) element.dataset.theme = resolved;
  element.style.colorScheme = resolved;
  if (typeof source !== "string" && source.locale && element.lang !== source.locale) element.lang = source.locale;
  if (typeof source !== "string") {
    const size = source.textSize ?? "default";
    if (element.dataset.textSize !== size) element.dataset.textSize = size;
  }
}
