# Toolery

[简体中文](README.zh-CN.md)

Toolery is a macOS menu-bar app that runs small AI tools on the text you select or the screenshot you take. Every tool is the same kind of pipeline:

    input (selected text, a screenshot, or typed text)  →  AI  →  rendered result

You press a tool's hotkey, or pick the tool from a panel that opens next to the pointer; the result appears in that panel, where you can copy it or write it back over your selection. The AI is yours: you set up one or more providers (any OpenAI-compatible API, Anthropic or Gemini, with your own key) and choose which one each tool uses. Keys stay in the app; tools never see them.

A tool is a folder. The smallest one is a `tool.json` file and a prompt; larger ones add steps in TypeScript or JavaScript and a view of their own. Anyone can write a tool and share it.

## Bundled tools

- **Translate** (`tools/translate`): translates selected text or a screenshot into your language; a single word or short phrase gets a short dictionary entry. You can edit the source and translate again.
- **Grammar review** (`tools/grammar-review`): corrects grammar, spelling and punctuation, then shows each change inline to accept or reject, with an explanation on request, before writing the result back.
- **Formula to LaTeX** (`tools/formula-latex`): turns a screenshot of a formula into LaTeX source, or renders LaTeX you select or type, with a live preview.

They are ordinary tools, loaded the same way as tools you install, and the larger examples for tool authors.

## Download

Prebuilt universal macOS builds (macOS 13+, Apple Silicon and Intel) are attached to [GitHub Releases](https://github.com/ymguo21/toolery/releases), and every push to `main` also uploads a build artifact in [GitHub Actions](https://github.com/ymguo21/toolery/actions).

Prebuilt apps are **ad-hoc signed** (not notarized). After unzipping and moving `Toolery.app` to `/Applications`, clear the quarantine attribute before opening it the first time:

```sh
xattr -cr /Applications/Toolery.app
```

## Build and run from source

You need macOS 13 or later, Xcode 16 or later, and Node.js 22.18 or later.

```sh
git clone https://github.com/ymguo21/toolery.git
cd toolery
npm install
cd apps/macos
./scripts/bundle-resources.sh
./scripts/build-app.sh
open build/Toolery.app
```

Toolery appears in the menu bar. As long as no AI provider is set up, it opens its main window at start; there you add a provider, enable tools and set their hotkeys. It needs two permissions, granted in System Settings → Privacy & Security: Accessibility, to read the selected text and write results back, and Screen Recording, for screenshots.

`build-app.sh` signs the app ad hoc, so macOS asks for the permissions again after every rebuild. To keep them, sign with an identity from your keychain: `TOOLERY_CODESIGN_IDENTITY="<identity name>" ./scripts/build-app.sh`. [apps/macos/README.md](apps/macos/README.md) covers the app's internals, tests and the `toolery-run` command line tool.

Without a Mac, or while writing a tool, the development host runs the same core in Node with a browser page standing in for the app:

```sh
npm run build:views
npm run dev
```

Then open <http://127.0.0.1:5317/>.

## Make your first tool

```sh
npm run toolery -- new summarize --dir my-tools
```

This creates `my-tools/summarize/` with a `tool.json` that sends the text to the AI and shows the answer as Markdown, and two prompt files to edit. Start the development host (`npm run dev`), select some text on its page and press **Summarize**; without an API key a fake AI answers, so you can try the tool right away. To use it in the app, open the main window (**Settings…** in the menu bar menu), click **+** under the list on the Tools page (**Install Tool…**) and choose the folder.

[Creating tools](docs/creating-tools.md) continues from here: parameters, screenshots, steps of your own, events, review views, building and sharing.

## Repository

| Path | Contents |
|---|---|
| `packages/` | The core: the contracts (`protocol`), the pipeline runtime (`runtime`), the AI provider adapters (`gateway`), the core steps (`steps-text`, `steps-diff`), the view libraries and core views (`view-bridge`, `view-kit`), the script the app runs (`core`) and the `toolery` command (`cli`). |
| `tools/` | The three bundled tools. |
| `apps/macos/` | The macOS app (Swift). |
| `apps/dev-host/` | The development host. |
| `docs/` | Documentation. |

## Status

The tool format is at api version 0: it may change in incompatible ways before 1.0, and tools will need updating when it does. The app runs on macOS only.

## Documentation

- [Creating tools](docs/creating-tools.md): the guide for tool authors
- [Tool reference](docs/tool-reference.md): the manifest, references, core steps and views, the step API
- [Views](docs/views.md): writing a tool's own view
- [Architecture](docs/architecture.md): how the core and the app fit together
- [Community tools](docs/community-tools.md): tools by other authors, and how to list yours
- [Contributing](CONTRIBUTING.md), [Security](SECURITY.md), [Code of conduct](CODE_OF_CONDUCT.md)

## License

Toolery is licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) for the third-party software it includes.
