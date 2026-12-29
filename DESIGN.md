# Toolery's interface design

A panel over someone else's window has one job: show a result that can be read at a glance, then get out of the way. The design is a restrained native macOS look with four zones and one of three palettes. This page has the rules and the reasons. The exact values are in the code:

- [`apps/macos/Sources/AppContracts/Zones.swift`](apps/macos/Sources/AppContracts/Zones.swift) for what the app draws;
- [`packages/view-kit/styles/tokens.css`](packages/view-kit/styles/tokens.css) and [`base.css`](packages/view-kit/styles/base.css) for what the views draw.

A test (`packages/view-kit/test/node/palettes.test.ts`) keeps the two palettes the same. [Views](docs/views.md#look-and-layout) explains how to use the system in a tool's own view.

## The four zones

> The window's material shows only in the frame. What you read lies on an opaque page.

| Zone | What it holds | Surface | Edge |
|---|---|---|---|
| **1 Frame** | A panel's toolbar and command bar, the tool list's header and footer, the main window's title bar and sidebar, the setup guide's title bar and footer | The window's one translucent material, under the palette's tint | 1 px line towards the page |
| **2 Canvas** | The result: headword and senses, translation, reviewed text, formula, table; the rows of the tool list; a page's title and description | Opaque, the lightest surface | None: space and type do the work |
| **3 Well** | What supports the result: the source, examples, the list of changes, LaTeX, copy formats; a group of settings | Opaque, recessed | Radius 8, 0.5 px line |
| **4 Log** | Follow-up questions, their answers, finished revisions | Opaque strip, the full width of the panel | 1 px line above |

- **The canvas is the lightest surface, in light and in dark.** The lightest surface is where the eye goes first. The current row of the change list is painted in the canvas colour inside its well for the same reason.
- **One canvas, one well, one log.** Every result panel has the same skeleton. A second well appears only while the user looks at the source image.
- **Only the frame is translucent.** Text on the canvas, in a well or in the log never depends on the wallpaper. With Reduce Transparency the frame is a solid colour too.
- **The log sits directly above the command bar**, next to the field its lines were typed in. With a short result the free space goes to the canvas; with a long one the log follows it and the page scrolls. It is left out while it is empty.

| Screen | Canvas | Well | Log |
|---|---|---|---|
| Explain, a dictionary entry | Headword, pronunciation, read aloud, senses | Examples | Questions, answers, revisions |
| Explain, anything else | The answer | | Questions, answers, revisions |
| Translate | The translation | The source, editable | The same |
| Grammar | The text with its numbered changes | The list of changes | The same |
| Formula | The rendered formula | LaTeX, copy formats | The same |
| Table | The table | Copy formats | The same |
| Main window | Name, description, what the tool takes | Groups of settings | |
| Setup guide | Symbol, title, text | The form of the step | |

## Palettes

Settings → Display → Palette offers three. A palette changes colours and nothing else: every size, position and rule on this page is the same in all of them.

| Palette | Name in the app | Character | Accent |
|---|---|---|---|
| `neutral` (default) | Native, 原生中性 | Pure greys | The accent chosen in System Settings |
| `paper` | Paper, 暖纸 | An ivory page in a stone frame | Clay |
| `slate` | Slate, 石板 | Cool blue-greys | Blue, with a green primary button |

| Surface | `neutral` light / dark | `paper` light / dark | `slate` light / dark |
|---|---|---|---|
| 1 Frame, when solid | `#ececec` / `#181818` | `#e6e5e0` / `#141413` | `#e6eaef` / `#0d1117` |
| 2 Canvas | `#ffffff` / `#323232` | `#faf9f5` / `#30302e` | `#ffffff` / `#262c36` |
| 3 Well | `#f2f2f2` / `#1e1e1e` | `#f0eee6` / `#1f1e1d` | `#eff2f5` / `#151b23` |
| 4 Log | `#f7f7f7` / `#282828` | `#f5f4ed` / `#262624` | `#f6f8fa` / `#212830` |
| Text | black 88% / white 92% | `#141413` / `#faf9f5` | `#1f2328` / `#f0f6fc` |
| Secondary text | black 61% / white 64% | `#595854` / `#b0aea5` | `#4d5762` / `#949ba4` |
| Accent | system accent | `#c6613f` / `#d97757` | `#0969da` / `#4493f8` |
| Primary button | system accent | `#bd5937` | `#1f883d` / `#238636` |

- **Only `neutral` follows the system accent.** The other two bring their own accent, primary button, switches, focus ring and revision highlight; a system accent of any colour would clash with them.
- **The choice applies at once** to an open panel, the main window and the setup guide.
- **Contrast.** Text has at least 10 : 1 on every surface and secondary text at least 4.5 : 1. Two things are lower on purpose: white on the default system blue (4.0 in light, 3.6 in dark) is the system's own default button, and the faint text colour is only for disabled controls and decoration. With Increase Contrast, secondary text becomes the text colour and lines get darker.
- **Colour is never the only sign.** Deletions are struck through, a decided change has a tick or a cross, and the speaker changes its symbol as well as its colour.

Origins: `neutral` is built on macOS system colours, `paper` on the published colours of Claude, `slate` on GitHub's Primer (MIT). A few text and button colours were darkened or lightened just enough to be readable here. The app's own interface names none of these products.

A new colour goes into all three palettes, in both files, in light and in dark. A fourth palette needs a reason someone would pick it over these three.

## Type

The system font; Chinese falls to PingFang SC. The part of speech in a dictionary entry is the one serif. Counts and table numbers use tabular figures.

| Use | Size | Weight | Follows Result text size |
|---|---|---|---|
| Headword | 27 | Semibold | Yes |
| Rendered formula | 28 | | Yes |
| Translation | 18 | Regular | Yes |
| Text under review | 15.5 | Regular | Yes |
| Senses | 14.5 | Regular | Yes |
| Other answers | 14 | Regular | Yes |
| Examples, answers in the log | 13.5 | Regular | Yes |
| Source, explanations | 13 | Regular | Yes |
| LaTeX | 12.5 mono | Regular | Yes |
| Rows of the tool list | 13.5 | Regular, semibold when selected | No |
| Toolbar title, buttons | 13, 12.5 | Semibold, medium | No |
| Labels, counts, hints | 12 | Regular, names semibold | No |

The main text of the canvas is larger than anything in the well, so size and surface point the same way.

## Shape and spacing

| Radius | Used for |
|---|---|
| 12 | The panel |
| 8 | Wells and groups of settings |
| 6 | Buttons, pop-ups, segmented controls, fields, list rows |
| 4 | Keycaps, tags |

Corners are continuous. Switches keep the system's shape and are the only control with round ends.

| Part | Height |
|---|---|
| Toolbar | 44 |
| Command bar with one line of text | 44 |
| Tool list: header, row, footer | 44, 36, 48 |

The text of the canvas and the log starts 20 pt from the edge of the panel. A well is inset by 10 and has 10 inside, so its text starts there too.

## Controls and icons

- **One filled button in a panel**: the primary command, Replace or Copy. It is the last thing in the toolbar and keeps its place when the panel is narrow; other commands move into `…` before it does. Its shortcut has a modifier (⌘↩, ⌘C). Plain Return never triggers it, because Return belongs to the field or the change under review.
- **Everything else is quiet.** An icon button has no plate until the pointer is on it. A push button has a grey fill and no border.
- **A segmented control raises the chosen segment in a neutral colour**, not in the accent, so it never looks like a second primary button. A choice of two short words in the toolbar is one; a longer choice is a pop-up.
- **The accent marks a place, a change or a state**: the focused field, words a revision changed, something being read aloud. In the sidebar, switches that are on are grey, because a column of coloured switches would outrank the page beside it.
- **Icons are monochrome SF Symbols** in the secondary text colour, without tiles behind them. A tool's `icon.color` stays part of the tool format, but this interface does not draw it. AI providers are `cpu`; a tool without an icon is `wrench.and.screwdriver`.
- **Say it once.** One undo control, one line for each finished revision, no tag for the ordinary case (a change of wording has none; punctuation, case and spacing do).
- **All formats are visible.** Where a result can be copied in several forms, the well ends with a row of small buttons, one for each. The one ⌘C copies carries the keycap.
- **Forms use the system's controls** in rows of a well: the label and its hint at the left, the control at the right.

## The log

```
› Make it sound more natural                    ✓ Result updated
› How is this different from "transient"?
  "Ephemeral" stresses that it cannot last; …
```

Everything is left-aligned. The same `›` marks a line in the log and the field where the next one is typed. A revision is one line, because its result is on the canvas. An undone request is struck through. Undo is one button in the command bar, hidden while there is nothing to undo.

## Reading aloud

- The button beside a headword has a label: `speaker.wave.2` with Read aloud, `speaker.slash` with Stop. Both states take the same space, so nothing moves when it is pressed. Its accessible name says the same in full.
- In Translate the source and the translation each have an icon button, tinted and crossed out while reading.
- The toolbar shows the speaker command only when no button on the page shows the state: in Explain, when there is no headword or something else is being read; in Translate, while selected text is read. ⌥⌘S works everywhere.

## Avoid

- Glass, translucency or a gradient anywhere but the frame. The small helper that is dragged into System Settings floats alone and keeps the system's glass.
- Capsules around text, buttons with fully round ends, coloured tiles behind icons.
- `sparkles`, magic wands, purple gradients, glows and other signs for "AI".
- A second filled button in a panel.
- Cards inside cards, a border around the result, a shadow inside the panel.
- Chat bubbles, right-aligned messages, dividers with words in them.
- Text in the faint colour that someone has to read.
- Colours written into a view or a Swift file instead of a token.
- Names of other companies' products as names for palettes.
