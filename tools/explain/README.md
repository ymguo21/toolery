# explain

Explains what selected text or a screenshot means: a term or abbreviation, a word in another language (as a short dictionary entry: pronunciation, senses, examples), a sentence in another language, a passage of legal or academic text, code, an error message or log, a shell command, a formula, or, in a screenshot, a chart, a diagram or a dialog. The answer comes in your language and is short; you go deeper by typing below it ("give an example", "simpler"), and switch between a plain and an expert explanation in the toolbar.

As an example it shows: a TypeScript step that prepares the variables and the image for `core/llm` while the prompts stay in files, a prompt sentence built from `context.input` (where the text came from), an `auto` parameter resolved in code, a parameter offered in the toolbar of `core/markdown`, and a text tool that sends the screenshot too, with a switch for models that cannot read images.

## Input

Text: selected in another app, typed into the panel, or recognised from a screenshot (`"input": ["text"]`, `panel` the default `hotkey`). A screenshot reaches the tool through its screenshot hotkey: the host recognises the text and passes it with the image.

## Pipeline

1. `prompt`, `./steps/build-prompt.js` (built from `steps/build-prompt.ts`): turns the input into the prompt variables and the image to send.
2. `explain`, `core/llm`: `prompts/system.md` and `prompts/user.md`, with `vars` and `image` from step 1 and a temperature of 0.3.

The view is `core/markdown`, with `text` and `reasoning` from `explain` and `params: ["level"]`, so the level is a pop-up in the panel's toolbar; changing it explains again.

A dictionary entry has a speaker button beside its headword, which reads the dictionary form and not the pronunciation, so an inflected or misspelled word is heard as the word that was looked up. Read aloud in the toolbar (⌥⌘S) reads the text selected in the panel, else the headword, else the text being explained (`"speak": "$input.text"`). The Mac's own voices read, offline.

The step's variables:

| Variable | Value |
|---|---|
| `text` | The text, without leading blank lines and trailing whitespace. Indentation and line breaks stay, for code. |
| `tag` | The name of the marker around the text, `text_to_explain`, or `text_to_explain_2`, … when the text contains it, so the text cannot close the marker early. |
| `origin` | A sentence saying where the text came from: "The text was selected in Xcode.", "… selected in another app." (no app name known), "… typed into the panel.", or for a screenshot what was recognised and whether the image is attached. |
| `level` | `plain` or `expert`. The system prompt describes both. |
| `language` | The language to write in, as an English name and tag (`Simplified Chinese (zh-Hans)`), with `auto` resolved to the user's first language. |

The system prompt makes the model work out what the text is (a word in another language, a term, a sentence in another language, code, an error or log, a shell command, a formula, a chart or interface, anything else) and explain that, a word in another language as a dictionary entry with a fixed layout (heading with the dictionary form and its pronunciation, at most four senses, one or two examples with translations); use where the text came from as a hint, never as something to mention; start with the answer, keep it short, use Markdown where it helps, and say when something is ambiguous instead of guessing. For a shell command it says plainly when the command deletes data, runs with `sudo`, downloads and runs a script, or turns off a protection.

## Parameters

- `level`: `plain` (default) for someone new to the subject, in everyday words, with an everyday example for a term; `expert` with precise terms and more depth. In the toolbar.
- `language`: the language of the explanation, `auto` (default) meaning the system's first language, `zh-Hans` or `en`.
- `sendImage` (default on): on a screenshot, send the image as well as the recognised text.

## Screenshots and the image

On a screenshot the model gets the image before the text, so it sees charts, diagrams, layout, and what recognition misread. The user message says the recognised text may contain errors and the image shows what it really says. A screenshot in which no text was recognised (a chart, a photo of a diagram) is explained from the image alone.

Turn `sendImage` off on the Tools page for a provider whose model cannot read images: then only the recognised text is sent, the prompt says the image is not available, and a screenshot without recognised text fails with "This tool cannot handle this kind of input".

## Actions

`copy`, `open-url`, `speak` and `close`, which `core/markdown` uses for its Copy button, links in an answer (opened only after the user agrees), reading aloud, and Esc. An explanation never replaces the text it explains, so the tool does not ask for `replace-selection` or `insert-after-selection`.

## Follow-up

`"followUp": { "step": "explain" }` lets the user keep going below the answer. `core/llm` sends the same prompt, the explanation and the conversation so far, and the model decides per message: a question ("give an example", "what does `try?` do?") gets an answer below the explanation; a request for a change ("simpler", "shorter") gets a new explanation, which can be undone, up to 5 times.

## Tests

`test/manifest.test.ts` checks the manifest: `toolery check`, names, icon, parameters, steps, the variables the prompts use, the view, actions and follow-up. `test/build-prompt.test.ts` runs the step for each kind of input, both levels, both `sendImage` values and the language settings, and fills in the prompts to check they contain no `null`, JSON or missing variable. `apps/dev-host/test/explain.test.ts` runs the tool end to end in the development host with the fake AI.

`npm run toolery -- build tools/explain` (in the repository folder) writes the installable folder to `tools/explain/dist/explain/`.
