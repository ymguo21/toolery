/**
 * What every provider adapter implements, and the provider-neutral request
 * the gateway hands to it.
 */

import type { AiFinishReason, AiUsage, ImageData, JsonBody, ProviderKind } from "@toolery/protocol";
import type { TooleryError } from "@toolery/protocol";

export type PreparedPart = { type: "text"; text: string } | { type: "image"; image: ImageData };

export interface PreparedMessage {
  role: "user" | "assistant";
  parts: PreparedPart[];
}

/**
 * A request after defaults and image loading. Optional
 * fields are absent when neither the request nor the provider set them, and
 * an adapter then leaves them out of the body.
 */
export interface PreparedRequest {
  providerId: string;
  /** Model id as the provider knows it. */
  model: string;
  system?: string;
  messages: PreparedMessage[];
  temperature?: number;
  maxTokens?: number;
  /** The caller asked for a JSON object. */
  json: boolean;
}

export interface BuiltRequest {
  /** Non-secret headers; the host adds credentials. */
  headers: { [name: string]: string };
  body: JsonBody;
}

/** Receives what an adapter reads out of the response. */
export interface StreamSink {
  text(delta: string): void;
  reasoning(delta: string): void;
  /** `raw` is the provider's own spelling, for logs. */
  finish(reason: AiFinishReason, raw: string): void;
  /** Replaces the usage seen so far with these values (providers report running totals). */
  usage(usage: AiUsage): void;
  model(id: string): void;
  error(error: TooleryError): void;
  /** The provider signalled the end of its response. */
  done(): void;
}

export interface StreamInterpreter {
  /** One parsed server-sent event payload. `event` is the SSE event name. */
  data(value: unknown, event: string, sink: StreamSink): void;
  /** A whole JSON body, from a server that ignored the request to stream. */
  whole(value: unknown, sink: StreamSink): void;
}

export interface ProviderAdapter {
  kind: ProviderKind;
  build(request: PreparedRequest): BuiltRequest;
  /** A fresh interpreter for one response. */
  interpreter(providerId: string): StreamInterpreter;
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function asCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** The model id without a routing prefix such as "openai/" or "anthropic.". */
export function bareModelName(model: string): string {
  const slash = model.lastIndexOf("/");
  return (slash === -1 ? model : model.slice(slash + 1)).toLowerCase();
}
