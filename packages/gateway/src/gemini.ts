/**
 * Gemini `models/{model}:streamGenerateContent?alt=sse`.
 *
 * Differences absorbed here: the model is in the URL, not the body; roles are
 * "user" and "model"; the system prompt is `systemInstruction`; images are
 * `inlineData`; parameters live in `generationConfig`; reasoning arrives as
 * parts flagged `thought: true`; every chunk repeats `usageMetadata`; there is
 * no end sentinel, the last chunk carries `finishReason`; a prompt blocked by
 * safety filters yields `promptFeedback.blockReason` and no candidates.
 */

import type { AiFinishReason, Json, JsonBody } from "@toolery/protocol";
import { TooleryError } from "@toolery/protocol";
import {
  asArray,
  asCount,
  asRecord,
  asString,
  type BuiltRequest,
  type PreparedRequest,
  type ProviderAdapter,
  type StreamInterpreter,
  type StreamSink,
} from "./adapter.ts";
import { classifyProviderError, readErrorFields } from "./errors.ts";

function buildBody(request: PreparedRequest): JsonBody {
  const contents: Json[] = request.messages.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: message.parts.map((part): Json =>
      part.type === "text" ? { text: part.text } : { inlineData: { mimeType: part.image.mime, data: part.image.base64 } },
    ),
  }));
  const body: JsonBody = { contents };
  if (request.system !== undefined && request.system !== "") {
    body.systemInstruction = { parts: [{ text: request.system }] };
  }
  const generationConfig: JsonBody = {};
  if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
  if (request.maxTokens !== undefined) generationConfig.maxOutputTokens = request.maxTokens;
  if (request.json) generationConfig.responseMimeType = "application/json";
  if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig;
  return body;
}

const FILTERED = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
  "IMAGE_RECITATION",
]);

function mapFinish(raw: string): AiFinishReason {
  if (raw === "STOP") return "stop";
  if (raw === "MAX_TOKENS") return "length";
  if (FILTERED.has(raw)) return "content_filter";
  return "other";
}

class GeminiInterpreter implements StreamInterpreter {
  constructor(private readonly providerId: string) {}

  data(value: unknown, _event: string, sink: StreamSink): void {
    const record = asRecord(value);
    if (!record) return;
    if (record.error !== undefined) {
      const fields = readErrorFields(record) ?? {};
      sink.error(classifyProviderError({ providerId: this.providerId, kind: "gemini", fields }));
      return;
    }
    const version = asString(record.modelVersion);
    if (version) sink.model(version);

    const candidates = asArray(record.candidates);
    const blockReason = asString(asRecord(record.promptFeedback)?.blockReason);
    if (blockReason && candidates.length === 0) {
      sink.error(
        new TooleryError({
          code: "content_filter",
          message: `${this.providerId}: the prompt was blocked (${blockReason})`,
          provider: this.providerId,
          retryable: false,
          detail: { blockReason },
        }),
      );
      return;
    }

    const candidate = asRecord(candidates[0]);
    if (candidate) {
      for (const partValue of asArray(asRecord(candidate.content)?.parts)) {
        const part = asRecord(partValue);
        const text = asString(part?.text);
        if (!part || !text) continue;
        if (part.thought === true) sink.reasoning(text);
        else sink.text(text);
      }
      const finish = asString(candidate.finishReason);
      if (finish && finish !== "FINISH_REASON_UNSPECIFIED") {
        sink.finish(mapFinish(finish), finish);
        sink.done();
      }
    }

    const usage = asRecord(record.usageMetadata);
    if (usage) {
      const inputTokens = asCount(usage.promptTokenCount);
      const candidatesTokens = asCount(usage.candidatesTokenCount);
      const thoughtsTokens = asCount(usage.thoughtsTokenCount);
      const outputTokens =
        candidatesTokens === undefined && thoughtsTokens === undefined
          ? undefined
          : (candidatesTokens ?? 0) + (thoughtsTokens ?? 0);
      sink.usage({
        ...(inputTokens !== undefined ? { inputTokens } : {}),
        ...(outputTokens !== undefined ? { outputTokens } : {}),
      });
    }
  }

  whole(value: unknown, sink: StreamSink): void {
    // Without alt=sse the endpoint returns one JSON array of chunks.
    const chunks = Array.isArray(value) ? value : [value];
    for (const chunk of chunks) this.data(chunk, "message", sink);
  }
}

export const geminiAdapter: ProviderAdapter = {
  kind: "gemini",
  build(request: PreparedRequest): BuiltRequest {
    return {
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: buildBody(request),
    };
  },
  interpreter(providerId: string): StreamInterpreter {
    return new GeminiInterpreter(providerId);
  },
};
