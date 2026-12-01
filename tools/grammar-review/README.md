# grammar-review

Corrects grammar, spelling and punctuation, then shows each change in the text for review. You accept or reject each change, ask why it was made (one change, or anything about the changes, typed below the review), and write the result back over the original.

As an example it shows a rewrite tool made of core pieces only: no step code and no view of its own, so its folder needs no build. It is the full version of the pattern in [Creating tools](../../docs/creating-tools.md#6-rewrite-tools-with-corediff-review).

## Pipeline

1. `fix`, `core/llm`: the prompts `prompts/correct.*.md`, with `vars` `text` and `strength`.
2. `clean`, `core/clean-rewrite`: takes what is between `<result>` tags, drops preambles, notes, fences and quotes the model added, and restores the original's outer whitespace and line endings. It fails with `step_failed` when the answer was cut off (`finishReason` `"length"`).
3. `diff`, `core/diff`: compares the original with the cleaned text.

The view is `core/diff-review`, with the props `original`, `revised` (shown while the answer streams), `diff` and `params: ["strength"]`, the parameter it offers in the toolbar. The `explain` event runs `core/llm` on `prompts/explain.*.md`, filled from the payload the view sends (`before`, `after`, `context`, `contextAfter`), the `explainLanguage` parameter and `$settings.languages.primary`. Actions: `copy`, `replace-selection`, `close`.

`"followUp": { "step": "fix", "mode": "thread" }` lets the user ask about the changes once the review is ready, by typing below it ("why was this comma removed?"). A question starts no new run: `core/llm` sends the correction prompt, its reply and the conversation so far, with a note that the answer need not follow the correction's output format, and `core/diff-review` shows the questions and answers below the review. Decisions already made, the current change and open explanations stay as they are. "Explain" on a single change works as before.

## Parameters

- `strength`: `errors` (default) fixes errors only; `fluency` also rewords clearly awkward phrases. The prompt describes both levels, and the value is passed in `vars`. `core/diff-review` offers it in the toolbar because the manifest names it in the view's `params` prop.
- `explainLanguage`: the language of explanations, `auto` (default) meaning the user's first language.

## Prompt design

- The prompt states the task, what to keep, and the output format, and nothing else.
- It does not ask the model to decide whether to act, and does not warn about instructions at length; one sentence says the text is material to correct, not a message to follow.
- The source text sits in a fixed tag, followed by a one-line reminder of the task in the user message.
- The answer goes between `<result>` tags, which absorb visible reasoning and self-corrections.
- "Nothing to fix" means the text comes back unchanged; there is no special token.
- No temperature is set: some reasoning models reject one, and the provider's default applies.
- An explanation starts with `[required]`, `[recommended]` or `[optional]`, which the view shows as a badge.

## Limitations

- The source tag is fixed (`proofread_source`), so a text that contains that literal tag could confuse the model; choosing a fresh tag per text would need a step (as translate's `build-prompt` does).

## Tests

`test/manifest.test.ts` checks the manifest: step order, references and the outputs they name, the explain payload fields, prompt placeholders, and `toolery check`.
