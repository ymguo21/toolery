/**
 * Tunable values in one place. Change them here, not at the call sites.
 */

// ───────────── rendering and layout ─────────────

/** Above this many characters, streaming updates stop using animations and decorations. */
export const LARGE_CONTENT_CHARS = 64 * 1024;

/** A render slower than this (ms) makes streaming updates back off to `SLOW_FRAME_INTERVAL_MS`. */
export const SLOW_RENDER_MS = 16;

/** Interval between streaming renders after a slow render, in ms. */
export const SLOW_FRAME_INTERVAL_MS = 100;

/** Largest `data:` image (length of the URL) that Markdown may show inline. */
export const MAX_DATA_IMAGE_URL_LENGTH = 2 * 1024 * 1024;

/** Time a "copied" confirmation stays visible, in ms. */
export const COPIED_FEEDBACK_MS = 2000;

// ───────────── reading aloud ─────────────

/**
 * Estimated reading time, a little longer than the system's voices take, so a
 * button still means "stop" until a long text has ended.
 */
export const SPEECH_BASE_MS = 500;
export const SPEECH_MS_PER_CHAR = 75;
export const SPEECH_MS_PER_WIDE_CHAR = 260;

// ───────────── KaTeX limits ─────────────

/** Number of rendered formulas kept in memory (keyed by display mode and TeX). */
export const MATH_CACHE_SIZE = 256;

/** Cap on user-specified sizes such as `\rule{500em}{500em}`, in em. */
export const KATEX_MAX_SIZE = 20;

/** Cap on macro expansions, against `\def` loops. KaTeX's own default. */
export const KATEX_MAX_EXPAND = 1000;

/** Formulas longer than this are not sent to KaTeX at all. */
export const MAX_FORMULA_CHARS = 20_000;

// ───────────── code blocks ─────────────

/** Code blocks longer than this are shown without highlighting. */
export const MAX_HIGHLIGHT_CHARS = 100_000;
