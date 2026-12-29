# Changes

## Unreleased

### A new look, in three palettes

- Every panel has the same four zones: a translucent frame with the toolbar and the command bar, the result on the lightest surface, what supports it in one recessed well, and the follow-ups as a log directly above the field they are typed in. The main window and the setup guide are built the same way.
- **Settings → Display → Palette**: Native (greys and your system accent), Paper (warm) and Slate (cool), each in light and dark. An open panel, the main window and the setup guide change at once.
- **Explain** sets a dictionary entry like one: a large headword with a labelled Read aloud button, senses, examples in a well.
- **English grammar** shows each change once, in a compact list with Accept, Reject and Explain in the current row.
- **Formula to LaTeX** has Copy in the toolbar, and both it and **Extract table** show every copy format as a button instead of a menu. Columns of numbers in a table are right-aligned.
- The primary button stays in place when the panel is narrow.
- The toolbar shows Stop while selected text is read aloud in **Translate**, and leaves out Read aloud in **Explain** when the headword has the button.

### Hear how it is pronounced

- **Explain** has a speaker button beside the headword of a dictionary entry, and **Read aloud** in the toolbar for the selected text, the headword or the text being explained.
- **Translate** has a speaker button on the original and on the translation.
- ⌥⌘S reads aloud in both, and stops when pressed again. The voices installed on your Mac do the reading, offline; closing the panel stops it.

### For tool authors

- `DESIGN.md` describes the design system. The snapshot carries `palette`, and `applyTheme` applies it; a view that takes its colours from the tokens follows by itself. `@toolery/view-kit` has `CopyFormats`, the row of copy formats.
- Changed in the view-kit styles: the page has an opaque background; `.tb-card` is the well. Gone: the tokens `--tb-card-elevated`, `--tb-card-shadow`, `--tb-rim` and `--tb-control-ring`, and the classes `.tb-card-elevated`, `.tb-split-copy`, `.tb-split-caret`, `.tb-copy-menu`, `.tb-copy-menu-item`, `.tb-menu-key` and `.tb-thread-divider`. A view that uses them loses that styling, not its function.
- `icon.color` is still part of `tool.json`, but the app no longer draws it. A tool without an icon shows `wrench.and.screwdriver`.
- New action `speak` (`{ text, language? }`) and command icons `speak` and `stop-speak`. `core/markdown` offers reading aloud to a tool that declares the action, and takes a `speak` prop: what to read when nothing is selected and the result is not a dictionary entry.
- `@toolery/view-kit` has `speakText`, `SpeechControl`, `speakButton` and `speakCommand` for a view of your own.

## 0.2.3

### Word lookup moves from Translate to Explain

- **Translate** no longer turns a single word or short phrase into a dictionary entry. It gives one translation, the most common one, so **Replace** writes a usable word back over the selection; ask below it for alternatives or usage. Short titles, button labels and terms that used to come back as dictionary entries now come back translated.
- **Explain** gives a short dictionary entry for a word or short phrase in another language: the dictionary form with its pronunciation, up to four senses with their part of speech, and one or two examples with translations. A term in your own language is explained as before.

### For tool authors

- `tools/translate`: the `dictionary` prompt mode and `prompts/dictionary.*.md` are gone, `chooseMode` takes no `kind`, and the `prompt` step no longer takes `kind` or the `dictionary*File` paths.

## 0.2.2

### Two new bundled tools

- **Explain** says what selected text or a screenshot means: a term, a sentence in another language, code, an error message, a shell command, a formula, a chart. The answer comes in your language, at a plain or an expert level (a control in the panel's toolbar), and follow-ups go deeper. On a screenshot the image goes to the model with the recognised text; turn that off on the Tools page for a model that cannot read images.
- **Extract table** turns a screenshot of a table, or text copied from one, into a clean table. ⌘C copies it as tab-separated values, which paste into separate cells in Numbers, Excel and Google Sheets; **Copy as** gives Markdown, CSV or LaTeX. Rows appear while the answer streams, text the model cannot read is marked `[?]`, and follow-ups such as "add a total row" change the table, with the changed cells marked.
- Both are switched on after an update too: the app adds bundled tools it has not seen to the tool list, enabled.

### For tool authors

- `explain` and `table-extract` are now ids of bundled tools. An installed tool with one of these ids no longer loads: give it another id, or remove the bundled tool on the Tools page to free the id.

## 0.2.1

- Fixes the 0.2.0 download, which quit at launch without showing a window on any Mac but the one that built it: the app looked for its resources at the build machine's paths instead of inside the app. `scripts/build-app.sh` now builds with SwiftPM's Swift Build system and refuses to produce an app with that problem.
- The app carries the license texts of Toolery and of the Swift packages it links in `Contents/Resources/Licenses`.
- The tests that run Vision's text recognition are skipped on GitHub's macOS runners, where recognising an image without text never returns and `swift test` hung. They still run on a Mac.

## 0.2.0

Toolery now needs **macOS 26 or later on Apple silicon** (0.1.0 ran on macOS 13 and on Intel Macs).

### Follow-up, part of every tool's pipeline

- Below a finished result, ask about it or ask for a change. The model decides which it is: a question is answered in a conversation under the result; a change gives a new version of the result, with what changed marked against the version before. Undo goes back up to five versions, also with its own shortcut (⌥⌘Z, recordable).
- The follow-up field is native and grows from one line to five, like Messages: ↩ sends, ⇧↩ or ⌥↩ starts a new line.
- A tool turns it on with `"followUp": { "step": "<its AI step>" }`; `toolery new` writes it, `core/llm` handles it, and a step of its own can take follow-ups too. All three bundled tools have it.

### Tools

- Grammar review became **English grammar**: it fixes English for non-native writers and turns anything in another language into English, with explanations in the user's language. The id stays `grammar-review`, so hotkeys and settings carry over.
- English grammar opens one change at a time and numbers them; E explains the current change; Reject all is gone.
- Formula → LaTeX keeps the preview above the source at any width, and copies in a default form chosen in its settings.
- Translate follows the translation as it streams in, and says so when a screenshot's image is translated because no text was recognised.

### The app

- Liquid Glass throughout: the panel, its toolbar and follow-up field, the main window and the setup guide.
- A setup guide on first launch: moving the app to Applications, Accessibility and Screen Recording with a helper to drag Toolery into System Settings, an AI provider, the panel's hotkey. Settings → Permissions asks for access the same way.
- The same keys in every tool (⌘C copy, ⌘↩ replace, ⌘R again, Esc close); see [Keyboard shortcuts](docs/shortcuts.md). The menu bar menu lists the tools with their hotkeys.
- Settings for the result's text size and for marking what a follow-up changed; Open at login.
- Input methods (Chinese pinyin and others) work in the panel's text fields.
- Releases come as a disk image to drag into Applications, and a zip.

### For tool authors and contributors

- [docs/AGENTS.md](docs/AGENTS.md) and [docs/CLAUDE.md](docs/CLAUDE.md): a guide for coding agents that build tools.
- Views are built for Safari 26 (the web view of macOS 26); the main result sits on the panel in `.tb-card-open`. Text boxes in views grow with their text.
- `UISnapshotTests` draws the app's interface to PNG files for design reviews, with Liquid Glass as on screen.

## 0.1.0 (2026-12-01)

The first release: the core and its tool format (api version 0), the macOS app, the development host, and three bundled tools (Translate, Grammar review, Formula → LaTeX).
