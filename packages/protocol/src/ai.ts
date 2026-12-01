/**
 * AI calls as tools see them, and the transport the gateway uses underneath.
 *
 * A tool does not name a model. The user sets up AI providers and picks one
 * per tool; every AI call of a run goes to the provider chosen for its tool.
 * Tool code never sees an API key: the gateway builds a request and the host
 * attaches credentials when it sends it.
 */

import type { CancelToken, ImageRef, Json } from "./core.ts";

// ───────────────────────────── what steps call ─────────────────────────────

export type AiContentPart = { type: "text"; text: string } | { type: "image"; image: ImageRef };

export interface AiMessage {
  role: "user" | "assistant";
  content: string | AiContentPart[];
}

export interface AiRequest {
  system?: string;
  messages: AiMessage[];
  temperature?: number;
  maxTokens?: number;
  /** "json" asks the provider for a JSON object where it can, and otherwise relies on the prompt. */
  responseFormat?: "text" | "json";
}

export interface AiUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export type AiFinishReason = "stop" | "length" | "content_filter" | "other";

export interface AiResult {
  /** The answer, with any reasoning removed. */
  text: string;
  /** Reasoning the model exposed, from a separate field or from think tags in the text. */
  reasoning?: string;
  finishReason: AiFinishReason;
  usage?: AiUsage;
  /** Provider id and model id that actually served the request. */
  provider: string;
  model: string;
}

export type AiStreamEvent =
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string };

export interface AiCallOptions {
  onEvent?: (event: AiStreamEvent) => void;
  cancel?: CancelToken;
}

/** What `context.host.ai` is: bound to the provider chosen for the tool. Failures reject with TooleryError. */
export interface AiClient {
  complete(request: AiRequest, options?: AiCallOptions): Promise<AiResult>;
}

/** Implemented by the gateway package: hands out AiClients bound to one provider. */
export interface AiGateway {
  /**
   * An AiClient that sends every request to `provider`. With null (the user
   * has set up no provider) every call fails with "not_configured".
   */
  client(provider: ProviderConfig | null): AiClient;
}

// ───────────────────────────── configuration (no secrets) ─────────────────────────────

export type ProviderKind = "openai-compatible" | "anthropic" | "gemini";

/** One AI the user has set up. */
export interface ProviderConfig {
  /** Stable, e.g. "ai-1a2b3c4d"; also the key under which the host stores the credential. */
  id: string;
  /** What the user calls it. Display only. */
  name?: string;
  kind: ProviderKind;
  /** As the user typed it. The gateway normalises it; see the gateway package. */
  baseUrl: string;
  /** Model id as the provider knows it. */
  model: string;
  /** Extra non-secret headers, e.g. an organisation id. */
  headers?: { [name: string]: string };
  /** Defaults applied when a request does not set them. */
  temperature?: number;
  maxTokens?: number;
}

export interface AiConfig {
  /** In the order the user sees them; a tool without a choice uses the first. */
  providers: ProviderConfig[];
}

// ───────────────────────────── transport (host side) ─────────────────────────────

/**
 * One HTTP request to a configured provider.
 *
 * The gateway gives the complete URL. Before sending, the host checks that the
 * URL has the same origin as the provider's configured base URL and only then
 * attaches the credential for that provider (Authorization bearer token,
 * x-api-key, or x-goog-api-key, according to the provider kind). A URL with a
 * different origin is refused with code "permission_denied".
 *
 * The user may have typed the base URL without a scheme or with stray spaces.
 * Hosts must derive the provider origin with the same rule the gateway uses
 * (`providerOrigin()` in the gateway package), or valid requests get refused.
 */
export interface ProviderHttpRequest {
  providerId: string;
  url: string;
  method: "GET" | "POST";
  /** Without credentials. */
  headers?: { [name: string]: string };
  /** Already serialised. */
  body?: string;
  /** Time allowed until the response head arrives. */
  timeoutMs?: number;
  /** Time allowed between two chunks once the body has started. */
  idleTimeoutMs?: number;
}

export interface HttpResponseHead {
  status: number;
  /** Header names in lower case. */
  headers: { [name: string]: string };
}

export interface TransportFailure {
  code: "network" | "timeout" | "cancelled" | "permission_denied" | "not_configured";
  message: string;
}

export interface HttpStreamHandlers {
  onHead(head: HttpResponseHead): void;
  /**
   * Body text, decoded as UTF-8 by the host. A chunk may end in the middle of
   * a line, but never in the middle of a character: the host decodes with a
   * streaming decoder that holds back an incomplete multi-byte sequence.
   */
  onText(chunk: string): void;
  onEnd(): void;
  /** Called at most once, instead of onEnd. */
  onFailure(failure: TransportFailure): void;
}

export interface ProviderTransport {
  /** Starts the request and returns a function that cancels it. */
  send(request: ProviderHttpRequest, handlers: HttpStreamHandlers): () => void;
}

/** Image bytes for a request body. The host resizes and re-encodes. */
export interface ImageDataOptions {
  /** Longest edge in pixels after resizing. */
  maxEdge?: number;
  format?: "png" | "jpeg";
  /** 0..1, for jpeg. */
  quality?: number;
}

export interface ImageData {
  base64: string;
  mime: string;
  width: number;
  height: number;
}

export interface ImageStore {
  getData(image: ImageRef, options?: ImageDataOptions): Promise<ImageData>;
}

/** Used by tests and by provider adapters that need a typed JSON body. */
export type JsonBody = { [key: string]: Json };
