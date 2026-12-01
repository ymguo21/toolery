/**
 * OpenAI-compatible chat completions (`POST …/chat/completions`, streamed).
 *
 * "Compatible" covers many servers that each bend the format a little, so the
 * reader is liberal: reasoning may arrive as `reasoning_content` (DeepSeek,
 * Qwen, Moonshot, vLLM), `reasoning` (OpenRouter, Ollama, Groq) or
 * `reasoning_details` (OpenRouter); content may be a string or an array of
 * typed parts; the last text may share a chunk with `finish_reason`; a chunk
 * may have no choices at all (Azure's prompt filter results, the final usage
 * chunk); errors may arrive as a chunk with an `error` object.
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

/**
 * OpenAI reasoning models (o1, o3, o4-mini, gpt-5 and later) reject
 * `temperature` and `max_tokens` with a 400; they take `max_completion_tokens`.
 * Matched on the name after any routing prefix ("openai/o3").
 */
export function isOpenAiReasoningModel(model: string): boolean {
  return /^(?:o\d+|gpt-(?:[5-9]|\d{2,}))(?:$|[.-])/.test(bareModelName(model));
}

function buildBody(request: PreparedRequest): JsonBody {
  const messages: Json[] = [];
  if (request.system !== undefined && request.system !== "") {
    messages.push({ role: "system", content: request.system });
  }
  for (const message of request.messages) {
    const hasImage = message.parts.some((part) => part.type === "image");
    if (!hasImage) {
      messages.push({ role: message.role, content: message.parts.map((part) => (part.type === "text" ? part.text : "")).join("") });
      continue;
    }
    const content: Json[] = message.parts.map((part): Json =>
      part.type === "text"
        ? { type: "text", text: part.text }
        : { type: "image_url", image_url: { url: `data:${part.image.mime};base64,${part.image.base64}` } },
    );
    messages.push({ role: message.role, content });
  }

  const reasoningModel = isOpenAiReasoningModel(request.model);
  const body: JsonBody = {
    model: request.model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (request.temperature !== undefined && !reasoningModel) body.temperature = request.temperature;
  if (request.maxTokens !== undefined) {
    body[reasoningModel ? "max_completion_tokens" : "max_tokens"] = request.maxTokens;
  }
  if (request.json) body.response_format = { type: "json_object" };
  return body;
}

function mapFinish(raw: string): AiFinishReason {
  switch (raw) {
    case "stop":
    case "eos":
    case "end_turn":
      return "stop";
    case "length":
    case "max_tokens":
      return "length";
    case "content_filter":
      return "content_filter";
    default:
      return "other";
  }
}

class OpenAiInterpreter implements StreamInterpreter {
  private refused = false;

  constructor(private readonly providerId: string) {}

  data(value: unknown, _event: string, sink: StreamSink): void {
    this.chunk(value, sink, "delta");
  }

  whole(value: unknown, sink: StreamSink): void {
    this.chunk(value, sink, "message");
    // A non-streamed completion is complete by definition once it parsed.
    sink.done();
  }

  private chunk(value: unknown, sink: StreamSink, field: "delta" | "message"): void {
    const record = asRecord(value);
    if (!record) return;
    if (record.error !== undefined || asRecord(record.x_groq)?.error !== undefined) {
      const fields = readErrorFields(record);
      if (fields) {
        sink.error(classifyProviderError({ providerId: this.providerId, kind: "openai-compatible", fields }));
        return;
      }
    }
    const model = asString(record.model);
    if (model) sink.model(model);

    for (const choiceValue of asArray(record.choices)) {
      const choice = asRecord(choiceValue);
      if (!choice) continue;
      // Only the first choice is used; `n` is never set, but a server may still number from 0.
      if (typeof choice.index === "number" && choice.index !== 0) continue;
      const delta = asRecord(choice[field]) ?? asRecord(choice.delta) ?? asRecord(choice.message);
      if (delta) this.readDelta(delta, sink);
      // The text completions format carries the text in `choice.text`.
      const completionText = asString(choice.text);
      if (completionText) sink.text(completionText);
      const finish = asString(choice.finish_reason);
      if (finish) {
        const reason = mapFinish(finish);
        sink.finish(this.refused && reason === "stop" ? "content_filter" : reason, finish);
      }
    }

    const usage = asRecord(record.usage);
    if (usage) {
      const inputTokens = asCount(usage.prompt_tokens) ?? asCount(usage.input_tokens);
      const outputTokens = asCount(usage.completion_tokens) ?? asCount(usage.output_tokens);
      if (inputTokens !== undefined || outputTokens !== undefined) {
        sink.usage({
          ...(inputTokens !== undefined ? { inputTokens } : {}),
          ...(outputTokens !== undefined ? { outputTokens } : {}),
        });
      }
    }
  }

  private readDelta(delta: Record<string, unknown>, sink: StreamSink): void {
    const reasoning = asString(delta.reasoning_content) ?? asString(delta.reasoning);
    if (reasoning) {
      sink.reasoning(reasoning);
    } else {
      for (const detailValue of asArray(delta.reasoning_details)) {
        const detail = asRecord(detailValue);
        const text = asString(detail?.text) ?? asString(detail?.summary);
        if (text) sink.reasoning(text);
      }
    }

    const content = delta.content;
    if (typeof content === "string") {
      if (content) sink.text(content);
    } else {
      for (const partValue of asArray(content)) {
        const part = asRecord(partValue);
        if (!part) continue;
        if (part.type === "thinking" || part.type === "reasoning") {
          const inner = asString(part.thinking) ?? asString(part.text);
          if (inner) sink.reasoning(inner);
          for (const innerValue of asArray(part.thinking)) {
            const text = asString(asRecord(innerValue)?.text);
            if (text) sink.reasoning(text);
          }
        } else {
          const text = asString(part.text);
          if (text) sink.text(text);
        }
      }
    }

    // A refusal is the model's explanation of why it will not answer; show it as the answer.
    const refusal = asString(delta.refusal);
    if (refusal) {
      this.refused = true;
      sink.text(refusal);
    }
  }
}

export const openAiAdapter: ProviderAdapter = {
  kind: "openai-compatible",
  build(request: PreparedRequest): BuiltRequest {
    return {
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: buildBody(request),
    };
  },
  interpreter(providerId: string): StreamInterpreter {
    return new OpenAiInterpreter(providerId);
  },
};
