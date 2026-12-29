# @toolery/dev-host

Runs the portable core in Node, with a browser page standing in for the macOS app: a text box plays the app you select text in, an image drop zone plays the screenshot, and an iframe plays the panel. It is the place to develop and try tools without the app, and its `HostBridge` (`src/host.ts`) is the reference implementation of the host side of the core.

[Creating tools](../../docs/creating-tools.md) walks through using it to write a tool.

## Start

```sh
npm run build:views          # once, and after changing a core view (packages/view-kit)
npm run dev                  # http://127.0.0.1:5317/
```

Options after `--`: `--port <n>` (0 picks a free port), `--tools-dir <path>` and `--data-dir <path>`. The environment variables `TOOLERY_PORT`, `TOOLERY_TOOLS_DIR` and `TOOLERY_DATA_DIR` do the same; relative paths are relative to the repository.

Your own tools live in `<repo>/my-tools/`, one folder each. Local data lives in `<repo>/.local/`: `settings.json`, `credentials.json` and `build/` (every tool as built for loading). Git ignores both folders.

## AI providers and keys

Open **Settings** and enter the AI providers as JSON (`{ id, name?, kind, baseUrl, model, headers?, temperature?, maxTokens? }`; **Insert an example configuration** fills in a template), optionally a provider per tool (a tool not listed uses the first provider), then type each key next to its provider id under **Credentials**. Keys go to the Node process only: they are stored in `.local/credentials.json` (mode 0600), never returned by any endpoint, and redacted from every log entry and error message. Alternatively set `TOOLERY_KEY_<PROVIDER_ID>`, e.g. `TOOLERY_KEY_OPENAI=…` (upper case, other characters become `_`).

Until some provider has a key, the page uses the **fake AI**, which gives fixed answers and streams them (`src/fake-ai.ts`); the **Fake AI** switch in the header also turns it on. A local server that needs no key still needs a placeholder key, or the fake AI stays on.

## Tools

The host loads tools the way the app does: it builds `<repo>/tools/*` (the bundled tools, taken first) and `my-tools/*` with `buildTool` from `@toolery/cli` into `.local/build/<bundled|user>/<dir>/<id>/`, and loads, runs and serves those built folders. A folder is built again when one of its files changed, checked when the tool list is reloaded and before every run. A manifest that is invalid or a tool that does not build, for example because a file the manifest names is missing, is shown on the page and skipped.

`npm run toolery -- new my-tool --dir my-tools` starts a tool that needs no build. A tool with a TypeScript step, `my-tools/shout/tool.json`:

```json
{ "api": 0, "id": "shout", "name": "Shout", "version": "0.1.0", "input": ["text"],
  "steps": [{ "id": "upper", "use": "./steps/upper.js", "with": { "text": "$input.text" } }],
  "view": { "use": "core/markdown", "with": { "text": "$steps.upper.text" } },
  "actions": ["copy", "close"] }
```

and `my-tools/shout/steps/upper.ts`:

```ts
import { defineStep } from "@toolery/protocol";
export default defineStep({ name: "shout/upper", run: (input: { text?: unknown }) => ({ text: String(input.text).toUpperCase() }) });
```

Press **Reload tools**. The manifest names `./steps/upper.js`, the file the build makes from `upper.ts`. A tool's own view (`"use": "./view/index.html"`) is served from its built folder.

## How it fits together

- `DevHost` (`host.ts`): settings, credentials, `MemoryImageStore`, `ToolLoader` (`discovery.ts`: build and load), `FolderRegistry` (reads confined to a built folder, symbolic links resolved), the core's `StepLoader`, the Node transport under the real gateway, and the fake AI.
- `DevServer` (`server.ts`, `node:http` only): page ⇄ Node by POST plus server-sent events, view ⇄ page by `postMessage` in the view-bridge format. It listens on 127.0.0.1 and refuses foreign `Host` headers and cross-origin writes.
- Transport (`transport.ts`): the request's origin must equal the provider's base URL origin, else `permission_denied`; only then is the credential header for the provider kind added. Credential headers coming from the gateway are dropped. It decodes UTF-8 in streaming mode, applies the response-head and idle timeouts, supports cancelling, and does not follow redirects.
- Steps: the step scripts of the built folder are read and evaluated by `StepLoader` from `@toolery/core`, the loader the app's core uses; `require("@toolery/protocol")` gives the host's own protocol package.
- Commands: by default a panel reports `nativeToolbar: false` and the view draws its own toolbar. The header switch **Simulate native toolbar** makes every panel report `true` and draws a toolbar above the iframe from what the view declared: buttons with label, a text stand-in for the icon, the primary command in the accent colour, disabled commands greyed out, groups, shortcuts, and a control for each parameter in `params`. A click calls `run.command(id)`; changing a control calls `run.rerun({ params })`. Flipping the switch with a panel open re-sends the last snapshot. The log shows each declared toolbar, each command sent, and commands the runtime ignored.
- Follow-up: for a tool with `followUp`, an input field below the iframe stands in for the app's, with the tool's placeholder. It is enabled once the panel has a run that ended `done` (from `followUpChanged`, which the host also logs, and from snapshots); Enter sends `run.followUp(instruction)`, **Stop** cancels the message while one is running, and **Undo** (`run.undoFollowUp()`, `POST /api/panels/<id>/undo`) goes back one version while `undoable` is above 0 and nothing runs; the line under the field shows the number of messages and of undoable revisions. The fake AI takes a message that ends with `?` or `？`, or starts with a question word in English or Chinese, for a question and gives a fixed answer that repeats it; anything else gets a tagged revision (the current result with the request noted where the tool shows it: inside `<result>` tags for grammar review, as `\text{…}` after the formula for formula-latex) and a short note.
- Reading aloud: the `speak` action uses the browser's `speechSynthesis` (`src/page/speech.ts`) with whatever voices the browser has, and does nothing in a browser without it. Closing the panel or running a tool again stops it.
- Debug column: the pipeline state per step and the follow-up state (mode, availability, turns, the pending one), every AI request (system prompt, messages, parameters, result, the HTTP request without credentials), and the log.
- Library: `src/index.ts` exports the host for tests: `DevHost`, `RecordingChannel` and `RecordingPage` (`src/testing.ts`, a view channel and a page that record what they get), the fake AI and the stores.
- Tests (`test/`): the bundled tools with the fake AI and a recording view channel, building and loading tools (including one made with `toolery new`), the gateway end to end with a replaying transport, the transport, the server, the command protocol with a fake view, and the simulated toolbar.

## Limitations

- Images are not resized or re-encoded: `ImageDataOptions` is ignored and the uploaded bytes go to the provider as they are. Images are kept in memory only.
- There is no OCR. For text-only tools, paste an `OcrResult` JSON on the page.
- Steps run in a Node `vm` context, which is not a sandbox. Platform globals (`fetch`, `setTimeout`, `process`, `console`, …) are hidden so that mistakes fail as they would in JavaScriptCore, but a step can still reach Node through `globalThis`. Run only tools you trust here.
- Views run in `<iframe sandbox="allow-scripts">`, so each view page has an opaque origin of its own; view files are therefore served with `Access-Control-Allow-Origin: *`. View pages get the app's Content-Security-Policy header (`VIEW_CSP` in `src/server.ts`, the same directives as `ViewFiles.contentSecurityPolicy` in the macOS app; a test keeps the two equal). There is no network block beyond that policy: the app's WebKit content rule list that blocks every http(s), ws(s) and ftp load has no counterpart in a browser. Clipboard writes are best effort; the page also shows a simulated clipboard.
- Theme and language switches re-send the last snapshot with the new values; props that reference `$settings` update on the next run.
- The simulated toolbar has no overflow menu, and catches shortcuts only while the focus is in it (key presses inside the iframe go to the view, which handles its own shortcuts).
