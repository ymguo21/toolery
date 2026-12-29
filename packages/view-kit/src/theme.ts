import type { Theme, ViewSnapshot } from "@toolery/protocol";

/**
 * Marks the page with the snapshot's theme, language, text size and palette:
 * `data-theme`, `lang`, `data-text-size` and `data-palette` on the root
 * element, plus `color-scheme` so form controls and scroll bars follow. All
 * colours come from CSS variables keyed on the theme and `data-palette`, the
 * content's font size from `--tb-text-scale` keyed on `data-text-size` (see
 * styles/tokens.css). Accepts a snapshot or a bare theme.
 *
 * `data-fill` marks a page that has a window of its own, as in the app: it
 * fills the window, so the follow-up log sits at the bottom of a short
 * result. A page in a frame (the development host) stays as high as its
 * content, because the host sizes the frame by the height the page reports.
 */
export function applyTheme(
  source: (Pick<ViewSnapshot, "theme"> & Partial<Pick<ViewSnapshot, "locale" | "textSize" | "palette">>) | Theme,
  root?: HTMLElement,
): void {
  const element = root ?? (globalThis as { document?: Document }).document?.documentElement;
  if (!element) return;
  const theme: Theme = typeof source === "string" ? source : source.theme;
  const resolved: Theme = theme === "dark" ? "dark" : "light";
  if (element.dataset.theme !== resolved) element.dataset.theme = resolved;
  element.style.colorScheme = resolved;
  element.toggleAttribute("data-fill", globalThis.parent === globalThis.self);
  if (typeof source === "string") return;
  if (source.locale && element.lang !== source.locale) element.lang = source.locale;
  const size = source.textSize ?? "default";
  if (element.dataset.textSize !== size) element.dataset.textSize = size;
  const palette = source.palette ?? "neutral";
  if (element.dataset.palette !== palette) element.dataset.palette = palette;
}
