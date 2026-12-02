<div align="center">

<img src="apps/macos/Assets/AppIcon.svg" width="112" alt="Toolery icon">

# Toolery

**Build your own AI tools for the Mac. Share them with everyone.**

Toolery is an open platform for small AI tools on macOS.<br>
Every tool is one pipeline, **input → AI → rendered result**, packed into a folder that anyone can write, install and share.

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-macOS%2013%2B-lightgrey.svg)](#download)
[![Release](https://img.shields.io/github/v/release/ymguo21/toolery?include_prereleases)](https://github.com/ymguo21/toolery/releases)

[简体中文](README.zh-CN.md) · [Build a tool](#build-a-tool-in-five-minutes) · [Share it](#share-it) · [Community tools](docs/community-tools.md) · [Download](#download) · [Docs](#documentation)

</div>

<p align="center"><img src="docs/images/how-it-works.jpg" width="860" alt="Every Toolery tool is a pipeline: input from your Mac, your own AI, and a rendered result next to the pointer. Tools are folders that people write and share."></p>

Everyone has small jobs they keep pasting into a chatbot: summarize this, polish that, explain this error, turn this table into Markdown, this citation into BibTeX. Each of them deserves to be a tool, one hotkey away, in every app on your Mac.

Toolery doesn't try to guess which tools you need. It gives you the machinery to build exactly the ones you want, and a place to share them so others don't have to build them again.

## Every tool is a pipeline

```
   input            →            AI            →          rendered result
selected text,           your own provider,            Markdown, math, code,
a screenshot,            chosen per tool               tracked changes, or a
or typed text            by the user                   view you design
```

- **Input.** Text you select in any app, text typed into the panel, or a region you screenshot. A text tool gets screenshots for free: Toolery runs OCR first and can pass the image along too.
- **AI.** Any OpenAI-compatible API, Anthropic or Gemini, including local models through Ollama. The user picks the provider and model for each tool. A tool never sees an API key.
- **Rendered result.** Streamed into a panel that opens next to the pointer. The result can be Markdown with math and code, a tracked-changes review, or an HTML view of your own. One click copies it or writes it back over the selection.

Toolery takes care of the rest of the pipeline: hotkeys, reading the selection, screenshots, the panel, streaming, provider adapters and sandboxing. All you bring is the idea.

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
  "actions": ["copy", "close"]
}
```

When you need more, the same folder grows with you:

| Add | What you get | See it in |
|---|---|---|
| **Parameters** | Options users set in Settings or right in the panel's toolbar | Translate's target language |
| **Images** | Screenshots sent straight to a vision model | Formula → LaTeX |
| **Follow-up** | Questions and changes typed below the result, without leaving the panel; changes can be undone | All three: ask Translate what a term means or say "more natural"; ask English grammar why a word changed or say "use 'whereas' there"; ask Formula → LaTeX about a symbol or say "align at the equals signs" |
| **Steps of your own** | TypeScript or JavaScript between, before or after AI calls | Translate's prompt picker |
| **Events** | Follow-up AI calls triggered from the view | English grammar's "Explain" |
| **A view of your own** | Any HTML page, rendered in the panel | Translate, Formula → LaTeX |

## Build a tool in five minutes

You don't need a Mac or an API key to start.

```sh
git clone https://github.com/ymguo21/toolery.git && cd toolery
npm install && npm run build:views
npm run toolery -- new summarize --dir my-tools
npm run dev
```

Open <http://127.0.0.1:5317/>, select some text on the page and press **Summarize**. The development host runs the same core the app does and shows every pipeline step, every AI request and a log. Until you add a key, a fake AI answers, so you can work on the tool right away.

When the tool is ready, open Toolery's main window, click **+** under the tool list and choose the folder. It now has a hotkey and works in every app.

→ [Creating tools](docs/creating-tools.md) walks through every level, from a prompt to a custom view.

## Share it

A tool is just a folder, so sharing it is easy:

1. Put the folder in its own repository. Run `toolery check` and, if it has TypeScript, `toolery build`.
2. Others download it and choose **Install Tool…** in Toolery.
3. Open a pull request that adds one line to **[Community tools](docs/community-tools.md)** so people can find it.

The community list is empty for now, so your tool could be the first one on it. A few ideas waiting for an author: explain a code snippet, turn a table screenshot into Markdown, reformat a citation as BibTeX, rewrite an email in a different tone, define a term the way a textbook would.

### Safe to install

Other people's tools run with narrow, enforced limits ([full model](SECURITY.md)):

- **No network.** Steps and views can't reach the internet. A tool's only way out is the AI provider *you* chose for it.
- **No keys.** API keys never enter JavaScript. The app attaches a key only after the request has left JavaScript, and only for the provider's own address.
- **No files** outside the tool's own folder.
- **No surprises.** A tool can perform only the actions its manifest declares, and the install dialog lists them.

## The bundled tools are examples

Toolery ships with three tools. They have no special privileges: they load exactly the way your tools do, with the same limits, and each one shows a different way to build a tool.

| Tool | What it does | What it shows you |
|---|---|---|
| 🌐 **Translate** | Translates text or a screenshot, with dictionary entries for single words | Chaining core steps, a TypeScript step, a custom view with a toolbar parameter |
| ✅ **English grammar** | Fixes English grammar, and turns anything in another language into English, then lets you accept or reject each change, like tracked changes | The `core/diff-review` view, events for "Explain" calls, and follow-ups that keep your decisions, all without code |
| ∑ **Formula → LaTeX** | Turns a formula screenshot into LaTeX with a live preview | Image input, vision models, a custom view with KaTeX, a step of its own that takes follow-ups |

You can copy any of them, give the copy a new `id`, and change it however you like.

## Made for the Mac

- **A native menu-bar app** written in Swift. Universal build for Apple Silicon and Intel, macOS 13 and later.
- **Works in every app** where you can select text, from Safari, Mail and Notes to Preview and your editor. Screenshots cover everything else, with on-device OCR.
- **A panel next to your pointer** with a native toolbar. Press Esc to close it.
- **Your AI, your bill, your data.** No account, no subscription, no Toolery server in between. Requests go straight from your Mac to your provider.

## Download

Prebuilt universal builds are on [GitHub Releases](https://github.com/ymguo21/toolery/releases). Every push to `main` also uploads a build to [GitHub Actions](https://github.com/ymguo21/toolery/actions).

Open the disk image (`Toolery-<version>.dmg`) and drag **Toolery** into **Applications**.

The prebuilt app is **ad-hoc signed**, not notarized, so macOS blocks it the first time you open it. Open **System Settings → Privacy & Security**, find the note that Toolery was blocked and click **Open Anyway**. (Or, in Terminal, once: `xattr -cr /Applications/Toolery.app`.)

On first launch a setup guide walks you through the rest: moving the app to Applications if it is not there yet, the **Accessibility** permission (required: it reads the selection and writes results back), the **Screen Recording** permission (optional: for screenshots), connecting an AI provider and picking the panel's hotkey. You can open the guide again from Settings → General.

[Keyboard shortcuts](docs/shortcuts.md) lists every key.

## Build from source

You need macOS 13+, Xcode 16+ and Node.js 22.18+.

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

| Path | Contents |
|---|---|
| `packages/` | The core: contracts (`protocol`), pipeline runtime (`runtime`), AI provider adapters (`gateway`), core steps (`steps-text`, `steps-diff`), view libraries and core views (`view-bridge`, `view-kit`), the script the app runs (`core`) and the `toolery` command (`cli`). |
| `tools/` | The three bundled example tools. |
| `apps/macos/` | The macOS app, in Swift. |
| `apps/dev-host/` | The development host: the same core in Node, with a browser page standing in for the app. |
| `docs/` | Documentation. |

[Architecture](docs/architecture.md) follows a run from the hotkey to the rendered result.

## Status

Toolery is young, and that's a good time to shape it. The tool format is at API version 0 and may change in incompatible ways before 1.0. Tools will need updating when it does. The app runs on macOS only.

New tools, feedback, bug reports and pull requests are all welcome. See [Contributing](CONTRIBUTING.md).

## Documentation

- [Creating tools](docs/creating-tools.md): the guide for tool authors
- [Tool reference](docs/tool-reference.md): the manifest, references, core steps and views, the step API
- [Views](docs/views.md): writing a tool's own view
- [Community tools](docs/community-tools.md): tools by other authors, and how to list yours
- [Architecture](docs/architecture.md): how the core and the app fit together
- [Keyboard shortcuts](docs/shortcuts.md): every key in the app
- [Contributing](CONTRIBUTING.md), [Security](SECURITY.md), [Code of conduct](CODE_OF_CONDUCT.md)

## License

Toolery is licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) for the third-party software it includes.
