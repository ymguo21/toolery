/**
 * Anthropic Messages API (`POST …/v1/messages`, streamed).
 *
 * Differences from the OpenAI shape that the adapter absorbs: the system
 * prompt is a top-level field; `max_tokens` is required; images are base64
 * `source` blocks; there is no JSON mode (the prompt carries that
 * instruction); recent models reject sampling parameters; reasoning arrives
 * as `thinking_delta` events in separate content blocks; usage is split
 * between `message_start` (input) and `message_delta` (cumulative output).
 */

import type { AiFinishReason, Json, JsonBody } from "@toolery/protocol";
import {
  asArray,
  asCount,
  asRecord,
  asString,
  bareModelName,
  type BuiltRequest,
  type PreparedRequest,
  type ProviderAdapter,
  type StreamInterpreter,
  type StreamSink,
} from "./adapter.ts";
import { classifyProviderError, readErrorFields } from "./errors.ts";

/** Sent with every request; the API refuses requests without a version. */
export const ANTHROPIC_VERSION = "2023-06-01";

/**
 * Used when neither the request nor the provider sets `maxTokens`, because the
 * API requires the field. Thinking tokens count against it on models that
 * think by default, so it is generous.
 */
export const ANTHROPIC_DEFAULT_MAX_TOKENS = 8192;

const VERSIONED = /claude-(?:opus|sonnet|haiku|fable|mythos)-(\d)(?!\d)(?:[-.](\d)(?!\d))?/;
const UNVERSIONED_NEW = /claude-(?:fable|mythos)(?:$|-[a-z])/;

/**
 * Claude Opus 4.7 and later, Sonnet 5 and later, Haiku 5.5 and later, and the
 * Fable and Mythos families answer `temperature` (and top_p/top_k) with a 400.
 * Reads the version from ids such as `claude-sonnet-5-5`, `claude-haiku-4-5-20251001`,
 * `anthropic/claude-sonnet-4.5`; a long digit run is a date, not a minor version.
 * Ids with no readable version (an alias on a proxy) are assumed to accept it.
 */
export function anthropicRejectsTemperature(model: string): boolean {
  const name = bareModelName(model);
  const match = VERSIONED.exec(name);
  if (!match) return UNVERSIONED_NEW.test(name);
  const major = Number(match[1]);
  const minor = Number(match[2] ?? 0);
  return major > 4 || (major === 4 && minor >= 7);
}

function buildBody(request: PreparedRequest): JsonBody {
  const messages: Json[] = request.messages.map((message) => {
    const hasImage = message.parts.some((part) => part.type === "image");
    if (!hasImage) {
      return { role: message.role, content: message.parts.map((part) => (part.type === "text" ? part.text : "")).join("") };
    }
    const content: Json[] = message.parts.map((part): Json =>
      part.type === "text"
        ? { type: "text", text: part.text }
        : { type: "image", source: { type: "base64", media_type: part.image.mime, data: part.image.base64 } },
    );
    return { role: message.role, content };
  });

  const body: JsonBody = {
    model: request.model,
    max_tokens: request.maxTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS,
    messages,
    stream: true,
  };
  if (request.system !== undefined && request.system !== "") body.system = request.system;
  if (request.temperature !== undefined && !anthropicRejectsTemperature(request.model)) {
    // The API accepts 0..1; requests are written for the 0..2 range other providers use.
    body.temperature = Math.min(1, Math.max(0, request.temperature));
  }
  return body;
}

function mapStop(raw: string): AiFinishReason {
  switch (raw) {
    case "end_turn":
    case "stop_sequence":
      return "stop";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "length";
    case "refusal":
      return "content_filter";
    default:
      return "other";
  }
}

class AnthropicInterpreter implements StreamInterpreter {
  private inputTokens: number | undefined;
  private outputTokens: number | undefined;

  constructor(private readonly providerId: string) {}

  data(value: unknown, event: string, sink: StreamSink): void {
    const record = asRecord(value);
    if (!record) return;
    const type = asString(record.type) ?? event;
    switch (type) {
      case "message_start": {
        const message = asRecord(record.message);
        const model = asString(message?.model);
        if (model) sink.model(model);
        this.readUsage(asRecord(message?.usage), sink);
        break;
      }
      case "content_block_start": {
        const block = asRecord(record.content_block);
        if (block?.type === "text") {
          const text = asString(block.text);
          if (text) sink.text(text);
        } else if (block?.type === "thinking") {
          const thinking = asString(block.thinking);
          if (thinking) sink.reasoning(thinking);
        }
        break;
      }
      case "content_block_delta": {
        const delta = asRecord(record.delta);
        if (delta?.type === "text_delta") {
          const text = asString(delta.text);
          if (text) sink.text(text);
        } else if (delta?.type === "thinking_delta") {
          const thinking = asString(delta.thinking);
          if (thinking) sink.reasoning(thinking);
        }
        break;
      }
      case "message_delta": {
        const stop = asString(asRecord(record.delta)?.stop_reason);
        if (stop) sink.finish(mapStop(stop), stop);
        this.readUsage(asRecord(record.usage), sink);
        break;
      }
      case "message_stop":
        sink.done();
        break;
      case "error": {
        const fields = readErrorFields(record) ?? {};
        sink.error(classifyProviderError({ providerId: this.providerId, kind: "anthropic", fields }));
        break;
      }
      default:
        // ping, content_block_stop, and event types added later.
        break;
    }
  }

  whole(value: unknown, sink: StreamSink): void {
    const record = asRecord(value);
    if (!record) return;
    if (record.type === "error" || record.error !== undefined) {
      this.data(record.type === "error" ? record : { type: "error", error: record.error }, "error", sink);
      return;
    }
    const model = asString(record.model);
    if (model) sink.model(model);
    for (const blockValue of asArray(record.content)) {
      const block = asRecord(blockValue);
      if (block?.type === "text") {
        const text = asString(block.text);
        if (text) sink.text(text);
      } else if (block?.type === "thinking") {
        const thinking = asString(block.thinking);
        if (thinking) sink.reasoning(thinking);
      }
    }
    const stop = asString(record.stop_reason);
    if (stop) sink.finish(mapStop(stop), stop);
    this.readUsage(asRecord(record.usage), sink);
    sink.done();
  }

  private readUsage(usage: Record<string, unknown> | undefined, sink: StreamSink): void {
    if (!usage) return;
    this.inputTokens = asCount(usage.input_tokens) ?? this.inputTokens;
    this.outputTokens = asCount(usage.output_tokens) ?? this.outputTokens;
    sink.usage({
      ...(this.inputTokens !== undefined ? { inputTokens: this.inputTokens } : {}),
      ...(this.outputTokens !== undefined ? { outputTokens: this.outputTokens } : {}),
    });
  }
}

export const anthropicAdapter: ProviderAdapter = {
  kind: "anthropic",
  build(request: PreparedRequest): BuiltRequest {
    return {
      headers: {
        "content-type": "application/json",
        accept: "text/event-stream",
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: buildBody(request),
    };
  },
  interpreter(providerId: string): StreamInterpreter {
    return new AnthropicInterpreter(providerId);
  },
};
