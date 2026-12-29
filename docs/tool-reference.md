# Tool reference

The complete description of the tool format, api version 0. For a walk-through, read [Creating tools](creating-tools.md) first. The types named here are defined in [`packages/protocol/src`](../packages/protocol/src); the validator is [`packages/runtime/src/validate.ts`](../packages/runtime/src/validate.ts).

- [The tool folder](#the-tool-folder)
- [Manifest fields](#manifest-fields)
- [Steps and views: `use`](#steps-and-views-use)
- [`with` and `$` references](#with-and--references)
- [Parameters](#parameters)
- [Input](#input)
- [`panel`](#panel)
- [Actions](#actions)
- [Follow-up](#follow-up)
- [Core steps](#core-steps)
- [Core views](#core-views)
- [The step API](#the-step-api)
- [Errors](#errors)
- [Pipeline state and run status](#pipeline-state-and-run-status)
- [Limits the validator enforces](#limits-the-validator-enforces)

## The tool folder

Source folder (what you edit):

```
my-tool/
  tool.json          the manifest
  README.md
  prompts/*.md       prompt files, or any other data files the tool reads
  steps/*.ts|*.js    optional: step code
  view/              optional: the tool's own view (index.html, main.ts, style.css)
  test/              optional: tests; never copied into the installable folder
```

Installable folder (what the app and the development host load): `tool.json`, the data files, every step as a `.js` step script, and the view as a bundled page. `toolery build <tool-dir>` writes it to `<tool-dir>/dist/<id>/` (or `<out>/<id>/` with `--out <out>`). A tool whose steps are hand-written `.js` step scripts and whose view is a core view or a hand-written page needs no build: its source folder is already installable.

`toolery build` copies every file except TypeScript sources, dot files, symbolic links, the folders `dist`, `node_modules` and `test`, and the files `package.json`, `package-lock.json`, `tsconfig*.json` and `vitest.config.*`. It compiles each step the manifest names from its `.ts` source when there is one, bundles the view folder when it has a `main.ts`, and fails if the view output contains a network address. `tool.json` is copied byte for byte; the build never rewrites it.

## Manifest fields

`tool.json` is a JSON object (`ToolManifest`). Unknown keys are errors, at every level.

| Field | Type | Required | Rules |
|---|---|---|---|
| `api` | `0` | yes | The version of the tool format. Must be `0`. |
| `id` | string | yes | Lower-case letters, digits and `-`, starting with a letter or digit. Unique among the tools a host loads: hosts load bundled tools first, and a later tool with an id that is already taken is rejected. |
| `name` | localized string | yes | Shown in the panel and on the Tools page. |
| `version` | string | yes | Not empty. Not interpreted. |
| `description` | localized string | no | One sentence shown under the name. |
| `icon` | object `{ symbol, color? }` | no | The symbol hosts show for the tool. See [`icon`](#icon). |
| `input` | array of `"text"`, `"image"` | yes | Not empty, no duplicates. See [Input](#input). |
| `panel` | `"hotkey"` or `"screenshot"` | no | Default `"hotkey"`. See [`panel`](#panel). |
| `params` | object: name → parameter | no | See [Parameters](#parameters). |
| `steps` | array of steps | yes | The main pipeline, run in order. |
| `view` | object `{ use, with? }` | yes | What shows the result. |
| `on` | object: event name → array of steps | no | Handlers run when the view emits the event. |
| `actions` | array of action names | no | What the view may ask the host to do. Default `[]`. See [Actions](#actions). |
| `followUp` | object `{ step, placeholder? }` | no | Lets the user keep working on the result by typing below it: questions, and changes that can be undone. See [Follow-up](#follow-up). |

A **localized string** is either a non-empty string or an object that maps BCP 47 language tags to strings, for example `{ "en": "Summarize", "zh-Hans": "摘要" }`. The object needs at least one entry. The host picks the entry for the interface language: the exact tag, then shorter forms of it (`zh-Hans-CN` → `zh-Hans` → `zh`), compared without regard to case; then `en`; then the first entry.

A **step** (in `steps` or under `on`) is an object `{ id, use, with? }`:

| Key | Rules |
|---|---|
| `id` | Lower-case letters, digits and `-`, starting with a letter or digit. Unique within its list. Not one of `input`, `params`, `steps`, `event`, `settings`. |
| `use` | `"core/<name>"` or `"./<path>"`, see below. |
| `with` | Optional object of JSON values: the step's input, see [`with` and `$` references](#with-and--references). |

Parameter names and event names start with a letter and contain letters, digits, `_` or `-`.

### `icon`

```json
"icon": { "symbol": "character.bubble", "color": "blue" }
```

- `symbol`: the name of an [SF Symbol](https://developer.apple.com/sf-symbols/), not empty. The app draws it beside the tool's name in the panel's tool list, the panel's toolbar and the Tools page, in the colour of secondary text. A name the system does not know shows the default symbol, `wrench.and.screwdriver`; a host without SF Symbols (the development host) ignores it.
- `color`: optional, one of `blue`, `green`, `purple`, `orange`, `red`, `pink`, `teal`, `yellow`, `gray`. Default `orange`. A tint for hosts that draw one; the macOS app does not.

Without `icon` a tool gets the default symbol, `wrench.and.screwdriver`. The bundled tools use `character.bubble` / `blue` (translate), `text.badge.checkmark` / `green` (grammar-review), `function` / `purple` (formula-latex), `lightbulb` / `orange` (explain) and `tablecells` / `teal` (table-extract).

A pipeline is a straight sequence. There are no branches or loops in the manifest; a decision belongs inside a step (see `tools/translate/steps/build-prompt.ts`, which chooses between four prompt pairs).

## Steps and views: `use`

| Form | Meaning |
|---|---|
| `"core/<name>"` | A step or view built into the app. `<name>` is lower-case letters, digits and `-`. |
| `"./<path>"` | A file in the tool's folder. Uses `/` as separator, has no empty segments and does not leave the folder with `..`. |

A `./` step names the **file the app loads**: always a `.js` step script, such as `"./steps/measure.js"`. If the folder has `steps/measure.ts`, `toolery build` compiles it into `steps/measure.js`. A manifest that names a `.ts` file is refused by `toolery check`, `toolery build` and the core, with a message that says which `.js` name to use.

A `./` view names the page, by convention `"./view/index.html"`. The host serves the folder that contains the page.

## `with` and `$` references

Values under `with` (of a step or of the view) are JSON. A string that starts with `$` is a reference, replaced by the value it points to:

| Reference | Value |
|---|---|
| `$input.<path>` | The pipeline input, see [Input](#input). |
| `$params.<name>` | A parameter's value for this run. |
| `$steps.<id>` or `$steps.<id>.<path>` | The output of a step, or a field in it. |
| `$event.<path>` | The payload the view sent with the event. Only in steps under `on`. |
| `$settings.<path>` | User settings: `locale` (interface language), `theme` (`"light"` or `"dark"`), `languages.primary`, `languages.secondary`. |

Rules:

- The whole string must be the reference. There is no interpolation inside a longer string: `"Hello $input.text"` is a plain string, and so is anything that does not start with `$`.
- `$$` at the start is an escape: `"$$5"` is the literal string `"$5"`.
- A path is a list of segments separated by `.`; a segment is letters, digits, `_` and `-`. A segment that is a non-negative integer indexes an array (`$input.ocr.lines.0.text`).
- References are found in nested objects and arrays too (`"vars": { "text": "$input.text" }`). Object keys are never references.
- A value is copied: a step cannot change pipeline state through its input.
- End a reference with `?` to make it optional: `"$input.image?"`.

What a reference resolves to when there is no value (a field that is absent, or a step that has not finished):

| Where | Plain reference | Optional reference (`?`) |
|---|---|---|
| Step input (`steps`, `on`) | the step fails with `unresolved_reference` | `null` |
| View props (`view.with`) | `null` | `null` |

Main steps see the outputs of main steps that have finished. A step under `on` sees those plus the outputs of the earlier steps of its own handler. View props are resolved again for every snapshot, so a view sees partial output while a step is still running.

The validator rejects a malformed reference (an unknown root, a bad segment, `$steps` without an id) and `$event` outside `on`.

## Parameters

`params` maps a name to one of:

| `type` | Other keys | `default` |
|---|---|---|
| `"string"` | `label?`, `multiline?` (boolean) | string |
| `"boolean"` | `label?` | boolean |
| `"number"` | `label?`, `min?`, `max?` (numbers, `min` ≤ `max`) | a finite number within `min`/`max` |
| `"enum"` | `label?`, `options`: non-empty array of `{ value: string, label?: localized string }`, values unique | one of the option values |

`label` is a localized string. `default` is required and must be a valid value.

The value a run uses is, from lowest to highest priority: the `default`; the value the user set on the Tools page (`HostSettings.toolParams`); values from a rerun the view or a toolbar control asked for. A value of the wrong type, out of range, or for an undeclared parameter is ignored with a warning in the log. Rerun values accumulate over the reruns of one panel.

Where parameters appear:

- in steps, as `$params.<name>` in `with` and as `context.params`;
- on the app's Tools page, as a control for each declared parameter;
- in the panel's toolbar, only when the view lists the parameter in the controls it declares (see [Views](views.md#commands-and-the-toolbar)). Changing such a control runs the pipeline again with the new value;
- in the view, as `snapshot.tool.params` (the declarations) and `snapshot.state.params` (the values).

## Input

The pipeline input is one of:

```ts
interface TextInput {
  kind: "text";
  text: string;
  source: "selection" | "screenshot" | "typed" | "file";
  app?: { bundleId?: string; name?: string };   // the app the text was taken from
  ocr?: OcrResult;                               // when the text was recognised from a screenshot
  image?: ImageRef;                              // the screenshot it was recognised from
}

interface ImageInput {
  kind: "image";
  image: ImageRef;                               // { id, mime, width, height }
  source: "selection" | "screenshot" | "typed" | "file";
  app?: { bundleId?: string; name?: string };
}

interface OcrResult {
  text: string;                                  // lines joined with "\n"
  lines: { text: string; box: { x, y, width, height }; confidence: number }[];   // box: 0..1, origin top left
  languages?: string[];
}
```

The host chooses the source: `selection` (selected text in another app), `typed` (typed into the panel), `screenshot` (a region screenshot), `file` (an image file given to `toolery-run --image`, for a tool that takes images).

`input` in the manifest lists the kinds the tool accepts. What the host does:

| The user gives | Tool accepts `"image"` | Tool accepts only `"text"` |
|---|---|---|
| selected or typed text | the run fails with `unsupported_input` unless `"text"` is listed too | `TextInput` |
| a screenshot | `ImageInput` | the host runs OCR first and passes a `TextInput` with `source: "screenshot"`, the recognised `text`, the `ocr` lines and the `image` |

So a text tool works on screenshots without any extra code, and can still send the image to the AI: `$input.image?` is the screenshot when there is one and `null` otherwise. The development host has no OCR; paste an `OcrResult` JSON on its page instead.

An `ImageRef` is a handle. The bytes stay with the host; the gateway asks for them when it builds an AI request, and a view asks for a data URL with `view.imageUrl(ref)`.

## `panel`

The panel lists the enabled tools. Picking a tool there stands for one of its entries:

- `"hotkey"` (default): like the tool's own hotkey, the tool works on the selected text, or on text typed into the panel.
- `"screenshot"`: the app takes a region screenshot first, like a screenshot hotkey.

The tool's author decides; it is not a user setting. `formula-latex` and `table-extract` use `"screenshot"`; the other bundled tools use the default.

## Actions

`actions` lists what the view may ask the host to do. A request for an action the manifest does not list is answered with `permission_denied`. Declare only what your view uses.

| Action | Payload | What the host does |
|---|---|---|
| `copy` | `{ text: string }` | Puts the text on the clipboard. |
| `replace-selection` | `{ text: string }` | Replaces the text the input was taken from, in the other app. Meaningful only when `input.source` is `"selection"`. |
| `insert-after-selection` | `{ text: string }` | Inserts the text after that selection. |
| `open-url` | `{ url: string }` | Shows the address and opens it only if the user agrees. The app opens only `http` and `https` addresses. |
| `speak` | `{ text: string, language?: string }` | Reads the text aloud with a voice installed on the Mac, offline, in place of anything it is still reading. `language` is a BCP 47 tag; without it the host detects the language. Text that is empty or only whitespace stops reading, and so does closing the panel. The answer comes when reading starts or stops, not when it ends. |
| `close` | `{}` | Closes the panel; a run still going is cancelled. |

The result of an action is a JSON value, usually `null`, or an error.

## Follow-up

With `followUp`, the panel offers an input field below the result once the run has ended `done`, and an undo control beside it. Both belong to the host (the app draws them natively, the development host in its page); views draw neither.

```json
"followUp": { "step": "translate", "placeholder": { "en": "Ask, or ask for a change", "zh-Hans": "提问，或提出修改" } }
```

| Key | Rules |
|---|---|
| `step` | Id of a step in `steps` (not one under `on`). That step gets `context.followUp`. |
| `placeholder` | Optional localized string: the hint in the input field. |

Unknown keys are errors. Without `followUp` the tool has no follow-up.

**One conversation per panel.** Each message the user types runs `step` once more on the version the panel shows, with its `with` resolved as in the main run and with `context.followUp`; no other step runs yet. The step decides what the message is and returns one of two things (and may publish partials of the same shape with `context.progress`):

```ts
{ kind: "answer", text: string }                                // a question: the answer joins the conversation, the result stays
{ kind: "revision", output: JsonObject, note?: string | null }  // a change: `output` replaces the step's output, same shape as its ordinary output
```

Anything else fails the message with `step_failed`.

- **An answer** starts no run: the result and the run id stay as they are. The partial text streams in `snapshot.followUp.pending`, then the answer joins `turns`.
- **A revision** shows as a new run from its first partial (or its result) on, so a view needs nothing new to show it: a new run id, the input and parameter values of the version it revises, the steps before `step` `done` at once with their earlier outputs, `step` running with the partial `output`, the later steps pending. When the step returns, it is `done` and the later steps run. A run that ends `done` becomes the current version and the revision joins `turns`. If `step` or a later step fails, or the revision is stopped, the run ends `error` or `cancelled`, nothing joins `turns`, and the next message builds on the last good version.
- **Undo** (the host's control) goes back one version: the run of the previous version becomes the panel's run again, with its run id, its state, its `on` handlers and further follow-ups, as if it had never been replaced. The revision it undoes stays in `turns`, marked `undone`; the conversation is never shortened. Up to 5 versions back; there is no redo. While a failed or stopped revision is shown, undo goes back to the version it tried to revise, without using up a step. Undo is refused while a message is in flight and when there is nothing to go back to.
- One message at a time: a new one stops the one in flight, whichever kind. `cancel` (the view's, or the host's) stops it too, and leaves the version's `on` handlers working.
- A message is accepted only when the tool declares `followUp` and the panel has a run that ended `done` since the last rerun; it is trimmed, and an empty one is refused. A rerun with new text or parameters, or a retry of an ordinary run, starts over and clears the conversation and the versions; a retry (`rerun` with nothing changed) while a failed or stopped revision is shown repeats that message. The conversation lives in memory while the panel is open; there is no limit on the number of messages.

What the step sees (`context.followUp`, present only for `step`, only while it runs for a follow-up):

```ts
interface StepFollowUp {
  instruction: string;            // what the user typed, trimmed
  current: JsonObject;            // the step's output in the version the panel shows now
  original: JsonObject;           // the step's first output, where the conversation starts
  turns: (                        // the conversation so far, oldest first
    | { kind: "answer"; instruction: string; text: string }
    | { kind: "revision"; instruction: string; output: JsonObject; note: string | null; undone: boolean }
  )[];
}
```

[`core/llm`](#corellm) handles follow-ups. A step of your own that calls the AI gets the same behaviour from `answerFollowUp(context, request, options?)` in `@toolery/protocol`: give it the request of an ordinary run (system prompt, first user message, temperature) and return what it returns:

```ts
import { answerFollowUp, defineStep } from "@toolery/protocol";

// in run(input, context), with `request` built as for the first run:
if (context.followUp) return { ...(await answerFollowUp(context, request)) };
```

`options.note` adds sentences of the tool's own to the follow-up note. `tools/formula-latex/steps/recognize.ts` is a complete example: it sends the screenshot again, or the LaTeX the user gave, and adds a note saying that a requested change wins over its prompt's "reproduce what is written". A step that does not call the AI decides with its own logic and returns either kind.

Every bundled tool has follow-up: questions and changes about a translation (Translate), about the review's changes (English grammar), about a formula (Formula to LaTeX, in its own step), about an explanation (Explain) and about a table (Extract table).

What views and hosts see (`snapshot.followUp`, present whenever the tool declares `followUp`):

```ts
interface FollowUpState {
  placeholder: string | null;     // in the interface language
  available: boolean;             // a follow-up would be accepted now
  turns: (                        // completed messages, oldest first; the current version is in `props`
    | { kind: "answer"; instruction: string; text: string }
    | { kind: "revision"; instruction: string; note: string | null; undone?: boolean }
  )[];
  pending: {                      // the message in progress, or the last one that failed or was stopped
    instruction: string;
    status: "running" | "error";
    kind: "answer" | "revision" | null;   // null until the step has said which it is
    text?: string;                // the partial answer; a revision's partial output is in `state`
    error?: ErrorInfo;            // code "cancelled" when it was stopped
  } | null;
  undoable: number;               // how many times undo is possible now, 0 to 5 (one more while a failed or stopped revision is shown)
}
```

## Core steps

All core steps reject input of the wrong type with `step_failed`, naming the key.

### `core/llm`

One AI request, sent to the provider the user chose for the tool, streamed into the step's partial output.

| Input | Type | Notes |
|---|---|---|
| `system` | string | System prompt template. At most one of `system` and `systemFile`. |
| `systemFile` | string | Path of a file in the tool folder that holds the system prompt template. |
| `prompt` | string | User message template. Exactly one of `prompt` and `promptFile`. |
| `promptFile` | string | Path of a file in the tool folder that holds it. |
| `vars` | object | Values for `{{name}}` placeholders in both templates. |
| `image` | `ImageRef` or `null` | Sent with the user message, before the text. |
| `temperature` | number ≥ 0 | Otherwise the provider's default. |
| `maxTokens` | positive integer | Otherwise the provider's default. |
| `responseFormat` | `"text"` or `"json"` | `"json"` asks the provider for a JSON object where it can. |

Other keys are rejected. Placeholders are `{{name}}` (spaces inside the braces are allowed; names are letters, digits, `_`, `-` and `.`). They are filled in one pass, so placeholders inside inserted values stay as they are. A value that is not a string is inserted as JSON text. A placeholder without a value in `vars` fails the step. Keep user text in `vars`, never in the template itself.

Output: `{ text: string, reasoning: string | null, finishReason: "stop" | "length" | "content_filter" | "other" }`. While the answer streams, the partial output has the same shape with `finishReason: null`. `reasoning` holds what a model exposed as its reasoning (from a separate field, or from a `<think>` block at the start of the reply), and `text` has it removed.

**On a follow-up** (when it is the tool's `followUp.step`), `core/llm` builds the system prompt and the first user message as for an ordinary run (same files, vars and image) and hands them to `answerFollowUp` from `@toolery/protocol` ([`follow-up.ts`](../packages/protocol/src/follow-up.ts)), which a tool's own step can call too:

- System: the tool's system prompt (if any), a blank line, then a fixed note (`FOLLOW_UP_NOTE`). It tells the model that the user continues the conversation about its result, and to decide per message: to change the result, reply with the complete revised result between `<revised_result>` and `</revised_result>` on lines of their own, following every rule given for the result and its format, changing only what is asked, the later of conflicting requests winning, then optionally one short sentence saying what changed; for anything else, answer directly, without the tags and without the result's formatting rules.
- Messages: the first user message; the first result (`original.text`) as the assistant's reply; every turn as it happened (the instruction, then the answer, or the revised result in its tags followed by its note); the new instruction. When the version the panel shows is not the last result in that transcript (the user undid something), the new message first says so and restates the current result in the tags.
- `temperature` stays; `maxTokens` and `responseFormat` are not sent: a reply may be an answer, and a JSON mode would forbid the tags.
- The reply is a revision exactly when it starts with `<revised_result>` (leading whitespace allowed): the text up to `</revised_result>` (to the end when it never comes) is the new `text`, and what follows is the note. Anything else is an answer, as written. Partials are published once the start of the reply tells which it is; a partial closing tag is held back. A revision's `output` is `{ text, reasoning, finishReason }`, the step's ordinary output.

A first result, earlier revision or current version without a non-empty `text`, an empty reply and an empty revised result fail the message with `step_failed`.

### `core/normalize-text`

Cleans text taken from a selection or recognised from a screenshot.

| Input | Default | Notes |
|---|---|---|
| `text` | `""` | |
| `ocr` | see notes | An `OcrResult` or `null`. When the key is absent and `text` equals the pipeline input's text, the input's OCR lines are used, so the manifest need not reference `$input.ocr`. `null` forces the plain-text rules. |
| `removeLineBreaks` | `true` | Join lines broken by layout. |
| `stripCommentMarkers` | `true` | Remove comment, quote and line-number prefixes present on every line. |
| `splitIdentifiers` | `false` | Split a lone code identifier into words (`maxRetryCount` → `max retry count`). |
| `fixOcrPunctuation` | `false` | Normalise punctuation width in OCR text. |

Output: `{ text, paragraphs: string[], changed: boolean }`. `text` is the paragraphs joined by a blank line; `changed` says whether it differs from the trimmed input. The rules are described in [`packages/steps-text/README.md`](../packages/steps-text/README.md).

### `core/detect-language`

Input: `text`. Output: `{ language, confidence, kind, script }`: `language` is a BCP 47 tag (`zh-Hans` / `zh-Hant` for Chinese, `und` when undecidable), `confidence` 0..1 (a rough indication), `kind` `"word"`, `"phrase"` or `"sentence"`, `script` an ISO 15924 code.

### `core/pick-target-language`

Chooses a translation target.

| Input | Default | Notes |
|---|---|---|
| `source` | `"und"` | The source language, e.g. from `core/detect-language`. |
| `target` | `"auto"` | A tag, or `"auto"`. |
| `primary` | `"auto"` | The user's first language; `"auto"` takes `languages.primary` from the user's settings (`$settings.languages.primary`). |
| `secondary` | `"auto"` | The user's second language; `"auto"` takes `languages.secondary` from the user's settings. |

Output: `{ target, reason }`. An explicit target wins (`reason: "explicit"`). Otherwise a source in the first language goes to the second (`"secondary"`), anything else, including `und`, to the first (`"primary"`). Tags are compared by their language subtag. A second language that is empty or the same language as the first is replaced by English, or by Simplified Chinese when the first language is English.

### `core/diff`

Input: `before`, `after` (strings). Output, a `DiffResult`:

| Field | Meaning |
|---|---|
| `segments` | The text as alternating pieces: `{ type: "equal", text, beforeStart, afterStart }` and `{ type: "change", id }`. |
| `changes` | `{ id, type: "replace" \| "insert" \| "delete", kind: "text" \| "punctuation" \| "case" \| "whitespace", before, after, beforeStart, beforeEnd, afterStart, afterEnd, removesLineBreak, sentenceStart, sentenceEnd }`, ids `c0`, `c1`, … in document order. Offsets are UTF-16 code units. |
| `identical` | The texts are equal. |
| `changeRatio` | Changed tokens divided by all tokens, 0..1. |
| `largeChange` | The ratio is high for a text long enough to judge: the model probably rewrote or answered the text instead of editing it. |
| `coarse` | The texts were too different for a word-level diff; there is one change. |

Words are compared in Latin and other spaced scripts, single characters in Chinese and Japanese. See [`packages/steps-diff/README.md`](../packages/steps-diff/README.md).

### `core/clean-rewrite`

Cleans a model's rewrite of a text before it is compared with the original.

Input: `original`, `text` (strings), `finishReason` (optional, the `finishReason` of `core/llm`). Output: `{ text, cleaned }`, where `cleaned` names the clean-ups applied: `result-tag` (keeps what is between `<result>` and `</result>`), `no-change-reply`, `preamble`, `trailing-note`, `code-fence`, `quotes`, `line-endings`, `whitespace`. Each fires only when the shape is unmistakable and the original does not have it.

It fails with `step_failed` (retryable) when `finishReason` is `"length"`, because a cut-off rewrite would show as deletions; with `content_filter` when it is `"content_filter"`; and with `step_failed` when the text is empty.

## Core views

A core view is used with `"view": { "use": "core/<name>", "with": { … } }`. Both are in [`packages/view-kit/views`](../packages/view-kit/views).

### `core/markdown`

The general result view.

| Prop | Type | Shown as |
|---|---|---|
| `text` | string | Markdown with math (KaTeX) and highlighted code, rendered as it streams. |
| `reasoning` | string or null | A collapsed card above the text. |
| `speak` | string or null | For a tool that may `speak`: what the `speak` command reads when no text is selected and the result is not a dictionary entry, for example the text that was looked up (`"$input.text"`). Default: the result. |
| `params` | array of parameter names | The tool's parameters to offer as controls in the toolbar; changing one reruns the tool. Default: none. |

It emits no events. Commands (see [Views](views.md#commands-and-the-toolbar)):

| Command | Shortcut | When |
|---|---|---|
| `cancel` | none (Esc closes the panel, which stops the run) | while running |
| `retry` | ⌘R | after an error (the error panel has the button) or a cancellation; once there is a result, "Regenerate" with no toolbar button |
| `speak` | ⌥⌘S | when `speak` is allowed; reads the selected text, else the headword of a dictionary entry, else the `speak` prop, else the result; while something is read, it stops it |
| `copy` | ⌘C (selected text is copied as usual) | primary; enabled when there is text |
| `replace` | ⌘↩ | when `replace-selection` is allowed and the input came from a selection |
| `close` | Esc | when `close` is allowed; no toolbar button |

Actions it uses: `copy` (the copy command and the copy button of code blocks), `replace-selection`, `open-url` (links in the text), `speak`, `close`. Without `copy` it falls back to the page's clipboard API.

When `speak` is allowed, a level-3 heading made of a word and its pronunciation (`### run /rʌn/`, `### 你好 nǐ hǎo`) gets a Read aloud button that reads the word without the pronunciation; a second click stops it. When such a heading comes first, the result is laid out as a dictionary entry: a large headword, the senses (list items that start with the part of speech in italics), and the examples in a well. The examples are what follows a bold line of its own (`**Examples**`): for each, a sentence and, on the next line, its translation. While a headword has the button, the toolbar shows Read aloud only when something else is being read.

With a [follow-up](#follow-up) it shows the conversation below the result: each message, each answer as Markdown (the pending one as it streams), a line for each revision (dimmed once undone), and why a message failed. A new version from a revision or an undo arrives as `text` like any result; the copy command copies the version shown. Once a revision is done, the words it changed relative to the version before it are marked (new text underlined on the palette's highlight, a thin bar where text was removed); an undo brings back the marks of the version it returns to. The user can turn the marks off in Settings (`markRevisions` in the snapshot).

### `core/diff-review`

Shows a rewrite as inline changes that the user accepts or rejects one by one, then copies or writes back the result.

| Prop | Type | Use |
|---|---|---|
| `original` | string | The original text. Falls back to the input text. |
| `revised` | string | The model's text, shown while `diff` is still `null` (while streaming). `<result>` tags are hidden. |
| `diff` | `DiffResult` | The output of `core/diff`. |
| `params` | array of parameter names | The tool's parameters to offer as controls in the toolbar; changing one reruns the tool. Default: none. grammar-review passes `["strength"]`. |

Event: `explain`, with payload `{ changeId, before, after, context, contextAfter, locale }`: the change (whitespace described in words), the sentence it is in, the sentence after it, and the interface language. The handler's last step should output `{ text }` (as `core/llm` does); partial `text` streams into the row of the change, and a first line `[required]`, `[recommended]` or `[optional]` becomes a word at its start. Without an `on.explain` handler, asking for an explanation shows a `step_not_found` error on the change.

Commands:

| Command | Shortcut | Toolbar button | When |
|---|---|---|---|
| `cancel` | none | yes | while the revision streams |
| `retry` | ⌘R | no (the error panel has it) | after an error or a cancellation, and once there is a result |
| `previous`, `next` | ↑ ↓ | no | while reviewing |
| `accept` | ↩ | no (in the change's row) | while reviewing |
| `reject` | ⌫ (also Delete) | no (in the change's row) | while reviewing |
| `explain` | E | no (in the change's row) | the current change has no explanation yet, or its last one failed |
| `accept-all` | none | yes | some change is not accepted |
| `explain-all` | none | yes | some change can be explained |
| `undo` | ⌘Z | no | a decision to undo |
| `replace` | ⌘↩ | yes, primary | while reviewing, `replace-selection` allowed and the input came from a selection |
| `copy` | ⌘C | no (on the text card) | while reviewing, or when there are no changes |
| `close` | Esc | no | when `close` is allowed |

The current change's row in the list has the buttons Accept, Reject and Explain; E explains it too. One change is open at a time: the first undecided one when the review starts; each decision closes it and opens the next undecided one (wrapping to the top), and none when everything is decided.

Actions it uses: `replace-selection`, `copy`, `close`. Undecided changes count as accepted for replace and copy. Changes that delete a line break start out rejected.

With a [follow-up](#follow-up) it shows the conversation below the review, as `core/markdown` does. An answer starts no run, so the decisions, the current change and open explanations stay as they are while it is answered; `explain` keeps working beside it. When a revision, an undo or a rerun brings a new diff of the same original text, each decision already made carries over to the same change in the new diff (same removed and inserted text, matched in document order); new or altered changes are undecided, and the first undecided change opens. The changes a revision brought in get a dot in the accent colour (unless the user turned revision marks off).

## The step API

A step file exports a step definition as its default export:

```ts
import { defineStep } from "@toolery/protocol";

export default defineStep({
  name: "my-tool/my-step",            // for logs and error messages
  async run(input, context) {         // input: the resolved `with` object
    return { result: "…" };           // a plain JSON object
  },
});
```

`defineStep` only adds type checking. The output must be a plain object of JSON values; members that are `undefined` are dropped, and anything else JSON cannot carry fails the step with `step_failed`.

### Step scripts

What the host loads is a **step script**: JavaScript, the body of a CommonJS module, evaluated as

```js
(function (module, exports, require) { "use strict"; /* the file */ })
```

The step definition is taken from `module.exports.default`, `exports.default` or `module.exports`. `require("@toolery/protocol")` returns the host's own protocol package, so a `TooleryError` thrown by a step is the class the runtime recognises; any other `require` throws. `toolery build` produces this format from a TypeScript or JavaScript source and bundles in whatever else the source imports. A hand-written step script needs no build:

```js
const { defineStep } = require("@toolery/protocol");

module.exports = defineStep({
  name: "my-tool/upper",
  run(input) {
    return { text: String(input.text).toUpperCase() };
  },
});
```

Step code runs in JavaScriptCore in the app and in a Node `vm` context in the development host. It can rely on the ECMAScript 2022 standard library and on what `context` provides, nothing else: there is no `fetch`, `setTimeout`, `TextDecoder`, `AbortController` or DOM, and `Intl` may be missing. The syntax level is ES2022; `toolery build` lowers newer syntax or refuses to build. A step file is evaluated once and kept until its text changes, so module-level variables live across runs; do not keep run state in them.

### `StepContext`

| Member | Type | Use |
|---|---|---|
| `host.ai` | `AiClient` | `complete(request, options?)`: an AI request to the provider chosen for the tool. |
| `host.log(level, message, data?)` | | `level`: `"debug"`, `"info"`, `"warn"`, `"error"`. Shows in the host's log, prefixed with the tool and step id. |
| `host.now()` | number | Milliseconds since an arbitrary start, for measuring durations. |
| `cancel` | `CancelToken` | `cancelled` (boolean), `onCancel(listener)` (returns an unsubscribe function), `throwIfCancelled()`. |
| `params` | object | The run's parameter values (a copy). |
| `input` | `PipelineInput` | The pipeline input (a copy), for steps that need more than `with` passes. |
| `settings` | `{ languages: { primary, secondary }, locale }` | The user's languages and the interface language. |
| `readText(path)` | `Promise<string>` | Reads a UTF-8 file in the tool folder. The path is relative to the folder, with or without `./`. A path that leaves the folder fails with `permission_denied`; a missing file with `step_failed`. |
| `progress(partial)` | | Publishes a partial output (a JSON object) while the step runs; each call replaces the previous one. The view sees it as the step's output. Ignored after cancellation. |
| `followUp` | `StepFollowUp` or absent | Only for the manifest's `followUp.step`, only while it runs for a follow-up: the instruction, the current and the first output of the step, and the conversation so far. The step returns an answer or a revision. See [Follow-up](#follow-up). |

### AI requests

```ts
interface AiRequest {
  system?: string;
  messages: { role: "user" | "assistant"; content: string | AiContentPart[] }[];
  temperature?: number;
  maxTokens?: number;
  responseFormat?: "text" | "json";
}
type AiContentPart = { type: "text"; text: string } | { type: "image"; image: ImageRef };

interface AiCallOptions {
  onEvent?: (event: { type: "text"; delta: string } | { type: "reasoning"; delta: string }) => void;
  cancel?: CancelToken;
}

interface AiResult {
  text: string;                 // the answer, reasoning removed
  reasoning?: string;
  finishReason: "stop" | "length" | "content_filter" | "other";
  usage?: { inputTokens?: number; outputTokens?: number };
  provider: string;             // provider id that served the request
  model: string;
}
```

A request names no model: the user picks the provider (and with it the model) per tool. A temperature or token limit in the request overrides the provider's defaults. Pass `cancel: context.cancel` so that cancelling the run stops the request. `result.text` is always the concatenation of the `text` deltas. Failures reject with a `TooleryError`. `tools/formula-latex/steps/recognize.ts` is a complete example.

### Errors from steps

Throw `TooleryError` (from `@toolery/protocol`) to choose the error code the view shows:

```ts
throw new TooleryError({ code: "unsupported_input", message: "There is no text to translate" });
```

`message` is for developers, in English; the view shows a localized text for the `code`. Set `retryable: true` when trying again may help. Any other thrown value becomes `step_failed`. The runtime adds the step id.

## Errors

`ErrorInfo` is `{ code, message, step?, status?, provider?, retryable?, detail? }`. The codes:

| Code | Raised when |
|---|---|
| `auth` | The provider refused the key. |
| `quota` | The account is out of credit or over its quota. |
| `rate_limit` | Too many requests. |
| `model_not_found` | The provider does not know the model. |
| `bad_request` | The provider refused the request, a request from a view or host was malformed, or a host's follow-up or undo was refused. |
| `content_filter` | The provider's content filter blocked the prompt or the answer. |
| `server` | The provider failed or is overloaded. |
| `network` | The connection failed, or a stream ended without the provider's end signal. |
| `timeout` | No response head within 60 s, or no data for 90 s. |
| `cancelled` | The user or the host cancelled. |
| `not_configured` | No AI provider is set up, the provider has no model, its base URL is unusable, it has no key, or the tool is not loaded. |
| `permission_denied` | The view asked for an action the manifest does not list, a file path left the tool folder, or a request URL did not match the provider's origin. |
| `invalid_manifest` | `tool.json` is invalid. `detail.issues` lists `{ path, message }`. |
| `step_not_found` | No core step of that name, a step file that does not load or exports no step, or no `on` handler for an event. |
| `step_failed` | A step threw something other than a `TooleryError`, or a core step got bad input. |
| `unresolved_reference` | A plain reference in step input had no value. |
| `unsupported_input` | The tool does not accept the input's kind, or the input is malformed. |
| `unknown` | Anything else. |

## Pipeline state and run status

The runtime keeps one `PipelineState` per run; references resolve against it and every view snapshot carries a copy.

```ts
interface PipelineState {
  runId: string;
  toolId: string;
  status: "running" | "done" | "error" | "cancelled";
  input: PipelineInput;
  params: JsonObject;                                   // the values in effect
  steps: { [stepId: string]: {                          // main steps only
    status: "pending" | "running" | "done" | "error";
    output?: JsonObject;                                // partial while running, final when done
    error?: ErrorInfo;
  } };
  error?: ErrorInfo;                                    // why the run ended in "error" or "cancelled"
}
```

- A run starts `running` with every step `pending`, runs the steps in order and ends `done`, or `error` at the first step that fails.
- Cancelling ends the run as `cancelled` at once. The step that was running becomes `error` with code `cancelled` and keeps its partial output. Late results are dropped.
- A rerun (from the view or a toolbar control) cancels the current run and starts a new one in the same panel. Parameter changes accumulate. New text replaces `input.text` and drops `input.ocr` and `input.image`, which belong to the screenshot, not to the edited text. Text sent for an image input is ignored.
- Steps under `on` do not appear in `steps`; their result goes to the view as the answer to its `emit`. Cancelling a run also cancels its handlers.
- A follow-up that revises the result is a new run whose steps before the follow-up step start `done` with the outputs of the version it revises. A follow-up answered with an answer changes no run state; the answer is in `snapshot.followUp`. Undo makes an earlier run current again, with its run id and state. See [Follow-up](#follow-up).

## Limits the validator enforces

`toolery check`, `toolery build` and every host validate `tool.json` with the same function and report every problem with its path (`steps[1].use: …`):

- `api` is `0`; `id`, `name`, `version`, `input`, `steps` and `view` are present; no unknown keys anywhere (manifest, steps, view, parameters, enum options).
- `id` and step ids: `^[a-z0-9][a-z0-9-]*$`; step ids unique within their list and not `input`, `params`, `steps`, `event` or `settings`.
- Parameter and event names: `^[A-Za-z][A-Za-z0-9_-]*$`.
- Localized strings: non-empty; object keys are BCP 47-shaped tags (`^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$`) with string values.
- `input`: non-empty, only `"text"` and `"image"`, no duplicates. `panel`: `"hotkey"` or `"screenshot"`.
- Parameters: a known `type`; `default` present and valid for the type; `enum` options non-empty with unique values; `min` ≤ `max`.
- `use`: `core/<name>` or a `./` path inside the folder that names a file.
- `icon`: an object with a non-empty `symbol` and, optionally, one of the nine `color` names.
- `with`: JSON values only; references well-formed; `$event` only under `on`.
- `actions`: only the five known names.
- `followUp`: only `step` and `placeholder`; `step` is the id of a step in `steps`; `placeholder` a localized string.

`toolery check` also checks that every `./` file the manifest names exists, a step either as its `.js` file or as the `.ts` file it is built from. Installing a tool in the app checks that every `./` file exists in the chosen folder as the app loads it (a step as its `.js` file); a source folder whose steps are still TypeScript is refused with a message that says to run `toolery build` and install the folder it writes. Limits on what a view declares as commands are listed in [Views](views.md#limits).
