# translate

Translates selected text or a screenshot into your language. A single word or short phrase gets one translation, the most common one, so it can be written back over the selection; for a dictionary entry (pronunciation, senses, examples) use the Explain tool. You can edit the source and translate again, swap source and translation, ask about the translation or for a change to it by typing below it ("what does this term mean?", "more formal", "keep the term in English") and undo a change, and write the translation back over the selection.

As an example it shows: core text steps chained by references, a TypeScript step that makes the decision a manifest cannot (which prompt to use), a text tool that still sends the screenshot to the AI, and a view of its own with a parameter in the toolbar.

## Pipeline

1. `normalize`, `core/normalize-text`: joins line breaks that come from layout (parameter `removeLineBreaks`), strips comment markers, and splits a lone code identifier (`maxRetryCount` → `max retry count`). For a screenshot it merges the OCR lines by their position; the step reads them from the pipeline input itself.
2. `detect`, `core/detect-language`: the source language and the kind of text (`word`, `phrase`, `sentence`). The kind does not change the prompt; the view uses it to set a single word in a larger size.
3. `target`, `core/pick-target-language`: the `target` parameter, or with `auto` the first language (parameter `primaryLanguage`, `auto` meaning the system's) or, for text already in it, the second (`secondaryLanguage`).
4. `prompt`, `./steps/build-prompt.js` (built from `steps/build-prompt.ts`): picks the prompt pair for the mode (below) from the language pair and whether there is a screenshot, fills `vars`, chooses a temperature, and picks the image to send (the screenshot, or `null`).
5. `translate`, `core/llm`: sends the prompt pair from step 4 with its `vars`, `image` and `temperature` to the AI provider chosen for the tool.

The view (`./view/index.html`, source in `view/`) gets `source`, `translation`, `reasoning`, `sourceLanguage`, `targetLanguage` and `kind`: an editable source card above a Markdown translation card, with the `target` parameter as a toolbar control. Enter in the source translates the edited text again (⇧↩ inserts a line break). Each card has a speaker button beside Copy that reads it aloud, offline, in the detected source language or the target language; a second click stops. Text edited since the last translation is read in the language the host detects. Commands: Swap, Replace (primary, only for selected text), Copy, Read aloud (⌥⌘S: the selected text, else the translation), Cancel, Close. Actions: `copy`, `replace-selection`, `speak`, `close`.

`"followUp": { "step": "translate" }` lets the user keep working on a complete translation by typing below it. `core/llm` sends the same prompt, the translation and the conversation so far, and the model decides per message: a question gets an answer below the translation, which stays as it is; a request for a change gets a new translation, a new run in which steps 1 to 4 keep their outputs, shown as the view shows any translation. Changes can be undone, up to 5. The view shows the conversation below the translation card.

## Prompt modes (`steps/build-prompt.ts`)

| Mode | When | Files |
|---|---|---|
| `polish` | the target has the same language and script as the source (only with an explicit target) | `prompts/polish.*.md` |
| `screenshot` | text recognised from a screenshot that is to be translated, or a screenshot in which no text was recognised | `prompts/screenshot.*.md` |
| `translate` | everything else, including `zh-Hans` → `zh-Hant` | `prompts/translate.*.md` |

A screenshot is translated from the image: the recognised text only decides the language and the mode, because OCR loses formulas, sub- and superscripts and layout. The screenshot prompt asks for Markdown with every formula in LaTeX, which the view renders with KaTeX. Text the user edits is translated as text: a rerun with new text drops the screenshot from the input.

The user's text travels only in `vars.text`, between markers whose name is chosen so that the text cannot contain them (`source_text`, `source_text_2`, …). The prompts tell the model to treat that span as data, to answer with the result only, and to keep line breaks, Markdown, code and placeholders. Text already in the target language gets its own `polish` prompt rather than a conditional instruction, because weaker models read "if the languages match …" as leave to return the input unchanged. Prompt variables: `text`, `sourceLanguage`, `targetLanguage` (an English name plus the tag, e.g. `Japanese (ja)`), `tag`.

## Files to read

- `tool.json`: references between steps, an enum parameter with an `auto` option, a step output (`$steps.prompt.vars`) passed whole into `core/llm`.
- `steps/build-prompt.ts`: a step that reads prompt files with `context.readText` and uses `context.input` to find the screenshot.
- `view/app.ts`: a complete view with `createCommandBar`, a parameter control and `optionLabel`, an editable source that reruns, `copyWithFeedback`, the error area and the reasoning block.

## Tests

`test/manifest.test.ts` checks the manifest: steps, ids, references, files, prompt variables, `toolery check`. `test/build-prompt.test.ts` runs the step with a fake `StepContext` that reads the real prompt files. `test/view.test.ts` drives the view with view-kit's test harness.

`npm run toolery -- build tools/translate` (in the repository folder) writes the installable folder to `tools/translate/dist/translate/`.
