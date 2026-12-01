# @toolery/protocol

The contracts shared by the host, the runtime, the gateway, steps and views. Almost everything here is types; the only code is `defineStep`, `inputText`, `createCancelSource`, the `TooleryError` class and the constants `API_VERSION` and `COMMAND_ICONS`.

Code that runs in JavaScriptCore (runtime, gateway, steps) may rely only on the ECMAScript 2022 standard library and on what the host hands it: no `fetch`, `setTimeout`, `TextDecoder`, `AbortController` or DOM. This package defines what the host hands it.

## Files

| File | Contents |
|---|---|
| [`src/core.ts`](src/core.ts) | `API_VERSION` (0), JSON types, `LocalizedString`, the pipeline input (`TextInput`, `ImageInput`, `ImageRef`, `OcrResult`), `UserLanguages`, `ErrorCode`, `ErrorInfo`, `TooleryError`, `CancelToken` and `createCancelSource`. |
| [`src/tool.ts`](src/tool.ts) | The manifest (`ToolManifest`, `StepSpec`, `ViewSpec`, `ParamSpec`, `ActionName`, `PanelEntry`, `ToolIcon`, `IconColor`, `FollowUpSpec`, the reference syntax of `WithMap`), the step API (`StepDefinition`, `StepContext`, `StepHost`, `StepFollowUp`, `StepFollowUpTurn`, `FollowUpResult`, `defineStep`) and pipeline state (`PipelineState`, `StepState`, `RunStatus`). |
| [`src/follow-up.ts`](src/follow-up.ts) | The AI side of a follow-up, shared by `core/llm` and a tool's own steps: `answerFollowUp` (the whole exchange), `followUpRequest` (the request), `parseFollowUpReply` (answer or revision, as the reply streams), `FOLLOW_UP_NOTE`, the `<revised_result>` tags and `UNDONE_PREFIX`. |
| [`src/ai.ts`](src/ai.ts) | What steps call (`AiClient`, `AiRequest`, `AiResult`, `AiStreamEvent`), provider configuration (`ProviderConfig`, `ProviderKind`, `AiConfig`), and the host transport the gateway uses (`ProviderHttpRequest`, `ProviderTransport`, `ImageStore`). |
| [`src/view.ts`](src/view.ts) | The view protocol: `ViewSnapshot` (with `FollowUpState`), both message directions, commands (`ViewCommand`, `ViewToolbar`, `COMMAND_ICONS`) and `TooleryView`, the API a view page uses. |
| [`src/host.ts`](src/host.ts) | `HostBridge`: what a host provides so the runtime can run (`HostSettings`, timers, transport, images, file reads, step loading, actions, view callbacks), and `ViewChannel`. |

The tool format is documented for authors in [docs/tool-reference.md](../../docs/tool-reference.md); the comments in these files are the precise definitions.

## Design notes

- **One error class.** Everything thrown across package boundaries is a `TooleryError` carrying an `ErrorInfo`. `code` is one of a fixed set the views know how to explain to the user; `message` is for developers.
- **Tools never name a model.** `AiRequest` has no model field; the runtime binds each run to the provider the user chose for the tool.
- **No secrets in JavaScript.** `ProviderConfig` and `HostSettings` hold no keys. The gateway builds a `ProviderHttpRequest` without credentials; the host checks its origin against the provider's base URL and only then adds the key.
- **Images by reference.** Pipeline state carries `ImageRef` handles, never bytes. The gateway and views ask the host for the bytes when they need them.
- **A step can run in either host unchanged**, because it reaches only `StepContext`.
