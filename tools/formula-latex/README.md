# formula-latex

Turns a screenshot of a formula into LaTeX source, shown below a live preview. LaTeX that is selected or typed is rendered as it is, without an AI call. Below the result you can ask about the formula, or ask for any change to it: fix a misread symbol ("the subscript is n, not m"), or change it ("align at the equals signs", "use \frac", "rename x to t"), for a screenshot as for LaTeX you gave; changes can be undone.

As an example it shows: a tool that accepts both images and text, `panel: "screenshot"`, a step that calls the AI itself and streams its answer, a step that cleans up a model's reply, a step of its own that takes follow-ups with `answerFollowUp`, and a view of its own that renders math without Markdown.

## Pipeline (`tool.json`)

| Step | Uses | Does |
|---|---|---|
| `recognize` | `./steps/recognize.js` | For an image: sends it with `prompts/system.md` and `prompts/user.md` (temperature 0, at most 2048 tokens) and streams the answer as partial output. For text: passes it on unchanged. On a follow-up: asks the AI for the requested change (below). Output `{ text, reasoning, finishReason }`, the shape of `core/llm`. |
| `clean` | `./steps/clean-latex.js` | Turns the reply into plain LaTeX: `{ latex, formulas }`. |

- The steps are TypeScript in `steps/`; `toolery build` compiles each `.ts` into the `.js` the manifest names.
- `input` is `["image", "text"]` and `panel` is `"screenshot"`: picked in the panel, the tool starts a region screenshot.
- The view (`./view/index.html`, source in `view/`) gets `latex` (`$steps.clean.latex`), `image` (`$input.image?`, `null` for text input) and `draft` (`$steps.recognize.text`, previewed while the answer streams). It shows the rendered formula and the editable source; Enter renders the edited source. Copy is in the toolbar, and the row under the source has a button for each form: plain LaTeX, `$…$` and `$$…$$`. Actions: `copy`, `close`.

## Questions and changes

`"followUp": { "step": "recognize" }`: once a result is there, the user can type below it, and the model decides per message. A question ("what is this symbol?") gets an answer below the result, as plain text (the view bundles no Markdown). A change, a misreading or any other, gets a new version: a new run of `recognize` and `clean`, which the view shows as it shows a first result, also over LaTeX the user had edited by hand. Changes can be undone, up to 5.

`recognize` passes the request of its first run (`prompts/system.md`, the first message, the declared temperature) to `answerFollowUp` from `@toolery/protocol`, which `core/llm` uses too. The first message is the screenshot with `prompts/user.md`, or, for text input, the user's LaTeX on its own. It adds `EDIT_NOTE` to the follow-up note: the system prompt says to reproduce what is written and change nothing; the note says that a requested change wins over that inside the revised result, and that the rules for the LaTeX (LaTeX only, as KaTeX supports it) still apply.

Text input makes an AI call only on a follow-up.

## The clean-up step

The prompt asks for bare LaTeX, but `cleanLatex` tolerates the usual deviations, in this order:

1. a leading `<think>` block;
2. document scaffolding (`\documentclass`, `\usepackage`, `\begin{document}`);
3. code fences, preferring `latex`, `tex`, `math` or unlabelled ones (an unclosed final fence counts);
4. delimited formulas inside prose (`$$`, `\[`, `\(`, `$`), without taking prices for delimiters;
5. otherwise, prose lines at the start and the end;
6. outer delimiters, stripped from each piece.

Several formulas are stacked in `gathered`, or joined by blank lines when they already carry their own environment. If nothing is left, the step fails with `step_failed` and `retryable: true`, so the view offers a retry. The step uses only the ECMAScript standard library.

## Prompt decisions

- No delimiters, fences or scaffolding: the preview renders the answer in display mode as it is.
- Multi-line formulas use `aligned` (with alignment points) or `gathered`; piecewise definitions use `cases`; matrices use the `*matrix` environment that matches the brackets.
- The prompt names KaTeX-safe alternatives for `\DeclareMathOperator`, `\mbox`, `eqnarray`, `\label` and `\ref`.
- Words inside a formula go in `\text{}`; captions and question numbers are left out; an image with no maths becomes `\text{…}`.

## Files to read

- `steps/recognize.ts`: `context.host.ai.complete` with an image part, streaming through `onEvent` into `context.progress`, cancellation, and follow-ups handed to `answerFollowUp`.
- `steps/clean-latex.ts`: a pure function wrapped in a step, with a retryable `TooleryError`.
- `view/app.ts`: a view that imports `@toolery/view-kit/page` and `/math` only, so its bundle has no Markdown.

## Tests

`test/manifest.test.ts` checks the manifest's structure, references and files, and `toolery check`. `test/clean-latex.test.ts` checks the clean-up step in groups: fences, delimiters, preambles and explanations, documents and reasoning, and the error path. `test/recognize.test.ts` checks the requests `recognize` sends, on a first run and on a follow-up, for a screenshot and for text. `test/view.test.ts` drives the view, including a follow-up over a manual edit; `test/build.test.ts` builds the tool and checks that the view bundles no Markdown.

## Limitations

- The clean-up is heuristic: a reply in which explanation and LaTeX alternate without delimiters keeps the prose in between.
