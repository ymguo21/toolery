# Views

A view is the web page that shows a tool's result in the panel. This document covers writing a tool's own view: the page, the bridge to the host, the view-kit library, commands and the toolbar, the look of a view, testing and building. The fields of the core views are in the [tool reference](tool-reference.md#core-views).

- [When you need your own view](#when-you-need-your-own-view)
- [The page](#the-page)
- [The bridge: `@toolery/view-bridge`](#the-bridge-tooleryview-bridge)
- [The library: `@toolery/view-kit`](#the-library-tooleryview-kit)
- [Follow-ups](#follow-ups)
- [Commands and the toolbar](#commands-and-the-toolbar)
- [Look and layout](#look-and-layout)
- [Testing a view](#testing-a-view)
- [How `toolery build` bundles a view](#how-toolery-build-bundles-a-view)
- [Limits](#limits)

## When you need your own view

Use a core view when it fits:

- `core/markdown` shows any text result as Markdown, with math, code highlighting, the model's reasoning, copy, retry and cancel.
- `core/diff-review` shows a rewrite of the user's text as changes to accept or reject.

Write your own view when the result needs a layout of its own (the translate tool shows an editable source above the translation), different controls (the formula tool has a LaTeX editor and a live preview; the table tool draws tables and copies them in four formats), events the core views do not emit, or parameters offered in the toolbar. The bundled tools' views are complete examples: `tools/translate/view/`, `tools/formula-latex/view/` and `tools/table-extract/view/`.

## The page

A view lives in a folder of the tool, by convention `view/`:

```
view/
  index.html     the page
  main.ts        its script; imports @toolery/view-bridge and @toolery/view-kit
  style.css      its style; may @import view-kit's styles
```

The manifest names the page and passes it props:

```json
"view": {
  "use": "./view/index.html",
  "with": { "source": "$steps.normalize.text", "translation": "$steps.translate.text" }
}
```

`with` works as for steps, except that a reference without a value becomes `null` instead of failing, and props are resolved again for every snapshot, so the view sees partial output while a step streams.

`index.html` loads `main.js` and `style.css` from its own folder and declares the Content-Security-Policy every view runs under:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; manifest-src 'none'; form-action 'none'; base-uri 'none'"
    />
    <meta name="color-scheme" content="light dark" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>My tool</title>
    <link rel="stylesheet" href="style.css" />
    <script src="main.js" defer></script>
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>
```

What that means for the page:

- **No network.** A view cannot fetch, load remote images, fonts or scripts, or open sockets. Everything it shows arrives through the bridge: props, pipeline state, results of events, and images as data URLs (`view.imageUrl`). The app serves each view under an origin of its own (one per core view, one per tool), sends the same policy as a response header, and blocks `http`, `https`, `ws`, `wss` and `ftp` requests from the web view; `toolery build` refuses a view whose files contain a network address.
- **No inline script or style.** `script-src 'self'` and `style-src 'self'` forbid `<script>` blocks, `style="…"` attributes in markup and `eval`. Setting styles through the CSSOM (`element.style.x = …`) is allowed. HTML produced by view-kit (Markdown, KaTeX) must be inserted with `setHtml`, which turns KaTeX's inline styles into CSSOM assignments.
- **Links do not navigate.** The page never leaves itself; a link is handed to the host with the `open-url` action, which asks the user first.

## The bridge: `@toolery/view-bridge`

`connect()` attaches the page to the host and returns a `TooleryView`. Call it once.

```ts
import { connect } from "@toolery/view-bridge";

const view = connect();
view.subscribe((snapshot) => render(snapshot));
```

| Member | What it does |
|---|---|
| `snapshot` | The latest `ViewSnapshot`, or `null` before the first. |
| `subscribe(listener)` | Calls `listener` with every snapshot, at once with the current one. Returns an unsubscribe function. |
| `emit(event, payload?, { onProgress? })` | Runs the tool's `on[event]` steps. Resolves with the last step's output; `onProgress` receives its partial output. Rejects with `TooleryError`. |
| `act(action, payload?)` | Asks the host for an [action](tool-reference.md#actions). Rejects with `permission_denied` when the manifest does not list it. |
| `rerun({ text?, params? })` | Runs the pipeline again with edited text or changed parameters. |
| `cancel()` | Stops the current run, or the follow-up answer in flight. |
| `followUp(instruction)` | Sends a [follow-up](tool-reference.md#follow-up) instruction. The host's input field normally does this; a view calls it only for follow-ups it offers in its own content. |
| `setCommands(commands, { params? })` | Declares the view's commands and the parameters to offer as controls; see below. |
| `onCommand(handler)` | Calls `handler(id)` when the host says the user invoked a command. |
| `imageUrl(image, { maxEdge? })` | Resolves with a data URL for an image of the pipeline, such as the screenshot the input came from. |
| `resize(height)` | Reports the content height once. |
| `autoResize(element?)` | Reports the height of `element` (default `document.body`) whenever it changes, so the panel fits the content. Pass an element whose height comes from its content, not one stretched to the window. |

A snapshot is sent whole on every change:

| Field | Content |
|---|---|
| `props` | `view.with` with references resolved. |
| `state` | The [pipeline state](tool-reference.md#pipeline-state-and-run-status): status, input, parameter values, each step's output and error. |
| `tool` | `{ id, name, actions, params }`: the localized name, the allowed actions and the parameter declarations. |
| `theme` | `"light"` or `"dark"`. |
| `locale` | The interface language (`en` or `zh-Hans`). |
| `nativeToolbar` | True when the host draws the view's commands itself. |
| `followUp` | Present when the tool declares `followUp`: whether a follow-up is possible now, the completed messages (answers and revisions), the pending one, and how many revisions can be undone. See [Follow-ups](#follow-ups). |

The bridge finds its host by itself: in the app it talks to the web view's `toolery` message handler and is called back through `window.__tooleryReceive`; in the development host it uses `postMessage` with the parent frame. Tests pass their own transport (see below).

## The library: `@toolery/view-kit`

view-kit holds what views share. Import only the subpath you need, so a view that renders no Markdown does not bundle markdown-it and KaTeX.

| Import | Contents |
|---|---|
| `@toolery/view-kit` | Everything below, plus Markdown and math: `renderMarkdown`, `createMarkdownView`, `hostMarkdown` (Markdown whose links and code-copy buttons go through the host), `ReasoningBlock`, `FollowUpThread` and `markdownAnswers`, `renderMath`, `normalizeMathDelimiters`, `highlightCode`, `setHtml`, `interceptLinks`, `isAllowedUrl`, `escapeHtml`, `constants`. |
| `@toolery/view-kit/page` | Page pieces without Markdown or KaTeX: `el`, `button`, `copyText`, `speakText`, `requestClose`, `openUrl`, `renderError`, `StatusLine`, `ErrorArea`, `createCommandBar`, `cancelCommand`, `retryCommand`, `replaceCommand`, `closeCommand`, `speakCommand`, `SpeechControl`, `speakButton`, `updateSpeakButton`, `selectedText`, `renderedText`, `headwordOf`, `copyWithFeedback`, `SHORTCUTS`, `RevisionTracker`, `markRevision`, `revisionEdits`, `markEdits`, `clearMarks`, `stringProp`, `stringListProp`, `applyTheme`, `t`, `pickStrings`, `errorText`, `localize`, `languageName`. |
| `@toolery/view-kit/math` | `renderMath`, `adaptTex`, `setHtml`: formulas without Markdown. |
| `@toolery/view-kit/testing` | `harness`, `snapshot`, `key`, `tick` for tests. |
| `@toolery/view-kit/styles/base.css` | Tokens, controls, cards, Markdown and KaTeX styles. `…/styles/tokens.css` and `…/styles/commandbar.css` on their own. |

Notes on the pieces most views use:

- `createMarkdownView(element, options)` keeps the DOM of blocks that did not change, so selection and scrolling survive streaming. `update(text, { streaming })` renders; with `streaming: true` an unfinished last block (an open code fence, a half-written formula) is shown sensibly.
- Markdown is rendered with HTML off and cleaned by an allow-list. Links are kept only for `http`, `https` and `mailto`; remote images become links, so nothing is fetched. Formulas are found before Markdown sees them and rendered with KaTeX (`$…$`, `$$…$$`, `\(…\)`, `\[…\]` and bare environments); a formula that does not render shows its source.
- `applyTheme(snapshot)` sets `data-theme` and `color-scheme` on the document from the snapshot. Call it on every snapshot.
- `t(locale, key)` and `errorText(locale, code)` return view-kit's strings in English or Simplified Chinese: the words of the shared pieces (Copy, Retry, Cancel, Close, …); `errorText` explains an [error code](tool-reference.md#errors) to the user. Keep your view's own words in a table of its own and pick it with `pickStrings(snapshot.locale, { en, zh })`, which chooses as `t` does; `tools/translate/view/strings.ts` is an example.
- `speakText(view, snapshot, text, language?)` reads text aloud through the `speak` action, and does nothing when the manifest does not allow it. For buttons that start and stop, keep one `SpeechControl` per view: `toggle(id, text, language?)` starts reading or stops what has that id, and `speaking` says which id is being read. The host does not report the end of reading, so the control estimates it from the length of the text. `speakButton` and `updateSpeakButton` make the speaker button and keep it current; `tools/translate/view/app.ts` is an example.
- `ErrorArea` shows the run's error with a retry button; `StatusLine` shows "Working…" while nothing has arrived yet.

## Follow-ups

A tool with [`followUp`](tool-reference.md#follow-up) lets the user keep typing after the result is complete: questions, and requests to change the result. The input field and the undo control are the host's, never the view's: the app draws them natively below the page, and the development host below the frame. A view draws neither.

- **A revision, or an undo**, shows as another run, and the version arrives as an ordinary result: the step outputs and props change and `state.runId` is different. The steps before the follow-up step are `done` from the start, so their props keep their values. Most views need nothing for it. A view that keys state on the run id should keep what still applies: `core/diff-review` carries the user's decisions over to the changes that are the same in the new diff (`carryReview` in its `session.ts`). A view that keeps the user's own edits to a result should let a new version replace them: the user asked for it, or went back to it. `tools/formula-latex/view/app.ts` does this when the run changes while the conversation has messages.
- **An answer** leaves the result and the run as they are; it arrives in `snapshot.followUp`.

`FollowUpThread` from `@toolery/view-kit/page` draws the conversation: each message the user sent, with its answer, or a line saying the result was updated (and the tool's note), dimmed once undone; the pending message as it streams; a failed one explained. Answers are plain text unless you pass a renderer: `markdownAnswers(view)` from `@toolery/view-kit` renders them as Markdown. Put its `element` below the result and call `update(snapshot)` on every snapshot; all four views of the repository do. Keep the element out of anything the view rebuilds on each render, so a streaming answer keeps its place, and do not redraw the rest of the view for a snapshot in which only `followUp` changed: the user's state in it (`core/diff-review`'s decisions, an open explanation) must not move while a question is answered.

```ts
import { FollowUpThread, markdownAnswers } from "@toolery/view-kit";

const thread = new FollowUpThread({ renderAnswer: markdownAnswers(view) });
container.append(resultCard, thread.element);
view.subscribe((snapshot) => thread.update(snapshot));
```

The view's `cancel()` stops a message in flight, and a retry (`rerun({})`) while a failed or stopped revision is shown repeats that message.

## Commands and the toolbar

A view describes what the user can do as **commands**: an id, a label, an icon name, a shortcut, a group, and whether it is enabled or primary. Who draws them depends on the host:

- The macOS app draws them as a native toolbar above the web view, with the parameter controls the view asks for, and handles their shortcuts while the focus is elsewhere in the panel. The snapshot then has `nativeToolbar: true`.
- The development host lets the page draw them (`nativeToolbar` false). Its **Simulate native toolbar** switch draws them outside the page instead, as the app does.

`createCommandBar` from view-kit handles both cases from one description:

```ts
import { createCommandBar, copyWithFeedback, closeCommand, el, SHORTCUTS, t, type CommandSpec } from "@toolery/view-kit/page";

const toolbar = el("div");
const bar = createCommandBar(view, {
  container: toolbar,
  commands: (snapshot): CommandSpec[] => [
    {
      id: "copy",
      label: t(snapshot.locale, "copy"),
      icon: "copy",
      primary: true,
      enabled: result !== "",
      shortcut: SHORTCUTS.copy,
      group: "output",
      run: () => void copyWithFeedback(view, bar, "copy", result),
    },
    ...closeCommand(view, snapshot),
  ],
  params: () => ["target"],
});

// After every render, and whenever local state a command depends on changes:
bar.refresh();
```

- `refresh()` builds the list from the latest snapshot and declares it with `view.setCommands` (sent only when it changed). It draws the page toolbar into `container`, or empties and hides it while `snapshot.nativeToolbar` is true.
- A command runs from a toolbar click, from the host (`onCommand`), or from its shortcut while the page has focus. A disabled or unknown command never runs.
- `CommandSpec` adds to `ViewCommand`: `run()`, `aliases` (more keys the page handles itself, not declared) and `inPageToolbar: false` (declared to the host, but left out of the page toolbar because the content already has the control).
- `toolbar: false` declares a command without any button, in either toolbar: its shortcut still works. Use it for actions the content offers next to what they act on.
- `flash(id, label)` shows feedback such as "Copied" on a command for a moment, in both kinds of toolbar.
- `params` names tool parameters to offer as controls: a pop-up for `enum`, a check box for `boolean`, a number field for `number`, a text field for `string`, labelled from the manifest. Changing one calls `view.rerun({ params })`. Names the tool does not declare are dropped.

Rules both toolbars follow:

- `icon` names what a command means, not a picture: `copy`, `replace`, `insert`, `accept`, `reject`, `accept-all`, `reject-all`, `undo`, `redo`, `previous`, `next`, `explain`, `explain-all`, `retry`, `cancel`, `close`, `edit`, `swap`, `speak`, `stop-speak`. A host that does not know a name shows the label alone.
- `shortcut` is `{ key, mod?, shift?, alt? }`, with `key` a `KeyboardEvent.key` value; `mod` is ⌘ on macOS and Ctrl elsewhere. Shortcuts without `mod` (other than Escape) are ignored while the focus is in a text field, and so are the standard editing shortcuts (⌘Z, ⇧⌘Z, ⌘X, ⌘C, ⌘V, ⌘A), which keep their editing meaning there. ⌘C also leaves selected text to the system's copy. Every shortcut is ignored while an input method is composing. When two enabled commands share a shortcut, the earlier one gets it.
- At most one command should be `primary`. Commands with the same `group` are drawn together; a host short of room moves the last groups into an overflow menu, so put Close last.
- Declare the complete list every time; a command that disappears is removed.

`SHORTCUTS` has the shortcuts every tool shares, so a key does the same thing in each: copy ⌘C, replace the selection ⌘↩, make the result again ⌘R, read aloud ⌥⌘S, close Esc. Stopping a run has no key (Esc closes the panel, which stops it). `cancelCommand`, `retryCommand`, `replaceCommand`, `speakCommand` and `closeCommand` return the usual commands for a snapshot. Use these rather than keys of your own; a view-specific key should be one without a modifier that only makes sense in that view (grammar review's ↑ ↓ ↩ ⌫).

The snapshot also carries the display settings: `palette` (one of `PALETTES` in `@toolery/protocol`; `applyTheme` sets it on the page, and the tokens follow), `textSize` (`applyTheme` sets it on the page; content sizes in the stylesheet should be written as `calc(<size> * var(--tb-text-scale))`), and `markRevisions`. `RevisionTracker` tells a view which version a follow-up revision replaced, and `markRevision` marks the changed words in rendered content.

## Look and layout

Views are meant to look like part of the macOS panel. The app draws the frame around the page: the native toolbar above it and the follow-up field below it. The page draws the three zones inside: the canvas, the well and the log. [DESIGN.md](../DESIGN.md) has the whole system and its reasons. Start every view's stylesheet with

```css
@import "@toolery/view-kit/styles/base.css";
```

and follow these conventions:

- **The result on the canvas, what supports it in a well.** The page paints itself in the canvas colour. The main result (the translation, the review, the preview, the Markdown answer) lies directly on it in `.tb-card-open`, which has no fill or border. One `.tb-card`, the well, holds the supporting material (an editable source, a list of changes, copy formats). Wrap the page in `.tb-view`: in the app it fills the panel, so the log of the follow-ups (`FollowUpThread`) sits at the bottom under a short result.
- **Colours through tokens.** Colours are CSS variables, never written into a view: the user chooses one of three palettes, and each has a light and a dark side. `applyTheme` makes the page follow the snapshot's theme and palette. In the default palette, text and accent are the system's colours in WKWebView, and close approximations in other engines.
- **The toolbar is for actions on the whole result.** Put there what acts on the whole session or text (Replace original, Accept all, Explain all), with at most one primary command, and the parameter controls. Leave out repeated Copy buttons, Retry (the error panel has it) and Close (Esc): declare those with `toolbar: false`.
- **The head of a zone is for actions on that zone.** A small copy button (`.tb-card-btn`, with `.tb-copied` for the confirmation), a speaker button (`speakButton`), an edit toggle, the language as plain text (`.tb-pill`). Structure: `.tb-pane-header` with `.tb-pane-header-left` (holding `.tb-pane-title`) and `.tb-pane-header-right`.
- **Every copy format is a button.** When a result can be copied in several forms, put `CopyFormats` at the end of the well: a row of buttons, with the keycap on the one ⌘C copies.
- **Editable text reruns on Enter.** In a field the user edits, Enter runs again (`view.rerun({ text })`) and Shift+Enter inserts a line break. Ignore Enter while an input method is composing (`event.isComposing`).

Tokens (`styles/tokens.css`):

- text: `--tb-fg`, `--tb-muted`, `--tb-faint`
- zones: `--tb-canvas`, `--tb-well`, `--tb-log`, `--tb-frame`; lines: `--tb-line` between zones, `--tb-hairline` inside one
- fills of controls and rows, from resting to pressed: `--tb-surface`, `--tb-hover`, `--tb-surface-strong`, `--tb-control-pressed`; fields: `--tb-field-bg`, `--tb-border`
- accent: `--tb-accent`, `--tb-accent-text` (for text and icons), `--tb-accent-soft`, `--tb-accent-line`; the filled button: `--tb-primary`, `--tb-primary-hover`, `--tb-primary-pressed`, `--tb-primary-fg`; changed words: `--tb-mark`, `--tb-mark-line`; focus: `--tb-ring`
- status colours and their soft tints: `--tb-green` / `--tb-green-soft`, `--tb-red` / `--tb-red-soft`, `--tb-amber` / `--tb-amber-soft`
- shape: `--tb-radius-well` (8 px), `--tb-radius-control` (6 px), `--tb-radius-key` (4 px), `--tb-inset` (20 px, where the text of the canvas and the log starts)
- type: `--tb-font`, `--tb-mono`, `--tb-size` (13 px, controls and labels), `--tb-size-content` (14 px, reading text), `--tb-size-small` (12 px), `--tb-leading-content`

Classes (`styles/base.css`):

- zones: `.tb-view`, `.tb-card-open` (the result on the canvas), `.tb-card` (the well), `.tb-content`
- the head of a zone: `.tb-pane-header`, `.tb-pane-header-left`, `.tb-pane-header-right`, `.tb-pane-title`
- tags and small buttons: `.tb-pill`, `.tb-pill-accent`, `.tb-pill-button`, `.tb-card-btn`, `.tb-copied`, `.tb-speak-btn` with `.tb-speaking`, `.tb-kbd`
- copy formats: `.tb-formats` with `.tb-format` buttons, built by `CopyFormats`
- reasoning, status and errors: `.tb-reasoning`, `.tb-status` with `.tb-spinner`, `.tb-error`

How the bundled views apply this:

| View | Toolbar | Canvas | Well |
|---|---|---|---|
| `core/markdown` | the controls its `params` prop names; Read aloud, when `speak` is allowed and no headword on the page has the button; Copy (primary) | the reasoning, collapsed, when there is any; the Markdown answer | the examples of a dictionary entry; none for any other answer |
| `core/diff-review` | the controls its `params` prop names (grammar-review: `strength`); Accept all, Explain all, Replace original (primary) | the text with its numbered changes, with copy and edit | one row for each change, with its decision and explanation |
| translate (`tools/translate/view/`) | target language, Swap; Replace original (primary) | the translation, with read aloud and copy | the editable source, Enter translates again, with read aloud and copy |
| formula-latex (`tools/formula-latex/view/`) | source image toggle, for screenshots; Copy (primary, in the format the `copyFormat` parameter sets) | the rendered formula | the editable LaTeX, Enter renders; the copy formats |
| table-extract (`tools/table-extract/view/`) | source image toggle, for screenshots; Copy (primary, in the format the `copyFormat` parameter sets) | the tables, filled in row by row while the answer streams, the model's note and a warning when the answer was cut off | the copy formats |

Report the height of your own root element with `view.autoResize(container)`, not the document's: the document is never shorter than the web view, so the panel could grow but never shrink.

## Testing a view

`@toolery/view-kit/testing` drives a view without a host. It needs a DOM; with vitest, put `// @vitest-environment happy-dom` at the top of the test file.

```ts
// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { harness, snapshot } from "@toolery/view-kit/testing";
import { startMyView } from "../view/app.ts";

it("copies the result", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const h = harness();
  startMyView(root, h.view);
  h.push(snapshot({ props: { result: "Hello" }, actions: ["copy", "close"] }));
  root.querySelector<HTMLButtonElement>('button[data-command="copy"]')!.click();
  expect(h.actions("copy").map((m) => m.payload.text)).toEqual(["Hello"]);
});
```

- `harness()` connects a view to an in-memory transport. `push(snapshot)` plays a snapshot, `command(id)` plays the host's toolbar, `answer("action" | "image", value)` answers the latest request, `sent` records every message, `commands()` returns the latest declared toolbar, `actions(name?)` the action requests.
- `snapshot(options)` builds a snapshot: `props`, `status`, `error`, `actions`, `params`, `paramValues`, `theme`, `locale`, `nativeToolbar`.
- `key(name, { mod, shift, alt, isComposing, target })` dispatches a key press; `tick(ms)` waits.

To make a view testable, put its code in a function that takes the root element and the view (`startMyView(root, view)`) and keep `main.ts` to the call with `connect()`, as the bundled views do. `tools/translate/test/view.test.ts` and `tools/formula-latex/test/view.test.ts` are full examples.

## How `toolery build` bundles a view

When the view's folder has a `main.ts`, `toolery build` bundles it with esbuild (`buildView` in `@toolery/cli`):

- `main.ts` → `main.js`: one classic script with everything it imports, minified, for Safari 26 (the web view of macOS 26). No modules, no `eval`.
- `style.css` → `style.css` with everything it `@import`s. Fonts it refers to go to `fonts/`; KaTeX's fonts are kept as woff2 only.
- `index.html` is copied as it is.
- `THIRD_PARTY_LICENSES.txt` collects the license of every npm package bundled in.

The output is then checked for network addresses (`checkNoNetwork`): any `http`, `https`, `ws`, `wss` or `ftp` address in an `.html`, `.js` or `.css` file, a remote `url(…)` or any `@import` in CSS, or a remote `src`/`href` in HTML fails the build. XML namespace names and a few known strings inside libraries are allowed.

A view folder without `main.ts` is copied as it is. Such a page must then speak the bridge's message protocol itself, since nothing bundles `@toolery/view-bridge` into it; see [`packages/view-bridge/src/index.ts`](../packages/view-bridge/src/index.ts) and `ViewToRuntimeMessage` in [`packages/protocol/src/view.ts`](../packages/protocol/src/view.ts).

The view's imports resolve like any npm imports: in a checkout of this repository (for example a tool under `my-tools/`) `@toolery/view-bridge` and `@toolery/view-kit` come from the repository's `node_modules`.

## Limits

The runtime cleans what a view declares with `setCommands` and logs what it repaired:

- at most 40 commands; ids are lower-case letters, digits and `-`, at most 64 characters, unique (a repeated id keeps the first command);
- a command without a non-empty `label` is dropped; labels longer than 80 characters are cut;
- icon names and group names at most 40 characters, `shortcut.key` at most 24, otherwise that member is dropped;
- at most 16 parameter controls, only names the tool declares.

In the development host each view runs in an `<iframe sandbox="allow-scripts">`, so it has an opaque origin of its own. The host sends view pages the app's Content-Security-Policy header, but it has no network block of its own: keep the `<meta>` policy in `index.html` as well.
