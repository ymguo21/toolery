# formula-latex

Turns a screenshot of a formula into LaTeX source, shown next to a live preview. LaTeX that is selected or typed is rendered as it is, without an AI call. Below the result you can ask for any change to the formula: fix a misread symbol ("the subscript is n, not m"), or change it ("align at the equals signs", "use \frac", "rename x to t"), for a screenshot as for LaTeX you gave.

As an example it shows: a tool that accepts both images and text, `panel: "screenshot"`, a step that calls the AI itself and streams its answer, a step that cleans up a model's reply, a step of its own that takes follow-ups with `reviseRequest`, and a view of its own that renders math without Markdown.

## Pipeline (`tool.json`)

| Step | Uses | Does |
|---|---|---|
| `recognize` | `./steps/recognize.js` | For an image: sends it with `prompts/system.md` and `prompts/user.md` (temperature 0, at most 2048 tokens) and streams the answer as partial output. For text: passes it on unchanged. On a follow-up: asks the AI for the requested change (below). Output `{ text, reasoning, finishReason }`, the shape of `core/llm`. |
| `clean` | `./steps/clean-latex.js` | Turns the reply into plain LaTeX: `{ latex, formulas }`. |

- The steps are TypeScript in `steps/`; `toolery build` compiles each `.ts` into the `.js` the manifest names.
- `input` is `["image", "text"]` and `panel` is `"screenshot"`: picked in the panel, the tool starts a region screenshot.
- The view (`./view/index.html`, source in `view/`) gets `latex` (`$steps.clean.latex`), `image` (`$input.image?`, `null` for text input) and `draft` (`$steps.recognize.text`, previewed while the answer streams). It shows the rendered formula and the editable source; Enter renders the edited source. Copy as plain LaTeX, `$…$` or `$$…$$`. Actions: `copy`, `close`.

## Changing the formula on request

`"followUp": { "step": "recognize", "mode": "revise" }`: once a result is there, whatever the user types below it is a change to make to the formula, a misreading or any other. Each request is a new run of `recognize` and `clean`; the view shows the new version as it shows a first result, also over LaTeX the user had edited by hand.

`recognize` sends, with `prompts/system.md` and the declared temperature and token limit:

1. the first message of the first run: the screenshot with `prompts/user.md`, or, for text input, the user's LaTeX on its own;
2. the current version (`context.followUp.previous.text`) as the AI's reply;
3. `reviseRequest(context.followUp)` from `@toolery/protocol`, the request `core/llm` sends for its own revise turns (the earlier requests in order, the latest winning), with `EDIT_NOTE` after its opening paragraph. The system prompt says to reproduce what is written and change nothing; the note says the requested change wins over that, and that the output rules (LaTeX only, as KaTeX supports it) still apply.

A follow-up without a previous version fails with `step_failed`. Text input makes an AI call only on a follow-up.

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

- `steps/recognize.ts`: `context.host.ai.complete` with an image part, streaming through `onEvent` into `context.progress`, cancellation, and a follow-up handled with `reviseRequest`.
- `steps/clean-latex.ts`: a pure function wrapped in a step, with a retryable `TooleryError`.
- `view/app.ts`: a view that imports `@toolery/view-kit/page` and `/math` only, so its bundle has no Markdown.

## Tests

`test/manifest.test.ts` checks the manifest's structure, references and files, and `toolery check`. `test/clean-latex.test.ts` checks the clean-up step in groups: fences, delimiters, preambles and explanations, documents and reasoning, and the error path. `test/recognize.test.ts` checks the requests `recognize` sends, on a first run and on a follow-up, for a screenshot and for text. `test/view.test.ts` drives the view, including a follow-up over a manual edit; `test/build.test.ts` builds the tool and checks that the view bundles no Markdown.

## Limitations

- The clean-up is heuristic: a reply in which explanation and LaTeX alternate without delimiters keeps the prose in between.
