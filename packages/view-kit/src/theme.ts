import type { Theme, ViewSnapshot } from "@toolery/protocol";

/**
 * Marks the page with the snapshot's theme and language: `data-theme` and
 * `lang` on the root element, plus `color-scheme` so form controls and
 * scroll bars follow. All colours come from CSS variables keyed on
 * `data-theme` (see styles/base.css). Accepts a snapshot or a bare theme.
 */
export function applyTheme(source: Pick<ViewSnapshot, "theme"> & Partial<Pick<ViewSnapshot, "locale">> | Theme, root?: HTMLElement): void {
  const element = root ?? (globalThis as { document?: Document }).document?.documentElement;
  if (!element) return;
  const theme: Theme = typeof source === "string" ? source : source.theme;
  const resolved: Theme = theme === "dark" ? "dark" : "light";
  if (element.dataset.theme !== resolved) element.dataset.theme = resolved;
  element.style.colorScheme = resolved;
  if (typeof source !== "string" && source.locale && element.lang !== source.locale) element.lang = source.locale;
}
