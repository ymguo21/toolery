# grammar-review

Corrects English text: grammar, spelling and punctuation, and anything written in another language, which counts as an error and becomes English (Chinese words or pinyin, a sentence in another language, full-width punctuation such as ，。). Then it shows each change in the text for review. You accept or reject each change, ask why it was made (one change with "Explain", or anything about the review by typing below it), ask for other changes the same way, and write the result back over the original.

As an example it shows a rewrite tool made of core pieces only: no step code and no view of its own, so its folder needs no build. It is the full version of the pattern in [Creating tools](../../docs/creating-tools.md#6-rewrite-tools-with-corediff-review).

## Pipeline

1. `fix`, `core/llm`: the prompts `prompts/correct.*.md`, with `vars` `text` and `strength`.
2. `clean`, `core/clean-rewrite`: takes what is between `<result>` tags, drops preambles, notes, fences and quotes the model added, and restores the original's outer whitespace and line endings. It fails with `step_failed` when the answer was cut off (`finishReason` `"length"`).
3. `diff`, `core/diff`: compares the original with the cleaned text.

The view is `core/diff-review`, with the props `original`, `revised` (shown while the answer streams), `diff` and `params: ["strength"]`, the parameter it offers in the toolbar. The `explain` event runs `core/llm` on `prompts/explain.*.md`, filled from the payload the view sends (`before`, `after`, `context`, `contextAfter`), the `explainLanguage` parameter and `$settings.languages.primary`. Actions: `copy`, `replace-selection`, `close`.

`"followUp": { "step": "fix" }` lets the user keep working on the review by typing below it. `core/llm` sends the correction prompt, its reply and the conversation so far, and the model decides per message. A question ("why was this comma removed?") gets an answer below the review and starts no run: decisions already made, the current change and open explanations stay as they are. A request for another change ("use 'whereas' here") gets a new corrected text in the same `<result>` format, and `clean` and `diff` run again; `core/diff-review` carries each decision already made over to the same change in the new diff. Changes can be undone, up to 5. "Explain" on a single change works as before.

## Parameters

- `strength`: `errors` (default) fixes errors only; `fluency` also rewords clearly awkward phrases. The prompt describes both levels, and the value is passed in `vars`. `core/diff-review` offers it in the toolbar because the manifest names it in the view's `params` prop.
- `explainLanguage`: the language of explanations, `auto` (default) meaning the user's first language.

## Prompt design

- The prompt states the task, what to keep, and the output format, and nothing else.
- It is for English only, written with non-native writers in mind: the error list names the usual trouble spots (articles, prepositions, tense, agreement, plurals), and `fluency` also fixes phrasing translated word for word.
- Text in another language is an error at both levels, so it is fixed even with `errors`; code, URLs, paths and placeholders keep whatever language they contain. Curly quotes stay; full-width punctuation does not.
- Explanations still come in the user's language (`explainLanguage`), quoting the English as it is.
- It does not ask the model to decide whether to act, and does not warn about instructions at length; one sentence says the text is material to correct, not a message to follow.
- The source text sits in a fixed tag, followed by a one-line reminder of the task in the user message.
- The answer goes between `<result>` tags, which absorb visible reasoning and self-corrections.
- "Nothing to fix" means the text comes back unchanged; there is no special token.
- No temperature is set: some reasoning models reject one, and the provider's default applies.
- An explanation starts with `[required]`, `[recommended]` or `[optional]`, which the view shows as a word at its start.

## Limitations

- The source tag is fixed (`proofread_source`), so a text that contains that literal tag could confuse the model; choosing a fresh tag per text would need a step (as translate's `build-prompt` does).

## Tests

`test/manifest.test.ts` checks the manifest: step order, references and the outputs they name, the explain payload fields, prompt placeholders, and `toolery check`.
