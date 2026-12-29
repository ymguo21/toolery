# Building a Toolery tool: instructions for coding agents

You are helping someone build a tool for Toolery, a macOS app that runs small AI tools on selected text and screenshots. This file is for coding agents (Codex, Cursor and others read it as it is; Claude Code reads it through `docs/CLAUDE.md`), and people can read it too. Paths are relative to the repository folder.

These instructions are for building a tool in `my-tools/`. They do not apply to work on Toolery itself (`packages/`, `apps/`, `tools/`, `docs/`): for that, follow `CONTRIBUTING.md`.

## What a tool is

A tool is a folder: `tool.json`, prompt files, and, when it needs them, steps of its own (TypeScript or JavaScript) and a view of its own (an HTML page). Toolery's core runs every tool through the same pipeline:

**input** (selected text, typed text or a screenshot) → **steps** (usually one `core/llm` call to the user's AI) → **result** (rendered in a panel by a view) → **follow-up** (questions about the result, and changes to it, sent back to the AI step).

The project maintains the core. People write tools and share them. Everything you do for a tool happens inside its folder.

## Rules

- **Work in the tool's folder only**, `my-tools/<id>/`. Do not change `packages/`, `apps/` or `tools/` to make a tool work: they are the core and the bundled examples. If the tool needs something the core does not offer, stop and say so.
- **Start from the scaffold**: `npm run toolery -- new <id> --dir my-tools`. The id is lower-case letters, digits and `-`, and is not the id of a bundled tool (`explain`, `formula-latex`, `grammar-review`, `table-extract`, `translate`).
- **Follow the format exactly.** The tool format is api version 0; `docs/tool-reference.md` lists every field, and the validator rejects unknown keys.
- **Use the core first**: `core/llm` for AI calls, the other core steps, and the `core/markdown` and `core/diff-review` views. Write a step only for work a prompt cannot do reliably (choosing between prompts, cleaning up an answer, computing a value). Write a view only when neither core view can show the result.
- **No network, no keys.** Steps and views cannot reach the internet, and a tool never sees an API key. The AI is the provider the user chose, reached through `core/llm` or, in a step, `context.host.ai.complete(…)`. `toolery build` fails when a view refers to a network address.
- **Declare only the actions the view uses**: `copy`, `replace-selection`, `insert-after-selection`, `open-url`, `speak`, `close`. The install dialog shows them to the user.
- **Keep follow-up**: the scaffold writes `"followUp": { "step": "answer" }`. Point it at the tool's AI step, and remove it only when the tool must not take follow-ups.
- **Prompts**: `prompts/system.md` says what the AI should do and how to answer; `prompts/user.md` carries the input through `{{name}}` placeholders filled from `vars`. Keep user text in `vars`, never in the template.
- **Names in the user's language**: give `name`, `description` and the follow-up `placeholder` as `{ "en": "…", "zh-Hans": "…" }` when you know more than English is wanted.

## Workflow

1. Once per checkout: `npm install`, then `npm run build:views`.
2. `npm run toolery -- new <id> --dir my-tools`, then edit `tool.json` and the prompts.
3. `npm run toolery -- check my-tools/<id>` until it reports no problems.
4. Try it in the development host: `npm run dev`, open <http://127.0.0.1:5317/>, put text in the box and run the tool. Without a provider key a fake AI answers; the AI requests column shows the prompts as they were filled in. With a key, also try a real answer, a follow-up question and a follow-up change.
5. With TypeScript steps or a view of its own: `npm run toolery -- build my-tools/<id>`, and tests with `npx vitest run --root my-tools/<id>`.
6. Write the tool's `README.md`: what it does, the input it takes, the actions it asks for and why.

The tool is done when `check` reports no problems, `build` succeeds where one is needed, the development host shows the expected result for a typical input, follow-up works, and the README is written.

## Where to look

- `docs/creating-tools.md`: the walk-through, from a tool made of a prompt to steps, events and views.
- `docs/tool-reference.md`: every manifest field, `$` references, the core steps and views, the step API, errors and the validator's limits.
- `docs/views.md`: writing a view of its own, only when a core view will not do.
- `tools/translate/`, `tools/grammar-review/`, `tools/formula-latex/`, `tools/explain/`, `tools/table-extract/`: complete tools to copy patterns from.
- `docs/community-tools.md`: sharing a finished tool.
