# Architecture

For contributors to the core and the app. Tool authors need [Creating tools](creating-tools.md) and the [tool reference](tool-reference.md) instead.

- [The parts](#the-parts)
- [What runs where](#what-runs-where)
- [The life of a run](#the-life-of-a-run)
- [The host boundary](#the-host-boundary)
- [The AI gateway](#the-ai-gateway)
- [Bundled tools have no privileges](#bundled-tools-have-no-privileges)
- [Builds](#builds)

## The parts

```
packages/       the core
  protocol/     @toolery/protocol     contracts: manifest, step API, view messages, host bridge, AI types
  runtime/      @toolery/runtime      validates manifests, runs pipelines, answers views; core/llm
  gateway/      @toolery/gateway      AI provider adapters over the host's transport
  steps-text/   @toolery/steps-text   core text steps
  steps-diff/   @toolery/steps-diff   core diff steps, also used by the diff-review view
  view-bridge/  @toolery/view-bridge  what a view page talks to
  view-kit/     @toolery/view-kit     UI library for views, and the core views
  core/         @toolery/core         the above as core.js for JavaScriptCore; the native boundary
  cli/          @toolery/cli          toolery new | check | build; the build functions
tools/          the bundled tools: translate, grammar-review, formula-latex, explain, table-extract
apps/
  macos/        the app (Swift)
  dev-host/     Node and browser host for developing tools and the core without the app
```

Dependencies between the workspaces:

```
protocol ◀── runtime, gateway, steps-text, steps-diff, view-bridge, cli, core, view-kit, dev-host, tools/*
runtime ◀── cli, core, dev-host
gateway, steps-text ◀── core, dev-host
steps-diff ◀── core, view-kit, dev-host, tools/grammar-review
view-bridge ◀── view-kit, dev-host, tools/translate, tools/formula-latex, tools/table-extract
view-kit ◀── tools/translate, tools/formula-latex, tools/table-extract
cli ◀── dev-host; and, for builds and tests, core, view-kit and the tools
```

`protocol`, `runtime`, `gateway`, `steps-text` and `steps-diff` run in JavaScriptCore without a DOM or any platform API: ECMAScript 2022 plus what the host hands over (`HostBridge`). There is no `fetch`, `setTimeout`, `TextDecoder` or `URL` in that code. `view-bridge` and `view-kit` run in a browser engine. `cli` and `dev-host` run in Node.

The only third-party runtime libraries are in view-kit: markdown-it, KaTeX, highlight.js and remend. The development tools are TypeScript (type checking only), esbuild (every build), vitest and happy-dom (tests).

## What runs where

**The macOS app** (`apps/macos`, see its [README](../apps/macos/README.md)):

- `core.js` runs in one JavaScriptCore context, on one serial queue. It holds the runtime, the gateway, the core steps, and the step scripts of every loaded tool.
- Swift implements the native side of the boundary: the HTTP transport (URLSession, with the credentials, which never enter JavaScript), the tool folders and safe file reads, images (resizing and encoding), timers, actions (clipboard, writing back into other apps, opening links, reading aloud), and everything around a run: hotkeys, reading the selection, region screenshots and OCR, the panel, the native toolbar, settings.
- Each view runs in a WKWebView, served from the app's resources (core views) or the tool's folder (a tool's own view), under an origin of its own, with a Content-Security-Policy and a content rule list that blocks network requests.

**The development host** (`apps/dev-host`, see its [README](../apps/dev-host/README.md)):

- Node runs the same runtime, gateway and core steps, with a `HostBridge` written in TypeScript (`src/host.ts`) that is also the reference implementation of the host side. Step scripts are evaluated by the core's own `StepLoader` in a `vm` context.
- A browser page stands in for the app: a text box for the selection, an image drop zone for screenshots, an iframe for the panel, and columns with the pipeline state, the AI requests and the log. A fake AI answers when no provider has a key.
- It builds `tools/*` and the author's tools in `my-tools/*` with `buildTool` and loads the built folders, as the app does. View pages get the app's Content-Security-Policy header; there is no network block beyond it.

## The life of a run

From a hotkey to a rendered result in the app:

1. The user presses a tool's hotkey (or picks the tool in the panel). The app reads the selected text, or takes a region screenshot. For a tool that accepts only text, it runs OCR on the screenshot and builds a `TextInput` carrying the recognised text, the OCR lines and the image.
2. The app calls `loadTools` with the manifests of the bundled tools, then the user's tools (cheap enough to do before every run, so edits apply at once), and `start` with a session id (the panel's id), the tool id, the input, and `view: { nativeToolbar: true }`.
3. The runtime reads the settings once for the run: parameter values (manifest default, then the user's settings, then rerun overrides) and the provider for this tool (`toolProviders[toolId]`, else the first provider; none fails AI calls with `not_configured`).
4. Steps run in order. A `core/…` step is looked up in the core's table. A `./steps/x.js` step is read through `readText` from the tool's folder, evaluated as a step script and cached until its text changes. Each step's `with` is resolved against the pipeline state just before it runs.
5. `core/llm` reads its prompt files, fills the placeholders and calls `context.host.ai.complete`. The gateway turns the request into the provider's HTTP request and calls `httpSend`. Swift looks up the provider in its own settings, checks that the URL has the provider's origin (in a separate JavaScript context that has loaded only `core.js`), attaches the key, and streams the decoded body back with `httpHead`, `httpText` and `httpEnd`. The gateway parses the stream and reports text and reasoning deltas; `core/llm` publishes them with `progress`.
6. Meanwhile the web view loaded the view page, which sent `ready` (and its commands). The runtime sends a snapshot (resolved props, pipeline state, tool info, theme, locale) at once for step starts, ends and errors, and throttled to one every 40 ms for streamed progress. `postToView` delivers each to the page; view-bridge hands it to the view, which renders it.
7. The view declares its commands; the runtime cleans the list and passes it to `viewCommandsChanged`, and Swift draws the native toolbar. A click comes back as `command(session, id)` and goes to the view, which carries it out.
8. The user acts: the view sends `action` (`copy`, `replace-selection`, …). The runtime checks the manifest's `actions` and calls `performAction`; Swift does it and answers. An `emit` runs an `on` handler with `$event`; a `rerun` cancels the run and starts a new one on the same panel.
9. The run ends `done`, `error` or `cancelled`; `runEnded` reports the final state.
10. For a tool with `followUp`, the runtime reports through `followUpChanged` (and in every snapshot's `followUp`) when a follow-up becomes possible: once a run of the panel has ended `done`. The app's input field below the page sends what the user types as `followUp(session, instruction)`. The follow-up step runs once more on the version shown, with `context.followUp` (the message, its current and first output, the conversation so far); `core/llm` and a tool's own AI step hand it to `answerFollowUp` in `@toolery/protocol`, which asks the model to answer or to reply with a revised result in `<revised_result>` tags, and says which as the reply streams. An answer starts no run: it streams into the snapshot's `followUp.pending` and then joins `followUp.turns`. A revision opens a new run on the panel at its first partial, with the steps before the follow-up step already `done` with their earlier outputs and the follow-up step's output coming from the follow-up; the later steps run when it is complete, the run ends as in step 9, and it becomes the current version. The session keeps the current version and up to 5 earlier ones (runs that ended `done`, not cancelled when replaced), and `followUpUndo(session)` makes the previous one the panel's run again. The conversation is held in the session, in memory; `cancel` stops a message in flight, and a rerun that starts over clears the conversation and the versions.
11. When the panel closes, the app calls `close(session)`, which also drops the conversation.

## The host boundary

`packages/core` defines how a native host drives the core, and [its README](../packages/core/README.md) is the full contract: every member, the threading rules, start-up, the transport, and who is responsible for what. In summary:

- Only strings, numbers and booleans cross the boundary. Structured values are JSON text. No function is passed in either direction, so Swift holds no JavaScript callbacks.
- Asynchronous work is named by an id the core chooses (`httpSend("h3", …)`, `readText("c7", …)`, `startTimer("t2", …)`); the host answers later by calling a `CoreApi` method with that id. Answers for unknown, finished or cancelled ids are ignored.
- Sessions are named by the host: one panel is one session.
- Every call into JavaScript happens on one serial queue, and a native function never calls back into the core before it returns.

The same contract in TypeScript shapes is `HostBridge` in [`packages/protocol/src/host.ts`](../packages/protocol/src/host.ts), which `core` adapts to the flat interface and the development host implements directly.

## The AI gateway

`packages/gateway` turns an `AiRequest` into a streaming HTTP request, sends it through the host's transport and turns the response into stream events and an `AiResult`. It never sees a key.

The user sets up providers (`ProviderConfig`: `id`, `name`, `kind`, `baseUrl`, `model`, optional `headers`, `temperature`, `maxTokens`) and picks one per tool. There are three kinds:

| Kind | Endpoint | Credential header (added by the host) |
|---|---|---|
| `openai-compatible` | `…/chat/completions` | `Authorization: Bearer …` |
| `anthropic` | `…/v1/messages` | `x-api-key` |
| `gemini` | `…/models/<model>:streamGenerateContent?alt=sse` | `x-goog-api-key` |

What the gateway normalises:

- **Base URLs** as people paste them: missing scheme (`https://`, or `http://` for local hosts such as `localhost:11434`), stray spaces, trailing slashes, with or without a version segment, a full endpoint, or the `models` / `responses` URL of the same API. A base URL ending in `#` is used exactly as typed. `providerOrigin()` derives the origin hosts compare request URLs with, by the same rules. The cases are tabled in `packages/gateway/test/url.test.ts`.
- **Parameters**: a request's `temperature` and `maxTokens`, else the provider's defaults, else nothing. Models known to reject `temperature` (OpenAI's reasoning models; recent Claude models) are not sent one; OpenAI reasoning models get `max_completion_tokens`; Anthropic's required `max_tokens` defaults to 8192 and its temperature is clamped to 0..1. `responseFormat: "json"` uses the provider's JSON mode where there is one and adds a sentence asking for JSON if the prompt does not mention it.
- **Images** in each provider's format, fetched from the host's image store at most 1568 px on the long edge.
- **Reasoning** from `reasoning_content`, `reasoning`, `reasoning_details`, Anthropic thinking blocks and Gemini thought parts, and from a `<think>`, `<thinking>`, `<reasoning>` or `<thought>` block that opens an OpenAI-compatible reply, goes to `reasoning`; `text` is the answer without it.
- **Streams**: server-sent events, or a single JSON body from a server that ignored `stream: true`. A stream that ends without the provider's end signal fails with `network`.
- **Finish reasons** mapped to `stop`, `length`, `content_filter`, `other`.
- **Errors**: HTTP status, error body and mid-stream error events classified into the error codes, with `retryable` set; messages are redacted and never contain request headers.
- **Timeouts**: 60 s until the response head, 90 s between chunks, enforced by the gateway and passed to the host.

Not handled:

- Azure OpenAI: there is no kind for its deployment URLs and `api-key` header.
- Ollama's native API (`/api/chat`). Its OpenAI-compatible endpoint works with the `openai-compatible` kind (`localhost:11434` becomes `http://localhost:11434/v1/chat/completions`). A local server without authentication still needs some key entered, because the host refuses to send a request for a provider without one.
- A `gemini` provider given Gemini's OpenAI-compatible URL (`…/v1beta/openai`): the native path is appended to it. Use the `openai-compatible` kind for that URL.
- Reasoning controls: nothing asks a model to think or sets an effort level (no `reasoning_effort`, Anthropic `thinking` or Gemini thinking configuration).
- Retries: none. A model that rejects `temperature` and is not on the known lists fails with `bad_request`, and the request is not repeated without it.

## Bundled tools have no privileges

The tools in `tools/` are ordinary tools that ship inside the app. They are loaded through exactly the path a user's tool takes: built with `toolery build` into `Resources/Tools/<id>/`, passed to `loadTools` before the user's tools, their steps read and evaluated from their folder, their views served from their folder. Nothing in `packages/` refers to a bundled tool by id, and `core.js` contains no tool code. Steps that only one tool uses but that are general text utilities (`core/detect-language`, `core/pick-target-language`) are core steps any tool can use.

The only thing being bundled gives a tool is its id: bundled tools are loaded first, so a user's tool cannot take over one of their ids. Their symbols in the app come from the `icon` in their manifests, like any tool's.

## Builds

| Command | Output | Implementation |
|---|---|---|
| `npm run build --workspace @toolery/core` | `packages/core/dist/core.js` and `core.json` | `packages/core/scripts/build.ts`: one classic script (IIFE) for JavaScriptCore, ES2022, not minified, so stack traces in the host's log are readable |
| `npm run build:views` | `packages/view-kit/dist/views/<name>/` | `packages/view-kit/scripts/build.ts` with `buildView` |
| `npm run build:tools` | `dist/tools/<id>/` | `toolery build tools/*/` |
| `apps/macos/scripts/bundle-resources.sh` | the app's resources: `core.js`, the core views and the built bundled tools | the three above |

`buildStep`, `buildView`, `buildTool` and `checkNoNetwork` in `@toolery/cli` are the only implementation of the tool format's build; view-kit, the development host, the core's JavaScriptCore check and the app's resource script all call them. `npm run verify:jsc --workspace @toolery/core` runs end-to-end scenarios against the built `core.js` in every JavaScriptCore shell it finds (`$JSC`, `/usr/bin/jsc` from WebKitGTK on Linux, the one inside macOS's JavaScriptCore framework).
