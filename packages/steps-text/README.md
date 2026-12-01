# @toolery/steps-text

Core text steps. Pure ECMAScript 2022, no platform APIs, no dependencies besides `@toolery/protocol`.

## Steps (`steps` table)

| Step | Input | Output |
|---|---|---|
| `core/normalize-text` | `text`, `ocr?` (OcrResult or null), `removeLineBreaks` (true), `stripCommentMarkers` (true); extensions `splitIdentifiers` (false), `fixOcrPunctuation` (false) | `{ text, paragraphs, changed }` |
| `core/detect-language` | `text` | `{ language, confidence, kind, script }` |
| `core/pick-target-language` | `source`, `target` ("auto" or a tag) | `{ target, reason }` |

`core/normalize-text` uses the OCR lines of the pipeline input when `ocr` is absent and `text` equals the input text, so a manifest need not reference `$input.ocr` (missing for selected text). Pass `ocr: null` to force the plain-text rules.

Every rule is also exported as a function (`decideBreak`, `joinLines`, `decideRow`, `isOcrVerse`, `latinLanguage`, `pickTargetLanguage`, …). All thresholds live in `src/constants.ts` (exported as `thresholds`), where they can be tuned in one place.

## Selected text (`src/selection.ts`)

Line endings and invisible characters are cleaned; code is left alone; comment, quote and line-number prefixes are stripped only when every line carries them; blank lines always separate paragraphs. Inside a paragraph a break is kept before list items and table rows, and joined after a word hyphen or before a lower-case continuation. A line shorter than 75 % of the paragraph's longest line keeps its break. Short verse, closings and parallel CJK lines keep all breaks. Joining: no space between CJK characters, a space for Latin and Hangul, and at a Han/Latin boundary whatever the paragraph already does.

Hyphenation: with no dictionary, a fragment from a short list of compound first words (`well-`, `self-`, `non-` …) keeps its hyphen; anything else is treated as a typesetter split. `WordLookup` is the hook for a real spell checker.

## OCR lines (`src/ocr.ts`)

Boxes are normalised, origin top left. Bands (gap > 1.45 line heights) → columns (no line crosses x = 0.5) → visual rows → one decision per row pair: hyphen, height change, letter layout, big gap, verse, list, first-line indent, long row, short row. `mergeSection` also returns the rule behind each decision for debugging.

## Language detection (`src/detect.ts`)

Counts characters by script. Reliable: Chinese (simplified vs traditional by a table of ~500 common traditional-only characters), Japanese (any kana; a few Japanese-only kanji without kana), Korean, English, and Chinese–English mixes (CJK characters vs Latin words, the majority wins). Best effort: French, German, Spanish, Italian, Portuguese, Dutch, Polish, Turkish, Vietnamese (marker letters plus frequent words; English is the default when clues are weak), and Russian, Arabic, Greek, Hebrew, Thai, Hindi by script only (Ukrainian reads as Russian, Persian as Arabic). Text without letters is `und`. `confidence` is a rough indication, not a probability.

`kind`: `word` (one Latin word, up to 4 CJK characters), `phrase` (up to 3 words or 8 CJK characters), otherwise `sentence`; sentence punctuation or a Japanese particle after a kanji forces `sentence`.

## Target language (`src/target.ts`)

Explicit target wins. Otherwise a source in the primary language goes to the secondary one, anything else (including `und`) to the primary one. Only the primary subtag is compared (`zh-Hans` = `zh-Hant`, `en` = `en-US`); targets are canonicalised (`zh_TW` → `zh-Hant`).

## Known limitations

- Two OCR rows where the first is the widest are always joined; there is no absolute scale to tell a short address from a wrapped sentence.
- Narrow Latin columns (≤ 40 characters, three or more lines) are read as verse and keep their breaks.
- No spell checker: `well-known` vs `wellknown` relies on the built-in word list.
- Single short Latin words default to English; a lone German or French word is not recognised.
