<div align="center">

<img src="apps/macos/Assets/AppIcon.svg" width="112" alt="Toolery icon">

# Toolery

**Build your own AI tools for the Mac. Share them with everyone.**

Toolery is an open platform for small AI tools on macOS.<br>
Every tool runs one pipeline, **input → AI → result → follow-up**, and is a folder that anyone can write, install and share.

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%2026%2B-lightgrey.svg)](#download)
[![Release](https://img.shields.io/github/v/release/ymguo21/toolery?include_prereleases)](https://github.com/ymguo21/toolery/releases)

[简体中文](README.zh-CN.md) · [Build a tool](#build-a-tool-in-five-minutes) · [Share it](#share-it) · [Community tools](docs/community-tools.md) · [Download](#download) · [Docs](#documentation)

</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-dark.webp">
    <img src="docs/images/how-it-works-light.webp" width="100%" alt="The Toolery core drawn as a small console. Its screen shows the pipeline every tool runs through: input (text or a screenshot), AI (your own provider), result (rendered in a panel) and follow-up (ask, revise, undo), which goes back to the result. Below the screen is a key for each tool: the five built-in ones (Translate, English grammar, Formula → LaTeX, Explain and Extract table) and a blue one for your own.">
  </picture>
</p>

Everyone has small jobs they keep pasting into a chatbot: summarize this, polish that, explain this error, turn this table into Markdown, this citation into BibTeX. Each of them deserves to be a tool, one hotkey away, in every app on your Mac.

Toolery doesn't try to guess which tools you need. It gives you the machinery to build exactly the ones you want, and a place to share them so others don't have to build them again.

## Every tool is a pipeline

| Input | AI | Result | Follow-up |
|---|---|---|---|
| Text you select in any app, text you type, or a region you screenshot | Your own provider, chosen per tool | Rendered in a panel next to the pointer | Questions about the result, and changes to it |

- **Input.** Text you select in any app, text typed into the panel, or a region you screenshot. A text tool gets screenshots for free: Toolery runs OCR first and can pass the image along too.
- **AI.** Any OpenAI-compatible API, Anthropic or Gemini, including local models through Ollama. The user picks the provider and model for each tool. A tool never sees an API key.
- **Result.** Streamed into a panel that opens next to the pointer: Markdown with math and code, a tracked-changes review, or an HTML view of your own. One click copies it or writes it back over the selection.
- **Follow-up.** Below the result, ask about it ("why this word?") or ask for a change ("more casual"). A change gives a new version of the result, marked where it differs, and can be undone.

Toolery takes care of the rest of the pipeline: hotkeys, reading the selection, screenshots, the panel, streaming, the follow-up conversation, provider adapters and sandboxing. All you bring is the idea.

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshots/en/list-dark.webp">
        <img src="docs/images/screenshots/en/list-light.webp" width="100%" alt="The Toolery panel for selected text, listing Explain, Formula to LaTeX, English grammar, Extract table, Translate and Summarize, each with its shortcut">
      </picture>
      <br><sub>One hotkey opens your tools next to the pointer.</sub>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshots/en/translate-dark.webp">
        <img src="docs/images/screenshots/en/translate-light.webp" width="100%" alt="Translate: a Chinese sentence translated into English, revised after the follow-up “More casual”, with the changed words marked">
      </picture>
      <br><sub>Translate, then ask for “more casual”: the changed words are marked, and undo is one click.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshots/en/grammar-dark.webp">
        <img src="docs/images/screenshots/en/grammar-light.webp" width="100%" alt="English grammar: four numbered changes in the text and a list to accept, reject or explain each one">
      </picture>
      <br><sub>English grammar: accept or reject each change, like tracked changes.</sub>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshots/en/formula-dark.webp">
        <img src="docs/images/screenshots/en/formula-light.webp" width="100%" alt="Formula to LaTeX: a rendered integral above its editable LaTeX source, revised after “Make the upper limit b”">
      </picture>
      <br><sub>Formula → LaTeX: LaTeX with a live preview, revised by a follow-up.</sub>
    </td>
  </tr>
</table>

## A tool is a folder

The smallest tool contains no code at all, only a manifest and two prompts:

```
summarize/
├── tool.json        what the tool takes, the steps it runs, how it shows the result
└── prompts/
    ├── system.md    what the AI should do
    └── user.md      where the user's text goes
```

```json
{
  "api": 0,
  "id": "summarize",
  "name": "Summarize",
  "version": "0.1.0",
  "input": ["text"],
  "steps": [
    {
      "id": "answer",
      "use": "core/llm",
      "with": {
        "systemFile": "prompts/system.md",
        "promptFile": "prompts/user.md",
        "vars": { "text": "$input.text" }
      }
    }
  ],
  "view": { "use": "core/markdown", "with": { "text": "$steps.answer.text" } },
  "actions": ["copy", "close"],
  "followUp": { "step": "answer" }
}
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshots/en/markdown-dark.webp">
  <img align="right" width="380" src="docs/images/screenshots/en/markdown-light.webp" alt="A tool made of two prompts: a Markdown answer with a list, a code block and a formula, and a follow-up question with its answer below">
</picture>

That is a whole tool. It gets the panel on the right: the answer rendered as Markdown with code and math, and the follow-up conversation below it, because `followUp` sends whatever the user types there back to the `answer` step.

When you need more, the same folder grows with you:

| Add | What you get | See it in |
|---|---|---|
| **Parameters** | Options users set in Settings or right in the panel's toolbar | Translate's target language |
| **Images** | Screenshots sent straight to a vision model | Formula → LaTeX |
| **Steps of your own** | TypeScript or JavaScript between, before or after AI calls | Translate's prompt picker |
| **Events** | AI calls the view starts, such as an explanation on request | English grammar's "Explain" |
| **A view of your own** | Any HTML page, rendered in the panel | Translate, Formula → LaTeX |

<br clear="right">

## Build a tool in five minutes

You don't need a Mac or an API key to start.

```sh
git clone https://github.com/ymguo21/toolery.git && cd toolery
npm install && npm run build:views
npm run toolery -- new summarize --dir my-tools
npm run dev
```

Open <http://127.0.0.1:5317/>, select some text on the page and press **Summarize**. The development host runs the same core the app does and shows every pipeline step, every AI request and a log. Until you add a key, a fake AI answers, so you can work on the tool right away.

When the tool is ready, open Toolery's main window, click **+** in its toolbar (**Install Tool…**) and choose the folder. It now has a hotkey and works in every app.

→ [Creating tools](docs/creating-tools.md) walks through every level, from a prompt to a custom view.

### With a coding agent

The repository tells coding agents how to build a tool correctly: the rules (stay in the tool's folder, use the core's steps and views, no network), the workflow, and where each detail is documented. Copy the guide for your agent into `my-tools/`, where Git ignores it, and start the agent there:

```sh
mkdir -p my-tools
cp docs/AGENTS.md my-tools/    # Codex, Cursor and other agents
cp docs/CLAUDE.md my-tools/    # Claude Code
```

Then describe the tool you want, for example "a tool that turns a citation into BibTeX".

## Share it

A tool is just a folder, so sharing it is easy:

1. Put the folder in its own repository. Run `toolery check` and, if it has TypeScript, `toolery build`.
2. Others download it and choose **Install Tool…** in Toolery.
3. Open a pull request that adds one line to **[Community tools](docs/community-tools.md)** so people can find it.

The community list is empty for now, so your tool could be the first one on it. A few ideas waiting for an author: proofread Chinese, check a shell command before you paste it into Terminal, rewrite an email in a different tone, hide personal details before you share a text, draft a reply to the selected message.

### Safe to install

Other people's tools run with narrow, enforced limits ([full model](SECURITY.md)):

- **No network.** Steps and views can't reach the internet. A tool's only way out is the AI provider *you* chose for it.
- **No keys.** API keys never enter JavaScript. The app attaches a key only after the request has left JavaScript, and only for the provider's own address.
- **No files** outside the tool's own folder.
- **No surprises.** A tool can perform only the actions its manifest declares, and the install dialog lists them.

## The bundled tools are examples

Toolery ships with five tools. They have no special privileges: they load exactly the way your tools do, with the same limits, and each one shows a different way to build a tool.

| Tool | What it does | What it shows you |
|---|---|---|
| 🌐 **Translate** | Translates text or a screenshot; a single word gets one translation you can write back | Chaining core steps, a TypeScript step, a custom view with a toolbar parameter |
| ✅ **English grammar** | Fixes English grammar, and turns anything in another language into English, then lets you accept or reject each change, like tracked changes | The `core/diff-review` view, events for "Explain" calls, and follow-ups that keep your decisions, all without code |
| ∑ **Formula → LaTeX** | Turns a formula screenshot into LaTeX with a live preview | Image input, vision models, a custom view with KaTeX, a step of its own that takes follow-ups |
| 💡 **Explain** | Explains what selected text or a screenshot means (a term, a word in another language as a dictionary entry, a sentence in another language, code, an error, a command, a chart) in your language, at a plain or an expert level | A step that writes the prompt from where the text came from, `core/markdown` with a toolbar parameter, a screenshot's image sent along with its text |
| ▦ **Extract table** | Turns a screenshot of a table, or text copied from one, into a clean table to paste into Numbers or Excel, or to copy as Markdown, CSV or LaTeX | Image and text input, a step that parses the model's Markdown with code the view shares, a view that fills in the table as the answer streams, revision marks on table cells |

You can copy any of them, give the copy a new `id`, and change it however you like.

## Made for the Mac

- **A native menu-bar app** written in Swift, for macOS 26 and later on Apple silicon, with three palettes in light and dark.
- **Works in every app** where you can select text, from Safari, Mail and Notes to Preview and your editor. Screenshots cover everything else, with on-device OCR.
- **A panel next to your pointer** with a native toolbar. Press Esc to close it.
- **Your AI, your bill, your data.** No account, no subscription, no Toolery server in between. Requests go straight from your Mac to your provider.

## Download

Prebuilt builds are on [GitHub Releases](https://github.com/ymguo21/toolery/releases). Every push to `main` also uploads a build to [GitHub Actions](https://github.com/ymguo21/toolery/actions).

Open the disk image (`Toolery-<version>.dmg`) and drag **Toolery** into **Applications**.

The prebuilt app is **ad-hoc signed**, not notarized, so macOS blocks it the first time you open it. Open **System Settings → Privacy & Security**, find the note that Toolery was blocked and click **Open Anyway**. (Or, in Terminal, once: `xattr -cr /Applications/Toolery.app`.)

On first launch a setup guide walks you through the rest: moving the app to Applications if it is not there yet, the **Accessibility** permission (required: it reads the selection and writes results back), the **Screen Recording** permission (optional: for screenshots), connecting an AI provider and picking the panel's hotkey. You can open the guide again from Settings → General, and grant the permissions later under Settings → Permissions.

[Keyboard shortcuts](docs/shortcuts.md) lists every key.

## Build from source

You need macOS 26+ on Apple silicon, Xcode 26+ and Node.js 22.18+.

```sh
git clone https://github.com/ymguo21/toolery.git
cd toolery
npm install
cd apps/macos
./scripts/bundle-resources.sh
./scripts/build-app.sh
open build/Toolery.app
```

`build-app.sh` signs the app ad hoc, so macOS asks for the permissions again after every rebuild. To keep them, sign with an identity from your keychain: `TOOLERY_CODESIGN_IDENTITY="<identity name>" ./scripts/build-app.sh`. [apps/macos/README.md](apps/macos/README.md) covers the app's internals, its tests and the `toolery-run` command line tool.

## How it's built

The project maintains the core and the app; everyone writes and shares tools. The core is modular, and tools reach it only through the tool format and the view libraries, so building a tool never means changing the core.

| Path | Contents |
|---|---|
| `packages/` | The core: contracts (`protocol`), pipeline runtime (`runtime`), AI provider adapters (`gateway`), core steps (`steps-text`, `steps-diff`), view libraries and core views (`view-bridge`, `view-kit`), the script the app runs (`core`) and the `toolery` command (`cli`). |
| `tools/` | The bundled tools, which double as examples. |
| `apps/macos/` | The macOS app, in Swift. |
| `apps/dev-host/` | The development host: the same core in Node, with a browser page standing in for the app. |
| `docs/` | Documentation, and the guide for coding agents. |

[Architecture](docs/architecture.md) follows a run from the hotkey to the rendered result and the follow-up.

## Status

Toolery is young, and that's a good time to shape it. The tool format is at API version 0 and may change in incompatible ways before 1.0. Tools will need updating when it does. The app runs on macOS 26 and later, on Apple silicon. [Changes](CHANGELOG.md) lists what each release brought.

New tools, feedback, bug reports and pull requests are all welcome. See [Contributing](CONTRIBUTING.md).

## Documentation

- [Creating tools](docs/creating-tools.md): the guide for tool authors
- [Tool reference](docs/tool-reference.md): the manifest, references, core steps and views, the step API
- [Views](docs/views.md): writing a tool's own view
- [Guide for coding agents](docs/AGENTS.md) ([for Claude Code](docs/CLAUDE.md)): how an agent builds a tool correctly
- [Community tools](docs/community-tools.md): tools by other authors, and how to list yours
- [Architecture](docs/architecture.md): how the core and the app fit together
- [Keyboard shortcuts](docs/shortcuts.md): every key in the app
- [Contributing](CONTRIBUTING.md), [Security](SECURITY.md), [Code of conduct](CODE_OF_CONDUCT.md)

## License

Toolery is licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) for the third-party software it includes.
