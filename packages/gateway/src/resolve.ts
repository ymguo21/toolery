/**
 * From a tool's request to a provider-neutral request: which defaults apply,
 * and the bytes of its images.
 */

import {
  TooleryError,
  type AiRequest,
  type ImageData,
  type ImageRef,
  type ProviderConfig,
} from "@toolery/protocol";
import type { PreparedMessage, PreparedRequest } from "./adapter.ts";

/**
 * Throws "not_configured" for a provider no request can go to: none at all,
 * or one without a model. (An unusable base URL is caught when the endpoint
 * is resolved.)
 */
export function checkProvider(provider: ProviderConfig | null): ProviderConfig {
  if (!provider) {
    throw new TooleryError({ code: "not_configured", message: "No AI provider is set up", retryable: false });
  }
  if (typeof provider.model !== "string" || provider.model.trim() === "") {
    throw new TooleryError({
      code: "not_configured",
      message: `The provider "${provider.id}" has no model set`,
      provider: provider.id,
      retryable: false,
    });
  }
  return provider;
}

/** Every image referenced by the request, once per image id, in order of appearance. */
export function collectImages(request: AiRequest): ImageRef[] {
  const seen = new Map<string, ImageRef>();
  for (const message of request.messages) {
    if (typeof message.content === "string") continue;
    for (const part of message.content) {
      if (part.type === "image" && !seen.has(part.image.id)) seen.set(part.image.id, part.image);
    }
  }
  return [...seen.values()];
}

/** Throws "bad_request" for requests no provider could serve. */
export function validateRequest(request: AiRequest): void {
  if (!request || !Array.isArray(request.messages) || request.messages.length === 0) {
    throw new TooleryError({ code: "bad_request", message: "The request has no messages", retryable: false });
  }
  for (const message of request.messages) {
    if (message.role !== "user" && message.role !== "assistant") {
      throw new TooleryError({
        code: "bad_request",
        message: `Unsupported message role "${String(message.role)}"; put instructions in "system"`,
        retryable: false,
      });
    }
  }
}

const JSON_HINT = "Respond with a single JSON object and nothing else.";

function mentionsJson(request: AiRequest): boolean {
  if (/json/i.test(request.system ?? "")) return true;
  return request.messages.some((message) =>
    typeof message.content === "string"
      ? /json/i.test(message.content)
      : message.content.some((part) => part.type === "text" && /json/i.test(part.text)),
  );
}

/**
 * Applies the provider's defaults and replaces image references with their bytes.
 *
 * For `responseFormat: "json"` the prompt must mention JSON (OpenAI rejects
 * JSON mode otherwise, and Anthropic has only the prompt to go on); when no
 * part of the request does, one sentence asking for a JSON object is added to
 * the system prompt.
 */
export function prepareRequest(
  request: AiRequest,
  provider: ProviderConfig,
  images: ReadonlyMap<string, ImageData>,
): PreparedRequest {
  const json = request.responseFormat === "json";
  let system = request.system;
  if (json && !mentionsJson(request)) {
    system = system && system.trim() !== "" ? `${system}\n\n${JSON_HINT}` : JSON_HINT;
  }

  const messages: PreparedMessage[] = request.messages.map((message) => ({
    role: message.role,
    parts:
      typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : message.content.map((part) => {
            if (part.type === "text") return { type: "text", text: part.text };
            const data = images.get(part.image.id);
            if (!data) {
              throw new TooleryError({ code: "unknown", message: `Image ${part.image.id} was not loaded`, retryable: false });
            }
            return { type: "image", image: data };
          }),
  }));

  const temperature = finite(request.temperature) ?? finite(provider.temperature);
  const maxTokens = positiveInteger(request.maxTokens) ?? positiveInteger(provider.maxTokens);
  return {
    providerId: provider.id,
    model: provider.model.trim(),
    ...(system !== undefined && system !== "" ? { system } : {}),
    messages,
    ...(temperature !== undefined ? { temperature } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    json,
  };
}

/** NaN or Infinity would serialise as null and fail at the provider with an unhelpful message. */
function finite(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function positiveInteger(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : undefined;
}
