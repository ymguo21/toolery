# @toolery/runtime

The pipeline runtime. It validates manifests, runs steps in order, keeps the `PipelineState`, sends snapshots to the view and answers the view's messages. It also provides the core step `core/llm`. It runs in JavaScriptCore, so it uses only ES2022 plus what `HostBridge` provides.

## Use

```ts
import { createRuntime, resolveTool, steps as runtimeSteps } from "@toolery/runtime";
import { steps as textSteps } from "@toolery/steps-text";
import { steps as diffSteps } from "@toolery/steps-diff";

const runtime = createRuntime({
  host,                                                        // HostBridge
  ai,                                                          // AiGateway: AiClients bound to one provider
  coreSteps: { ...runtimeSteps, ...textSteps, ...diffSteps },  // keyed "core/<name>"
});

// Throws TooleryError "invalid_manifest" listing every problem with its path.
const tool = resolveTool({ manifest, folder });

const run = runtime.start(tool, { kind: "text", text, source: "selection" }, { view: channel });
const final = await run.current.done;   // `current` follows reruns started by the view
```

`start` without `view` runs headless; a headless run that fails is passed to `host.reportError`. Each run reads the settings once and sends every AI call of its steps to `providerFor(settings, toolId)`: the provider named in `toolProviders`, else the first one; with none, AI calls fail with `not_configured`.

## Public API

- `createRuntime(options) → Runtime`; `Runtime.start(tool, input, { view?, params? }) → Run`.
- `Run`: `runId`, `toolId`, `state` (a copy), `done` (resolves with the final state, never rejects), `cancel()`, `current`; for hosts with a native toolbar `toolbar`, `command(id)` and `rerun({ text?, params? })`; for hosts with a follow-up input `followUp(instruction)` and `followUpState` (a copy, or null for a tool without `followUp`).
- `resolveTool(loadedTool) → ResolvedTool`, `validateManifest`, `checkRelativePath`, `paramValueProblem`, `providerFor(settings, toolId)`, and the patterns `ID_PATTERN`, `NAME_PATTERN`, `RESERVED_STEP_IDS`, `KNOWN_ACTIONS`, `ICON_COLORS`.
- `resolveRefs`, `resolveWith`, `classifyString` (references), `resolveParams`, `localize`, `Throttle`.
- `parseViewMessage(raw, { declaredParams? })`, `parseToolbar`, and the limits `MAX_COMMANDS` (40), `MAX_COMMAND_ID_LENGTH` (64), `MAX_LABEL_LENGTH` (80), `MAX_NAME_LENGTH` (40, icon and group names), `MAX_SHORTCUT_KEY_LENGTH` (24), `MAX_TOOLBAR_PARAMS` (16).
- `llmStep`, `steps` (`{ "core/llm": llmStep }`), `fillTemplate`, `reviseRequest` and `REVISE_FRAME` (re-exported from `@toolery/protocol`, where a tool's own step can reach them) and `THREAD_NOTE` (what `core/llm` sends on a follow-up), and the types `LlmStepInput`, `LlmStepOutput`.

The manifest, references, parameters and `core/llm` are documented for tool authors in [docs/tool-reference.md](../../docs/tool-reference.md).

## Behaviour

- **Validation** is strict: unknown keys are errors, and every problem is collected into one error (`detail.issues`). `$event` is allowed only under `on`.
- **Files**: `./` step paths and `readText(path)` are relative to the tool's folder. `readText` refuses absolute paths and `..` that leaves the folder before asking the host.
- **Core step lookup** tries the full name (`core/llm`), then the short name (`llm`).
- **Step outputs** must be plain objects. `undefined` members are dropped; anything else JSON cannot carry fails with `step_failed`. A step definition is loaded once per run and `use`.
- **Snapshots** are sent only after the view's `ready`. Step starts, step ends, errors and the end of a run are sent at once. `progress` is throttled with `host.timers` (40 ms by default): it is sent at once after a quiet interval, otherwise once at the end of the interval with the latest state. Handler progress uses the same throttle.
- **Cancel** marks the run `cancelled` at once and turns the running step into `error` with code `cancelled`, keeping its partial output. Late results and `progress` calls are dropped. Cancelling a run also cancels its `emit` handlers, which are answered `cancelled` at once.
- **Rerun** cancels the current run and starts a new one on the same channel. Parameters accumulate across reruns. New text replaces `input.text` and drops `input.ocr` and `input.image`; text sent for an image input is ignored with a warning.
- **View messages** are untrusted and checked one by one. A malformed message that carries a `requestId` is answered with a `bad_request` result, so the view's promise settles.

## Follow-up

For a tool with `followUp`, each view channel holds one follow-up conversation in memory: the completed `turns`, the `pending` turn, and the base (the last run of the conversation that ended `done`). A follow-up (the view's `{ type: "follow-up", instruction }`, or `run.followUp(instruction)`) is accepted only with a base and a non-empty trimmed instruction; otherwise the view's message is ignored with a warning and `run.followUp` throws `TooleryError` `bad_request`. The rules are in [docs/tool-reference.md](../../docs/tool-reference.md#follow-up); how they map onto the code:

- **revise**: a new `RunImpl` carrying the `ReviseTurn` (instruction, base run, turns before it) replaces the current run as a rerun does. Its params are a copy of the base's; steps before the follow-up step start `done` with copies of the base's outputs and are skipped; the follow-up step gets `context.followUp`. When the run ends `done` and is still current, the turn joins `turns` and the run becomes the base; when it fails or is cancelled, `pending` keeps its error. `rerun` with nothing changed while the current run is a turn starts the same turn again.
- **thread**: `RunImpl.answer` runs the follow-up step on the base run with its own cancel source (so stopping one answer leaves the run's `emit` handlers and later answers alone), its `with` resolved against the outputs of the steps before it. Progress goes to `pending.output` through the snapshot throttle; the result to `turns`. `run.cancel()` (also on a run that has ended) stops the answer about that run at once and records it as cancelled; on a run that has ended it then stops nothing else, so the run's `emit` handlers keep working (a cancel on an ended run with no answer in flight still cancels its handlers, as before).
- Any rerun that does not repeat a turn clears the conversation first, stopping an answer in flight.
- `snapshot.followUp` is built for every snapshot. `host.followUpChanged(state, { runId, toolId })` is called when the state differs from the last call, ignoring `pending.output`, so not on streamed chunks; the first call comes when the channel's first run starts.

## Commands (native toolbar)

A view declares its commands with `{ type: "commands", commands, params? }`, always the complete list. The runtime cleans the message and keeps the result per view channel:

- A command needs an `id` of lower-case letters, digits and `-` (at most 64, not starting with `-`) and a non-empty `label`; otherwise it is dropped with a warning and the rest is kept. A repeated `id` keeps the first command. Labels longer than 80 characters are cut with "…" (by code point). Commands beyond 40 are dropped.
- Optional members that are wrong are dropped one by one: `icon` (any well-formed name is kept, because hosts show unknown names as label only), `group` (non-empty, at most 40 characters), `shortcut` (dropped as a whole when `key` is not a non-empty string of at most 24 characters or a flag is not a boolean). `enabled` and `primary` are always filled in as booleans; only the first `primary` command stays primary. Unknown members are left out.
- `params` keeps only names the tool declares, each once, at most 16; a missing `params` is `[]`.
- Only `commands` not being an array makes the message unusable; it is logged and the last good toolbar stays.
- What was repaired is logged once per message as a warning.

The cleaned `ViewToolbar` goes to `host.viewCommandsChanged(toolbar, { runId, toolId })` when it differs from the last one. The callback is optional; when it throws, the runtime logs a warning and carries on.

The toolbar belongs to the view page, not to a run: it stays after a rerun, `run.toolbar` returns it (a copy) on every run of the chain, and `run.command(id)` works on any run of the chain, also after it ended. `command` posts `{ type: "command", id }` only for a declared, enabled id; otherwise it logs a warning. `run.rerun(change)` takes exactly the path of the view's `rerun` message; a `change` that is not shaped like one throws `TooleryError` `bad_request` and starts nothing. `snapshot.nativeToolbar` is `channel.nativeToolbar === true`, read for every snapshot.

## Limitations

- When `channel.nativeToolbar` changes, the view sees the new value only with the next snapshot, and a run that has ended sends none. A host that switches it on an idle panel resends the last snapshot itself (the core's `setNativeToolbar` and the development host do) or reruns.
- A view page that reloads on the same channel and then declares nothing keeps the previous page's toolbar: a second `ready` does not clear it, because a view may declare its commands before `ready`.
- The runtime starts listening to the channel only after the first run has begun, so that messages the channel held back find a run.
