/**
 * @toolery/gateway — the AiClient behind `context.host.ai`.
 *
 * Runs in JavaScriptCore: it uses only ECMAScript 2022 plus the transport,
 * image store and timers the host passes in. It never sees API keys.
 */

export {
  createGateway,
  DEFAULT_FIRST_BYTE_TIMEOUT_MS,
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_IMAGE_MAX_EDGE,
  type GatewayLog,
  type GatewayOptions,
} from "./gateway.ts";
export { resolveEndpoint, providerOrigin, urlForDisplay } from "./url.ts";
export { SseParser, type SseEvent } from "./sse.ts";
export { ThinkTagSplitter, DEFAULT_THINK_TAGS, type SplitSegment } from "./think.ts";
export {
  classifyProviderError,
  classifyCode,
  readErrorBody,
  readErrorFields,
  redactSecrets,
  isRetryable,
  type ClassifyInput,
  type ProviderErrorFields,
} from "./errors.ts";
export { isOpenAiReasoningModel } from "./openai.ts";
export { anthropicRejectsTemperature, ANTHROPIC_VERSION, ANTHROPIC_DEFAULT_MAX_TOKENS } from "./anthropic.ts";
