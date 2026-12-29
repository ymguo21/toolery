# @toolery/view-kit

The UI library for views (Markdown, math, code, page pieces, commands, styles) and the two core views, `core/markdown` and `core/diff-review`. It runs in a browser; the target is WKWebView.

A tool's own view imports this package and `@toolery/view-bridge` as libraries, and `toolery build` bundles them. [docs/views.md](../../docs/views.md) is the guide: entry points, the command bar, the look, testing. The core views' props, events and commands are in [docs/tool-reference.md](../../docs/tool-reference.md#core-views).

## Build

`npm run build` (or `npm run build:views` in the repository folder) bundles the core views with `buildView` from `@toolery/cli` into `dist/views/<name>/`: `index.html`, `main.js`, `style.css`, woff2 fonts and `THIRD_PARTY_LICENSES.txt`. The build fails if the output refers to the network.

## Entry points

| Import | Contents |
|---|---|
| `@toolery/view-kit` | Everything: Markdown, math and code rendering, `markdownAnswers` (follow-up answers as Markdown for `FollowUpThread`), plus all of `/page`. |
| `@toolery/view-kit/page` | Page pieces without Markdown or KaTeX: elements, copy, copy formats, reading aloud and close through the host, the command bar, theme, strings, status line, error area, the usual commands, and `FollowUpThread` (the follow-up conversation; answers as plain text unless given a renderer). |
| `@toolery/view-kit/math` | `renderMath`, `adaptTex`, `setHtml`. |
| `@toolery/view-kit/testing` | `harness`, `snapshot`, `key`, `tick`: drive a view in tests (needs a DOM such as happy-dom). |
| `@toolery/view-kit/styles/base.css` | Tokens and palettes, zones, controls, Markdown and KaTeX styles; `styles/tokens.css` and `styles/commandbar.css` on their own. |

Source layout: `src/` the library (`markdown.ts`, `scan.ts`, `heal.ts`, `math.ts`, `sanitize.ts`, `view.ts`, `commands.ts`, `page.ts`, `ui.ts`, `speech.ts`, `follow-up.ts`, `i18n.ts`, `constants.ts`), `styles/`, and `views/markdown/` and `views/diff-review/` for the core views.

## How rendering works

1. `scanMath` finds formulas in one pass before Markdown sees them. It skips code fences, inline code, link destinations, `\$`, prices and shell variables. The rules are in `src/scan.ts`; the 63 cases in `test/fixtures/math-delimiters.json` test them.
2. Each formula becomes a private-use placeholder, so Markdown cannot change `\\`, `_`, `*` or `|` inside it. While streaming, the unfinished tail is healed, then markdown-it renders with `html: false`.
3. An allow-list sanitizer cleans the output in an inert `<template>`. Links are kept only for `http`, `https` and `mailto`. Remote images become links (`a.tb-image-link`), so nothing is fetched.
4. The placeholders are replaced with KaTeX output (`trust: false`, `strict: "ignore"`, a fresh macro table each time, an LRU cache of 256). A formula that does not render shows its source, with the reason as a tooltip.
5. Unclosed `$$`, `\[`, `\(` and environments render as muted source and never reach KaTeX. An unclosed single `$` stays text, because it may be a price.

`createMarkdownView` keeps the DOM nodes of blocks whose source did not change, so selection and scrolling survive streaming.

## Design notes

- **KaTeX under a CSP without `'unsafe-inline'`.** KaTeX positions glyphs with inline styles, which `style-src 'self'` blocks when they arrive as markup. `renderMath` therefore turns every `style="…"` into `data-tb-style="…"`, and `setHtml` applies them as `element.style.cssText`, through the CSSOM, which the policy does not govern, and only inside `.tb-math`. Views ship `style-src 'self'` with no `'unsafe-inline'` and no `'unsafe-eval'`; the bundles contain no `eval` or `new Function`. Always insert HTML from this package with `setHtml`.
- **remend for tail healing (Apache-2.0).** It runs on the placeholder text, so it never sees TeX. Its math options and the two rewrites that change text away from the tail are off. Tables are the one gap: `holdBackTableHeader` holds a table's header back until its delimiter row is complete.
- **Own sanitizer.** Its input is markdown-it output with HTML off, so an allow-list over an inert template is enough. It drops `script`, `style`, `svg`, `math` and forms with their content and keeps only the attributes `href`, `src`, `alt`, `title`, `class` and `start`.
- **Libraries:** KaTeX with mhchem, highlight.js core with 18 grammars (`src/highlight.ts`), markdown-it. Fonts are woff2 only.
- **Commands:** `createCommandBar` declares a view's commands to the host and draws the page toolbar when the host has no native one; see [docs/views.md](../../docs/views.md#commands-and-the-toolbar).
- **Strings** are in English and Simplified Chinese (`src/i18n.ts`, and `views/diff-review/strings.ts`), chosen by `snapshot.locale`. `src/i18n.ts` holds only what the shared pieces and the core views show; a tool's view keeps its own strings and picks a table with `pickStrings(locale, { en, zh })`, the rule `t` uses (see `tools/translate/view/strings.ts`).

## Limitations

- The math scanner does not recognise indented (4-space) code blocks.
- Each view bundles its own copy of the KaTeX fonts (about 300 KB), so every view folder is self-contained.
- Keyboard shortcuts read `navigator.platform` to choose ⌘ or Ctrl; the views' `mac` option overrides it.
- `core/diff-review` re-renders the whole text on every change, which suits selection-sized text but not long documents.
- Code blocks keep a strip at the top for the copy button; the button scrolls away with the code when a block scrolls.
