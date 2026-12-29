# table-extract

Turns a table you can see but cannot copy cleanly into a clean table you can paste anywhere: a screenshot of a table (from a PDF, a slide, a web page, a photo of a printout), or text that was a table until copying broke it (columns run together from a PDF, CSV, a Markdown table). The panel shows the result as a table and copies it as tab-separated values, which fill separate cells when pasted into Numbers, Excel or Google Sheets, or as Markdown, CSV or LaTeX. Below the result you can ask about the table, or ask for a change ("add a total row", "split the name column", "the third row says 1,250"); changes can be undone.

As an example it shows: a tool that accepts both images and text with `panel: "screenshot"`, a step that picks the prompt pair and the image for `core/llm`, a step that turns a model's Markdown into data, one module shared by a step and a view, a view that renders a streaming answer as it arrives, a parameter that sets what ⌘C copies, and revision marks on table cells.

## Input

`input` is `["image", "text"]` and `panel` is `"screenshot"`: picked in the panel, the tool starts a region screenshot. A screenshot goes to the model as an image, so the tool needs a provider whose model reads images. Selected or typed text goes to the model as text.

## Pipeline (`tool.json`)

| Step | Uses | Does |
|---|---|---|
| `prompt` | `./steps/build-prompt.js` | Picks the prompt pair: `prompts/image.*.md` with the screenshot, or `prompts/text.*.md` with the text between markers (`table_text`, or `table_text_2`, … when the text contains that). Fills `vars` (`text`, `tag`, `language`: the user's first language, `$settings.languages.primary`) and `image` (the screenshot, `null` for text), so neither prompt is ever filled with a missing value. Empty text fails with `unsupported_input`. |
| `extract` | `core/llm` | Sends them at temperature 0. No `maxTokens`: without it the request gets the provider's limit (the user's setting, Anthropic's default of 8192, or the model's own maximum for OpenAI-compatible and Gemini providers), and a full-page table needs all of it. |
| `parse` | `./steps/parse.js` | Turns the answer into `{ tables: [{ header, rows, align }], note, truncated }`. An empty answer fails with `step_failed` (retryable). |

The steps are TypeScript in `steps/`; `toolery build` compiles each into the `.js` the manifest names. Both `parse` and the view import `lib/table.ts`, the parser and the formatters.

## Prompt decisions

- The model answers with GitHub-flavoured Markdown pipe tables, not JSON: they stream row by row, work with every provider (no JSON mode), come back in the same form from follow-up revisions, and Markdown is one of the formats anyway.
- Every cell exactly as written: numbers, signs, units, currency, separators, dates, footnote marks. Nothing translated, corrected, computed or summarized.
- Cells are plain text, with no Markdown formatting even where the source shows bold: models like to bold a header or a total, and the asterisks would end up in the spreadsheet or the LaTeX.
- Text the model cannot read is written `[?]`, never guessed. The view highlights it and says what it means.
- A table without a header row gets its first row as the header; a merged cell's value goes in its first cell and the others stay empty; `<br>` for a line break and `\|` for a pipe inside a cell; several tables in reading order, separated by a blank line.
- No table in the input: one short sentence in the user's first language, which the view shows as the note.
- For text, the system prompt says how to recover the structure (separators, a header, values of the same kind down a column, CSV quoting).

## Parsing (`lib/table.ts`, `parseAnswer`)

- Code fence lines are dropped; their content counts like any other line.
- A table is a row (a line with an unescaped `|`, outer pipes optional) followed by an alignment row (`---`, `:--`, `--:`, `:-:`, spaces allowed). Its body runs to the first line without a pipe, or to the next header and alignment row. Rows are padded or cut to the header's width.
- In cells, `\|` becomes `|` and `<br>` (`<br/>`, `<br />`) a line break.
- Every other non-blank line belongs to `note`: a sentence before or after the tables, or the whole reply when there is no table.
- While the answer streams (the view parses `draft`) and after a cut-off (`finishReason: "length"`), an unfinished last line is left out, so a half-written row never shows; a cut-off also sets `truncated`.

## Formats

| Format | Rules |
|---|---|
| `tsv` | Tabs between cells, a line break between rows. A cell with a tab, a double quote or a line break is quoted, with its quotes doubled, as spreadsheets do. |
| `markdown` | A GFM pipe table: `\|` escaped, line breaks as `<br>`, the alignment row from `align`. |
| `csv` | RFC 4180: CRLF between records; fields with a comma, a quote or a line break quoted, quotes doubled. |
| `latex` | A `tabular` with the column spec from `align` (`l` without one), `\hline` around the header and at the end, special characters escaped. A cell with line breaks becomes a nested `\begin{tabular}[t]{@{}l@{}}…\end{tabular}` of its lines, which needs no package. |

Several tables are joined by a blank line in every format.

## Parameters

`copyFormat` (enum, default `tsv`, label "Copy as"): what ⌘C and the toolbar's Copy copy. Options: Spreadsheet (Numbers, Excel), Markdown, CSV, LaTeX. It is set on the Tools page; the view's "Copy as" row has a button for each format, with ⌘C on the one chosen there.

## View (`view/`)

It gets `tables`, `note` and `truncated` from `parse`, `draft` from `extract` and `image` (`$input.image?`). The tables lie on the canvas: a header row, cells aligned as `align` says (a column of numbers with no alignment of its own goes to the right), text as recognised with its line breaks, wide tables scrolling sideways, long cells wrapping. While the answer streams, rows appear as they arrive, after a status line. The header shows the size. A well below holds "Copy as" with the four formats. Under the tables: the model's note, a warning when the answer was cut off, and a line explaining `[?]` when a cell has one.

Commands: Source image (a toggle, for a screenshot), Copy (primary, ⌘C), Cancel while running, Retry (⌘R) and Close (Esc). Actions: `copy` for copying, `close` for Esc. The tool never writes into another app, so it does not ask for `replace-selection`.

## Questions and changes

`"followUp": { "step": "extract" }`: `core/llm` sends the same prompts (and the screenshot again) with the first answer and the conversation so far, and the model decides per message. A question gets an answer below the table, as plain text (the view bundles no Markdown). A change gets a new answer, a new run of `extract` and `parse`, which the view shows as it shows a first result. Changes can be undone, up to 5.

After a revision, the view marks what changed in each cell since the version before, as the other views mark revisions: changed words on a soft accent background, a thin bar where text was removed, a new row or column marked whole. Tables are paired in order, columns by their header and rows by their content along the longest common sequence, so an inserted row does not mark the rows after it. The marks follow the "mark revisions" setting.

## Files to read

- `lib/table.ts`: the parser and formatters, pure functions shared by a step and the view.
- `steps/build-prompt.ts`: choosing prompts and the image from `context.input`.
- `view/app.ts`: a view that parses a streaming answer, copies with a format menu and marks revisions in table cells; `view/revision.ts` pairs the cells of two versions.

## Tests

`test/table.test.ts` checks the parser (fences, notes, outer pipes, ragged rows, escaped pipes, `<br>`, alignment rows, several tables, no table, cut-off and streaming answers) and each formatter. `test/steps.test.ts` runs both steps with a fake `StepContext` that reads the real prompts. `test/manifest.test.ts` checks the manifest and `toolery check`. `test/view.test.ts` drives the view with happy-dom: a table, rows while streaming, copy in the chosen format and from the menu, the note, the truncation warning, `[?]`, the source image and revision marks. `test/build.test.ts` builds the tool. `apps/dev-host/test/table.test.ts` runs it end to end in the development host with the fake AI.

## Limitations

- A row or column the revision removed is not marked: it is no longer in the table.
- A table without the alignment row GFM requires is not recognised: its lines show as the note. The prompts ask for GFM tables, and models write the alignment row.
