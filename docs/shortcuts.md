# Keyboard shortcuts

Toolery keeps its keys few, and a key does the same thing in every tool. Anything without a key here is one click away.

## Global hotkeys

You record these in the main window; none is set until you do. The setup guide asks for the first one.

| Hotkey | What it does | Where to set it |
|---|---|---|
| Panel hotkey | Opens the panel with all enabled tools, on the selected text | Settings → Shortcuts |
| A tool's hotkey | Runs that tool on the selected text | Tools → the tool |
| A tool's screenshot hotkey | Takes a region screenshot and gives its text to the tool (text tools only) | Tools → the tool |

## The tool list

| Key | What it does |
|---|---|
| ↑ ↓ | Choose a tool |
| ↩ | Run the chosen tool |
| ⌘1 … ⌘9 | Run the first nine tools directly, also while typing |
| Esc | Close the panel |

## Every result panel

| Key | What it does |
|---|---|
| ⌘C | Copy the result. With text selected in the panel, copy that text, as usual |
| ⌘↩ | Replace the original selection with the result (tools that can write back, when the text came from a selection) |
| ⌘R | Make the result again (Retry after an error) |
| ⌥⌘S | Read aloud, and again to stop (Explain, Translate and other tools that can read aloud): the text selected in the panel, else the word looked up or the translation |
| ⌥⌘Z | Undo the last change a follow-up made to the result. Change it in Settings → Shortcuts |
| Tab | Go to the follow-up field |
| Esc | Close the panel; a run still going stops |

There is no key to stop a run: closing the panel stops it, and the follow-up field has a stop button.

In a text field (the follow-up field, translate's source, formula's LaTeX), ⌘Z, ⇧⌘Z, ⌘X, ⌘C, ⌘V and ⌘A are the field's own editing keys, as in any Mac app. ⌘Z never takes back a follow-up that was sent; that is what ⌥⌘Z is for.

**In the follow-up field:** ↩ sends; ⇧↩ or ⌥↩ starts a new line. The field grows up to five lines, then scrolls.

## English grammar

On top of the keys above:

| Key | What it does |
|---|---|
| ↑ ↓ | Previous or next change |
| ↩ | Accept the change, then open the next undecided one |
| ⌫ | Reject the change, then open the next undecided one |
| E | Explain the change |
| ⌘Z | Undo the last decision |

Accept all and Explain all are buttons.

## Formula

⌘C copies in the form chosen in the tool's settings (Tools → Formula to LaTeX → Copy as): plain LaTeX, `$…$` or `$$…$$`. The menu beside the Copy button copies any of the three.

## Extract table

⌘C copies every table in the form chosen in the tool's settings (Tools → Extract table → Copy as): tab-separated values, which paste into separate cells in Numbers, Excel and Google Sheets, or Markdown, CSV or LaTeX. **Copy as** above the table copies in any of the four.

## Menus

The menu bar (shown while the main window is open) has what every Mac app has: ⌘, Settings, ⌘Q Quit, ⌘W close the window, and the Edit menu. ⌘Q does nothing while the panel has the keyboard: the panel sits over another app, and quitting Toolery there would be a surprise.

## For tool authors

Views get these keys from `SHORTCUTS`, `retryCommand`, `replaceCommand`, `speakCommand` and `closeCommand` in `@toolery/view-kit/page`; see [Views](views.md#commands-and-the-toolbar). Use them rather than keys of your own.
