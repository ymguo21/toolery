# formula-latex

Turns a screenshot of a formula into LaTeX source, shown next to a live preview. LaTeX that is selected or typed is rendered as it is, without an AI call.

As an example it shows: a tool that accepts both images and text, `panel: "screenshot"`, a step that calls the AI itself and streams its answer, a step that cleans up a model's reply, and a view of its own that renders math without Markdown.

## Pipeline (`tool.json`)

| Step | Uses | Does |
|---|---|---|
| `recognize` | `./steps/recognize.js` | For an image: sends it with `prompts/system.md` and `prompts/user.md` (temperature 0, at most 2048 tokens) and streams the answer as partial output. For text: passes it on unchanged. Output `{ text, reasoning, finishReason }`, the shape of `core/llm`. |
| `clean` | `./steps/clean-latex.js` | Turns the reply into plain LaTeX: `{ latex, formulas }`. |

- The steps are TypeScript in `steps/`; `toolery build` compiles each `.ts` into the `.js` the manifest names.
- `input` is `["image", "text"]` and `panel` is `"screenshot"`: picked in the panel, the tool starts a region screenshot.
- The view (`./view/index.html`, source in `view/`) gets `latex` (`$steps.clean.latex`), `image` (`$input.image?`, `null` for text input) and `draft` (`$steps.recognize.text`, previewed while the answer streams). It shows the rendered formula and the editable source; Enter renders the edited source. Copy as plain LaTeX, `$…$` or `$$…$$`. Actions: `copy`, `close`.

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

- `steps/recognize.ts`: `context.host.ai.complete` with an image part, streaming through `onEvent` into `context.progress`, and cancellation.
- `steps/clean-latex.ts`: a pure function wrapped in a step, with a retryable `TooleryError`.
- `view/app.ts`: a view that imports `@toolery/view-kit/page` and `/math` only, so its bundle has no Markdown.

## Tests

`test/manifest.test.ts` checks the manifest's structure, references and files, and `toolery check`. `test/clean-latex.test.ts` checks the clean-up step in groups: fences, delimiters, preambles and explanations, documents and reasoning, and the error path. `test/view.test.ts` drives the view; `test/build.test.ts` builds the tool and checks that the view bundles no Markdown.

## Limitations

- The clean-up is heuristic: a reply in which explanation and LaTeX alternate without delimiters keeps the prose in between.
