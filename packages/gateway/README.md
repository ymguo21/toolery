# @toolery/gateway

The `AiClient`s behind `context.host.ai`, one per provider. The gateway turns an `AiRequest` into a streaming HTTP request for an OpenAI-compatible, Anthropic or Gemini endpoint, sends it through the host's `ProviderTransport`, and turns the response back into `AiStreamEvent`s and an `AiResult`. It runs in JavaScriptCore: ECMAScript 2022 only, no platform APIs, and no API keys.

## Public API

```ts
createGateway({ transport, images, timers, log?, timeouts?, imageMaxEdge? }): AiGateway
gateway.client(provider: ProviderConfig | null): AiClient
```

- `client(provider)` sends every request to that provider's `model`; with `null`, or a provider without a model, calls fail with `not_configured`.
- `timeouts`: `firstByteMs` (default 60 s, until the response head) and `idleMs` (default 90 s, between chunks). Both are passed to the host in `ProviderHttpRequest` and also enforced with `HostTimers`.
- `imageMaxEdge`: the longest edge requested from `ImageStore.getData` (default 1568 px).

Pure helpers, exported for hosts and tests: `resolveEndpoint`, `providerOrigin`, `urlForDisplay`, `SseParser`, `ThinkTagSplitter`, `classifyProviderError`, `classifyCode`, `readErrorBody`, `readErrorFields`, `redactSecrets`, `isRetryable`, `isOpenAiReasoningModel`, `anthropicRejectsTemperature`.

## Behaviour

- **Base URLs**: `resolveEndpoint` accepts missing schemes, trailing slashes, whitespace, missing or present version segments, full endpoints, and pasted `models` / `responses` URLs; a trailing `#` means "use as typed". The cases are tabled in `test/url.test.ts`. `providerOrigin` gives the origin by the same rules, for the host's origin check.
- **Parameters**: request values, then the provider's defaults, otherwise the field is omitted (Anthropic's required `max_tokens` defaults to 8192). Models known to reject `temperature` do not get it; OpenAI reasoning models get `max_completion_tokens`; Anthropic temperatures are clamped to 0..1. `responseFormat: "json"` sets the provider's JSON mode where one exists and adds one sentence to the system prompt if nothing in the request mentions JSON.
- **Images** are sent as each provider kind expects; a model that does not accept them answers with an error, classified like any other.
- **Reasoning**: provider fields (`reasoning_content`, `reasoning`, `reasoning_details`, Anthropic thinking, Gemini thought parts) go to `reasoning`. For OpenAI-compatible providers, a `<think>`, `<thinking>`, `<reasoning>` or `<thought>` block that opens the reply is split off while streaming.
- **Result text** always equals the concatenation of the `text` events; nothing is trimmed afterwards.
- **Streams**: server-sent events, or a single JSON body from a server that ignored `stream: true` (up to 16 MB). A stream that ends without the provider's end signal fails with `network`.
- **Errors**: HTTP status, body and mid-stream error events are classified into `ErrorCode` with `retryable` set; the body of a failed response is read first (up to 64 KB). Messages are redacted and never contain request headers.
- **Cancellation** aborts the transport; callbacks after the call has settled are ignored.

## Notes for host authors

- Decode the body with a streaming UTF-8 decoder: a character split across packets must not become U+FFFD (the gateway receives text, not bytes).
- Compare request URLs with `providerOrigin(baseUrl)`, so the origin check agrees with the gateway's clean-up of the base URL (for example one typed without a scheme).

## Limitations

- No Azure OpenAI kind, and no support for Ollama's native API (its OpenAI-compatible `/v1` endpoint works).
- A `gemini` provider given Gemini's OpenAI-compatible URL gets the native path appended; that URL needs the `openai-compatible` kind.
- No reasoning controls (effort levels, Anthropic `thinking`, Gemini thinking configuration).
- No automatic retries, also not after a model rejects `temperature`.
- A reply that contains only a closing `</think>` is not detected; SSE lines are not length-capped.
