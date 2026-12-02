# @toolery/core

The portable core (protocol, runtime, gateway and core steps) bundled as one classic script, `dist/core.js`, for JavaScriptCore in the macOS app, and the boundary between that script and the native host. `core.js` contains no tool code: every tool, bundled or installed, is loaded from its own folder.

This document is the contract for whoever implements the native side. The types are in [`src/native.ts`](src/native.ts) and this text follows them member by member; where the two disagree, the code is right and this document needs fixing. `TooleryCore` in [`apps/macos`](../../apps/macos) is the Swift implementation.

## Commands

| Command | What it does |
|---|---|
| `npm run build` | Writes `dist/core.js` and `dist/core.json` (size, sha256, build target). `node scripts/build.ts <dir>` writes to another folder. |
| `npm run verify:jsc` | Builds `core.js` and the repository's tools (with `buildTool` from `@toolery/cli`, into `dist/verify/tools/`), then runs end-to-end scenarios in every real JavaScriptCore shell it finds: `$JSC`, `/usr/bin/jsc` (WebKitGTK on Linux), and `/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc` on macOS. Skips with a note when there is none. `--verbose` prints every check. |
| `npm run typecheck`, `npm test` | Type checking; vitest, including the same scenarios in a Node `vm` context without platform globals, and in a real `jsc` when one is found. |

## The bundle

esbuild with `format: "iife"`, `platform: "neutral"`, `target: ["es2022", "safari16"]` (the same target as step scripts, `STEP_TARGET` in `@toolery/cli`), not minified.

- JavaScriptCore's public API (`JSContext.evaluateScript`) evaluates classic scripts and cannot load ES modules, hence the IIFE. The script leaves one read-only, non-configurable global, `tooleryCore`.
- Safari 16's JavaScriptCore (macOS 13) is the oldest engine supported. esbuild lowers newer syntax for it or fails the build. esbuild does not check the syntax inside regular expressions built from strings (`new RegExp("…")`); lookbehind needs Safari 16.4, and the core uses none.
- Not minified, so that stack traces in the host's log are readable. The script is about 220 KB.

## The boundary

```
            Swift (host)                                         JavaScript (core.js)
 ┌───────────────────────────────┐   createCore(native)     ┌──────────────────────────────┐
 │ NativeHost: a JS object whose │ ───────────────────────▶ │ returns CoreApi              │
 │ members are Swift blocks      │                          │                              │
 │                               │ ◀── native.member(…) ─── │ calls the host when it needs │
 │ answers later, with the id    │ ─── core.method(id, …) ─▶│ finds the waiting party      │
 └───────────────────────────────┘                          └──────────────────────────────┘
```

Three rules:

1. **Only strings, numbers and booleans cross the boundary.** Structured values are JSON text, parsed by the receiver. No function and no object graph crosses in either direction, so the host keeps no `JSValue` pointing at a JavaScript callback: no `JSManagedValue`, no reference cycles through stored callbacks, no callbacks invoked on the wrong thread.
2. **Asynchronous work is identified by an id.** When the core starts something asynchronous (a timer, an HTTP request, a file read, image data, an action), it chooses a string id and passes it to the host; the host answers later by calling the matching `CoreApi` method with that id. The core ignores ids that are unknown, already answered or cancelled, so a late or repeated answer changes nothing.
3. **Sessions are named by the host.** A panel is a session, with an id the host chooses (for example the panel's id); a headless run is a session too. Every callback about views and runs carries the session id, so the host never deals with the runtime's chain of run ids.

## Threads

A JavaScriptCore context is not made for concurrent use:

- **Every call into JavaScript runs on one serial queue**: evaluating `core.js`, `createCore`, and every `CoreApi` method. In Swift, a serial `DispatchQueue` (the core queue).
- `NativeHost` members are called by JavaScript on the core queue, **synchronously**. They must return quickly and must **not call into `CoreApi` before returning**, directly or by `queue.sync` onto the core queue (that deadlocks). Answers always come later: `queue.async { core.resolveText(id, text) }`.
- Coming back from a network callback (URLSession's delegate queue), a timer or the main thread (UI events, WKWebView messages): `async` onto the core queue, check there that the id is still live (not cancelled, not finished), then call `CoreApi`.
- Promise continuations: macOS's JavaScriptCore drains the microtask queue before returning from every call made through the Objective-C API (by the time `JSValue.call` returns, `.then` callbacks have run). The host does not need to, and has no public API to, drive promises.
- `JSContext`, `JSVirtualMachine` and every `JSValue` are used on the core queue only.

## Start-up

1. On the core queue, create a `JSVirtualMachine` and a `JSContext` and set an `exceptionHandler` that logs.
2. `context.evaluateScript(coreJs, withSourceURL: …/core.js)`. Take `tooleryCore` right away, before any tool code runs, and check `tooleryCore.nativeApiVersion == 1` (`NATIVE_API_VERSION`). Refuse to start on any other value.
3. Build the `NativeHost` object (`JSValue(newObjectIn:)` and `setObject(_:forKeyedSubscript:)` with blocks), call `tooleryCore.createCore(native)` and keep the returned `CoreApi`. If a required member is missing it throws a plain `Error` naming the missing members.
4. Read the manifests of the tools and call `loadTools`. It is cheap; calling it again before each run makes edits to tool files apply to the next run.
5. `start` runs a tool.

Blocks must not hold the host strongly (`[weak self]` or `unowned`), or host → JSContext → JavaScript heap → block → host forms a cycle.

## `NativeHost`: implemented by the host, called by JavaScript

`createCore` throws when a required member is missing; optional members (marked `?`) may be left out. A member that throws (in Swift: sets `context.exception`) fails only that one operation: the core logs it and turns it into an error for whoever was waiting. Unless stated otherwise a member returns nothing, and a returned value is ignored. "Answer" means a later `CoreApi` call on the core queue.

| Member | Arguments → result | Contract |
|---|---|---|
| `settings()` | → JSON text | The current `HostSettings` (`packages/protocol/src/host.ts`): `ai.providers`, `languages`, `locale`, `theme`, `toolParams`, `toolProviders`. Read at the start of every run, by `loadTools` (for localized names) and by `checkProvider`, so changes apply from the next one. Every AI call of a run goes to the provider chosen for the tool when the run started (`toolProviders[toolId]`, else the first provider; with none, AI calls fail with `not_configured`). Contains no secrets. Settings of the wrong shape make runs fail with `not_configured`. |
| `now()` | → number | Milliseconds of a monotonic clock, not wall-clock time. Swift: `ProcessInfo.systemUptime * 1000`. |
| `log(level, message, dataJson)` | | `level`: `debug`, `info`, `warn`, `error`. `dataJson` is JSON text, or `""` when there is no data. |
| `startTimer(timerId, delayMs)` | | A one-shot timer. When it falls due, answer `timerFired(timerId)`. `delayMs` may be 0: as soon as possible, but never before this call has returned. |
| `cancelTimer(timerId)` | | Unknown or already fired ids are ignored. |
| `httpSend(requestId, requestJson)` | | One HTTP request to an AI provider; see [The transport](#the-transport). |
| `httpCancel(requestId)` | | After this, send nothing more for that id. Unknown or finished ids are ignored. |
| `readText(callId, folder, path)` | | Reads a UTF-8 file from a tool folder. Answer `resolveText(callId, text)` or `rejectCall(callId, errorJson)`. A path that leaves the folder (absolute, `..`, a symbolic link pointing outside) is refused with `permission_denied`; a missing file is `step_failed`. |
| `imageData(callId, imageJson, optionsJson)` | | `imageJson` is an `ImageRef`, `optionsJson` an `ImageDataOptions` (`maxEdge`, `format`, `quality`; `"{}"` when there are none). Resize and re-encode as asked, then answer `resolveCall(callId, json)` with an `ImageData` (`base64`, `mime`, `width`, `height`, the size after resizing), or `rejectCall`. |
| `performAction(callId, action, payloadJson, contextJson)` | | An action for the view (`copy`, `replace-selection`, `insert-after-selection`, `open-url`, `close`); the core has already checked that the manifest allows it. `contextJson` is an `ActionContext`: `{ sessionId, runId, toolId }`. Answer `resolveCall(callId, json)` (any JSON value, usually `"null"`) or `rejectCall`. For `close` the core has already cancelled the run; the host closes the panel and then calls `close(sessionId)`. |
| `postToView(sessionId, messageJson)` | | A message for the session's view (`RuntimeToViewMessage`). Hand it to the page unchanged: `window.__tooleryReceive(messageJson)`, which `@toolery/view-bridge` defines. |
| `viewResized?(sessionId, height)` | | The view reported its content height in CSS pixels. |
| `viewCommandsChanged?(sessionId, toolbarJson)` | | The view declared or changed its commands and parameter controls. `toolbarJson` is a complete, already checked `ViewToolbar`. A native toolbar redraws from it; a click is `command(sessionId, id)`, a changed parameter control is `rerun(sessionId, {"params":{…}})`. The toolbar belongs to the panel, not to a run. |
| `followUpChanged?(sessionId, followUpJson)` | | Only for tools that declare `followUp`. The session's follow-up state changed in a way the input field and its undo control care about: whether a follow-up is possible now, a message starting, its kind becoming known, its end, the number of undoable revisions, the conversation being cleared. Not called for every streamed part of an answer (those reach the view in snapshots). `followUpJson` is a `FollowUpState`, the `followUp` of snapshots: `{ placeholder: string \| null, available: boolean, turns: ({ kind: "answer", instruction, text } \| { kind: "revision", instruction, note: string \| null, undone?: true })[], pending: { instruction, status: "running" \| "error", kind: "answer" \| "revision" \| null, text?, error? } \| null, undoable: number }`. The first call comes during `start` (`available: false`). The host enables its input field while `available` is true, shows `placeholder`, offers a stop button while `pending.status` is `"running"` (it calls `cancel(sessionId)`), an undo button while `undoable` is above 0 (it calls `followUpUndo(sessionId)`; disabled while a message runs), and sends the text with `followUp(sessionId, instruction)`. |
| `runEnded?(sessionId, stateJson)` | | A run of the session ended (`done`, `error` or `cancelled`); `stateJson` is its final `PipelineState`. A run replaced by a rerun ends as `cancelled`, with a `runId` that differs from the session's current one. Not called after `close`. Headless runs get their result here. |
| `reportError?(sessionId, errorJson)` | | A run without a view ended in an error (`ErrorInfo`), for the host to show, for example as a notification. |
| `providerChecked?(checkId, resultJson)` | | The answer to `checkProvider`: `Result<ProviderCheck>` (`provider`, `model`, `latencyMs`, `text`). Needed only by hosts that call `checkProvider`. |
| `evaluateScript?(source, sourceUrl)` | → value | When present, step scripts are evaluated through it, so that errors they throw carry a file name and line in `stack`. It must evaluate in this same context: `JSContext.current().evaluateScript(source, withSourceURL:)`. Without it the core uses indirect `eval`, whose stack traces have no location (JavaScriptCore ignores `//# sourceURL` in eval code). |

## `CoreApi`: implemented by JavaScript, called by the host

Methods that return text return JSON: either a `Result` (`{"ok":true,…}` or `{"ok":false,"error":ErrorInfo}`) or the shape named below. Methods that return nothing never throw; problems are logged through `log`.

| Method | Arguments → result | Contract |
|---|---|---|
| `nativeApiVersion` | number | `1`. |
| `loadTools(requestJson)` | → `LoadToolsResult` | Request: `{ tools: ManifestSource[] }`, `ManifestSource` = `{ folder, file, text }`. Validates every manifest and keeps the tools for `start`, replacing the previous set. Tools are taken in the order given; a tool whose id an earlier one (valid or not) already has is skipped and listed in `problems`, so a host passes its bundled tools first and a user's tool cannot replace one. A broken manifest skips that tool and is listed in `problems` (`{ file, code: "invalid_manifest", message, toolId? }`). Step files are not read here. Returns `{ tools: ToolSummary[], problems }`; a `ToolSummary` has `id`, `name`, `displayName` (the name in the settings' interface language), `description`, `version`, `folder`, `input`, `panel`, `params`, `paramOrder`, `actions`, `view.use`, `files` (every `./` path the manifest names: the steps in `steps` and `on` and the view page, each once), `icon` (`{ symbol, color? }`) and `followUp` (`{ step, placeholder }` with `placeholder` in the settings' interface language or `null`; `null` for a tool without follow-up). |
| `start(requestJson)` | → `Result<{ runId }>` | Request: `{ sessionId, toolId, input: PipelineInput, params?, view? }`. `view` present (`{}` or `{ "nativeToolbar": true }`) means a panel shows the run; absent or `null` means headless. Fails with `not_configured` for an unknown tool, and with `bad_request` for a malformed request or a session id that is still open. Input problems do not fail here: the run starts and ends with `unsupported_input`, which the view shows. |
| `cancel(sessionId)` | | Stops the session's current run, or the follow-up message in flight. The session stays open. |
| `close(sessionId)` | | Forgets the session: cancels its run, drops messages held for it and its follow-up conversation, ignores anything its view sends afterwards, and sends no `runEnded`. Call it when a panel goes away, and for a headless session once `runEnded` has arrived. |
| `rerun(sessionId, changeJson)` | → `Result<{ runId }>` | Runs the pipeline again exactly as the view's own `rerun` message would: `{ text?, params? }`. Parameters accumulate over reruns. Works on a run that has ended or was cancelled. It clears the follow-up conversation and the versions, except that `{}` while a failed or stopped revision is shown repeats that follow-up message. |
| `command(sessionId, commandId)` | | The user invoked a command of the session's view (native toolbar or a shortcut the host handled). Ids the view did not declare, or declared disabled, are ignored with a warning. |
| `followUp(sessionId, instruction)` | → `Result<{}>` | The user typed a follow-up instruction in the host's input field (see `followUpChanged`). Fails with `bad_request` for an unknown session, a tool without `followUp`, a session without a run that ended `done` since the last rerun, or an instruction that is empty after trimming. The tool decides per message: an answer starts no run and reaches the view in snapshots, its start and end the host through `followUpChanged`; a revision shows as a new run from its first partial on, reported by `runEnded` like a rerun's (the current run id is in `sessionState`). A follow-up while one is running replaces it. |
| `followUpUndo(sessionId)` | → `Result<{}>` | The user pressed the host's undo control: the previous version of the result (a run that ended `done`; up to 5 are kept) becomes the session's run again, with its run id and state, and a snapshot goes out at once; no `runEnded`. While a failed or stopped revision is shown, it goes back to the version that revision started from. Fails with `bad_request` for an unknown session, a tool without `followUp`, a message in flight, or nothing to go back to. |
| `viewMessage(sessionId, messageJson)` | | A message from the session's view (`ViewToRuntimeMessage`), passed on unchanged. **Messages that arrive before `start` are held by the core** and delivered in order when the session starts (at most 256 per session, at most 32 sessions that have not started). The host does not buffer. |
| `setNativeToolbar(sessionId, enabled)` | | Whether the session's panel draws the toolbar natively. When the value changes, the last snapshot is sent again with it. |
| `setAppearance(appearanceJson)` | | `{ theme?: "light" \| "dark", locale?: string, textSize?: "small" \| "default" \| "large" \| "larger", markRevisions?: boolean }`: the user changed the theme, the interface language or a display setting (fields left out keep their value). Every open view gets its last snapshot again with the new values, and later snapshots of the open sessions carry them, as do later `followUpChanged` calls (their `placeholder`). Props that reference `$settings`, and the tool name in the snapshot, keep their values until the next run. |
| `sessionState(sessionId)` | → JSON | The current run's `PipelineState`, or `"null"` for an unknown session. |
| `resolveText(callId, text)` | | Answers `readText`. |
| `resolveCall(callId, valueJson)` | | Answers `imageData` or `performAction` with a JSON value; `""` counts as `null`. |
| `rejectCall(callId, errorJson)` | | Fails a call. `errorJson` is an `ErrorInfo` (at least `code` and `message`). Text that is not JSON becomes the message; an unknown `code` becomes `unknown`. |
| `timerFired(timerId)` | | A timer started with `startTimer` fell due. |
| `httpHead(requestId, status, headersJson)` | | The response head. `headersJson` maps names to values; the core lower-cases the names. |
| `httpText(requestId, chunk)` | | A piece of the response body, already decoded. |
| `httpEnd(requestId)` | | The body ended normally. |
| `httpFail(requestId, code, message)` | | The request failed. `code` is `network`, `timeout`, `cancelled`, `permission_denied` or `not_configured`; any other value counts as `network`. |
| `providerOrigin(baseUrl)` | → `Result<{ origin }>` | Same as `tooleryCore.providerOrigin`. |
| `checkProvider(checkId, providerId)` | | Checks that a provider of the current settings answers, by sending its model one short message. Answered once with `providerChecked(checkId, …)`; a failure carries the gateway's error (`auth`, `network`, `not_configured` for an unknown id, …). |
| `dispose()` | | Cancels everything: sessions, timers (`cancelTimer` for each), requests (`httpCancel` for each), pending calls. The core does nothing useful afterwards. |

The global `tooleryCore` (`CoreGlobal`) also has pure functions that need no core instance:

- `providerOrigin(baseUrl)` → `Result<{ origin }>`: the origin (`scheme://host[:port]`, lower case) the gateway derives from a base URL as the user typed it (rules in `packages/gateway/src/url.ts`). Fails with `not_configured` for an unusable URL.
- `sameOrigin(baseUrl, url)` → boolean: whether a request URL may carry the credential of a provider with that base URL. False when either does not parse.
- `build`: `{ target, coreSteps }`, for logs.

## The transport

`requestJson` of `httpSend` is a `ProviderHttpRequest`: `providerId`, the complete `url`, `method`, `headers` without credentials, `body` (already serialised), `timeoutMs` (until the response head) and `idleTimeoutMs` (between two body chunks). The host:

1. Looks up the provider by `providerId` in **its own** settings. Unknown: `httpFail(id, "not_configured", …)`.
2. **Checks the origin.** The request URL must have the same origin as the provider's base URL, or `httpFail(id, "permission_denied", …)`. The rule exists once, in the gateway's `providerOrigin`; do not re-implement it with `URL` (the user may have typed the base URL without a scheme or with spaces, and a second rule would refuse valid requests or accept wrong ones). Ask `tooleryCore.sameOrigin(baseUrl, url)` in a **separate** JSContext that has evaluated `core.js` and nothing else, never loads tool code and never calls `createCore`. The main context is shared with tool steps, which could tamper with built-ins (`String.prototype`, `RegExp.prototype`) and make an answer from there lie; the separate context runs no foreign code. Because the check and the credential are on the native side, a tampered main context still cannot send a key anywhere but to its provider's origin. Also compare, in Swift, the scheme, host and port that `URL` parses from the request URL with the origin the separate context returned, so that two parsers cannot disagree about an odd URL.
3. Attaches the credential from the host's own store: `openai-compatible` `Authorization: Bearer …`, `anthropic` `x-api-key`, `gemini` `x-goog-api-key`. No credential: `httpFail(id, "not_configured", …)`. Credential-like headers in the request (`authorization`, `x-api-key`, `x-goog-api-key`, `proxy-authorization`, `cookie`) are removed first. Redirects are not followed (they would carry the key elsewhere).
4. Answers with `httpHead` once, `httpText` any number of times, then exactly one of `httpEnd` or `httpFail`:
   - Decode the body with a **streaming UTF-8 decoder**: an incomplete multi-byte sequence at the end of a chunk is held back for the next one, never passed on as half a character or replaced by U+FFFD.
   - No response head within `timeoutMs`, or a gap longer than `idleTimeoutMs` once the body has started: `httpFail(id, "timeout", …)`. The gateway keeps the same timers; whichever fires first counts.
   - After `httpCancel(id)`, nothing more for that id.

## Tools

The host finds tool folders and reads their manifests; everything else happens in the core. Bundled tools and installed tools take the same path.

- The host loads installable folders (output of `toolery build`, or folders that need no build): `tool.json`, `prompts/…`, `steps/*.js`, `view/…`.
- `folder` is an opaque handle the host chooses (for example `bundled/translate`, `user/my-tool`); `readText(callId, folder, path)` brings it back, and the host maps it to the real directory.
- `file` is used only to name the manifest in `problems`.

## How step code is loaded

Each `./` step (main pipeline and `on` handlers) is read with `readText` the first time a run needs it and evaluated as a step script: JavaScript, the body of a CommonJS module, wrapped as

```js
(function (module, exports, require) { "use strict"; /* file */ })
```

and called. The step definition is the object with a `run` function in `module.exports.default`, `exports.default` or `module.exports`. `require("@toolery/protocol")` returns the core's own protocol package, so a `TooleryError` thrown by a step is the class the runtime recognises; any other `require` throws. `toolery build` (`buildStep` in `@toolery/cli`) compiles `steps/foo.ts` into a `steps/foo.js` of exactly this form. The evaluated step is cached until the file's text changes.

A manifest that names a `.ts` step fails with `step_not_found` and a message saying to name the `.js` file and build it with `toolery build`.

**What step code can reach.** Steps are evaluated in the core's own context, so they reach every ECMAScript built-in and the global object. They can therefore read and write globals, change built-in prototypes (affecting the core and every other tool), see data passing through functions they tampered with (including other tools' input), and block the core queue with an endless loop. They cannot reach credentials (which never enter JavaScript), variables inside the core's closures, or the `NativeHost` object (it is not on the global object, and the host must not put it there), and they have no file system or network access except through the core, which sends requests only to configured providers, with the origin check on the native side. Not yet: running each installed tool in a JavaScript context of its own.

## Who is responsible for what

| Obligation | Who |
|---|---|
| Origin check before attaching a credential, by the gateway's rule | Native, asking `sameOrigin` in a separate context |
| Streaming UTF-8 decoding that never splits a character | Native |
| Response-head and idle timeouts; nothing after cancel | Native implements both timeouts and stops after `httpCancel`; the core also ignores answers for cancelled ids |
| Holding view messages that arrive before the run listens | **JavaScript**: `viewMessage` may be called before `start` |
| File reads confined to the tool folder | Native (the runtime refuses `..` and absolute paths first, but only the host sees symbolic links) |
| Resizing and encoding images as `ImageDataOptions` asks | Native |
| `close` closes the panel and cancels the run | Cancelling in JavaScript, before `performAction`; closing the panel and the following `close(sessionId)` in native code |
| Re-sending the last snapshot when theme or language change | JavaScript re-sends; native calls `setAppearance` when the system appearance or the interface language changes |
| OCR before a text-only tool gets a screenshot | Native: OCR result in `TextInput.ocr`, the screenshot in `TextInput.image`, then `start` |
| Timers | Native implements `startTimer` / `cancelTimer` and calls `timerFired` on the core queue |
| The follow-up input field and undo | Native draws them (enabled, placeholder, stop, undo) from `followUpChanged` and sends `followUp` and `followUpUndo`; JavaScript keeps the conversation and the versions, checks and trims the instruction, and refuses what it cannot take |

## Limitations

- Every tool's steps run in the core's context; see "What step code can reach".
- `setAppearance` does not change `tool.name` in snapshots (picked in the interface language when the run started) or props that reference `$settings`.
