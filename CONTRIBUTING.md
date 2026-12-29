# Contributing to Toolery

Thank you for helping. Toolery works on one principle: the project maintains the core, and everyone writes and shares tools. The core stays modular, and tools reach it only through the tool format and the view libraries, so a new tool never needs a change to the core. That gives two kinds of contribution, and they go to different places.

- **Changes to the core or the app** (`packages/`, `apps/`, `docs/`, the bundled tools) are pull requests to this repository. This document is about them. A change here keeps the parts separate: see [Architecture](docs/architecture.md) for what depends on what.
- **Tools** live in their authors' own repositories. To make yours easy to find, add it to the [community tools list](docs/community-tools.md) with a pull request that adds one row. `tools/` holds only the bundled tools, which also serve as the examples; adding a tool there is a project decision, so open an issue first. [Creating tools](docs/creating-tools.md) explains how to write one, and [the guide for coding agents](docs/AGENTS.md) gives an agent the rules and the workflow for it.

`docs/AGENTS.md` and `docs/CLAUDE.md` are for building tools. If a coding agent helps you with the core or the app, they do not apply; this document does.

Bugs and feature requests go to the [issue tracker](https://github.com/ymguo21/toolery/issues) of this repository, using its templates. Security problems go to the contact in [SECURITY.md](SECURITY.md), not to an issue.

Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Development setup

You need:

- Node.js 22.18 or later. The scripts run TypeScript files directly with Node's type stripping.
- For the app: macOS 26 or later on Apple silicon to run it, and Xcode 26 or later (Swift 6.2 tools) to build it.

```sh
git clone https://github.com/ymguo21/toolery.git
cd toolery
npm install
```

Everything except the app builds, runs and is tested on Linux too.

## Commands

Run them in the repository folder.

| Command | What it does |
|---|---|
| `npm run typecheck` | Type-checks every workspace. |
| `npm test` | Runs every workspace's tests (vitest). |
| `npm run build:views` | Builds the core views into `packages/view-kit/dist/views/`. The development host needs them. |
| `npm run build:tools` | Builds the bundled tools into `dist/tools/`. |
| `npm run dev` | Starts the development host at <http://127.0.0.1:5317/> (`-- --port <n>`, `-- --tools-dir <path>`, `-- --data-dir <path>`). It loads your tools from `my-tools/`. |
| `npm run toolery -- new <id> [--dir <parent>]` | Makes a new tool. |
| `npm run toolery -- check <tool-dir>` | Validates a tool folder. |
| `npm run toolery -- build <tool-dir>... [--out <dir>]` | Builds installable tool folders. |
| `npm run verify:jsc --workspace @toolery/core` | Builds `core.js` and runs its end-to-end scenarios in every JavaScriptCore shell it finds. |

For the app, in `apps/macos` (macOS only; see [its README](apps/macos/README.md)):

```sh
./scripts/bundle-resources.sh      # core.js, the core views and the bundled tools into the app's resources
swift build
swift test
./scripts/build-app.sh             # build/Toolery.app
```

Run `bundle-resources.sh` again after changing anything under `packages/` or `tools/`.

[Architecture](docs/architecture.md) explains how the parts fit together; each package's README describes its API. [DESIGN.md](DESIGN.md) is the design system: read it before you change how something looks.

## What we expect from a change

- **Tests.** A change in behaviour comes with tests that show it. Do not weaken or delete a test to make a change pass; if the behaviour it tests is meant to go, say so in the pull request.
- **Clean checks.** `npm run typecheck` and `npm test` pass. For app changes, `swift build` and `swift test` pass too.
- **Comments in English** that describe what the code does now. No commented-out code, no notes about how it used to work.
- **Simple designs.** Prefer one proven approach that covers the common case well over machinery for rare cases: no fallback chains, feature flags or options nobody uses yet, and no contract fields that are declared but not implemented.
- **No tool-specific code in the core.** The bundled tools have no privileges; anything a tool needs from the core must be available to every tool.
- **No new dependencies** without discussing them in an issue first. The runtime code that runs in JavaScriptCore has none.
- **Documentation** that stays true: update the docs and READMEs a change affects in the same pull request.

## Commits and pull requests

- Keep a pull request to one topic. Split unrelated changes.
- Write commit messages with a short subject line in the imperative ("Keep line breaks in OCR text"), and a body that says why when it is not obvious.
- Describe in the pull request what changed, why, and how you tested it; the template lists what to include. Link the issue it addresses.
- CI must pass. A maintainer reviews every pull request; expect questions and requests for changes.

## License of contributions

Toolery is licensed under the [Apache License, Version 2.0](LICENSE). By section 5 of that license, any contribution you intentionally submit for inclusion is licensed under the same terms, without any additional terms or conditions. Do not submit code you do not have the right to license this way.
