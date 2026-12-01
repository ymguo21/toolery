/**
 * The built-in step `core/llm`: one AI request with optional templated
 * prompts read from the tool folder, streamed into the step's partial output.
 * The request goes to the provider chosen for the tool.
 */

import {
  TooleryError,
  answerFollowUp,
  defineStep,
  type AiContentPart,
  type AiFinishReason,
  type AiRequest,
  type ImageRef,
  type JsonObject,
  type StepContext,
} from "@toolery/protocol";
import { describeType, isPlainObject } from "./json.ts";

/** Input of `core/llm`. Unknown keys are rejected. */
export interface LlmStepInput {
  system?: string;
  /** Relative to the tool folder. Not together with `system`. */
  systemFile?: string;
  /** Exactly one of `prompt` / `promptFile`. */
  prompt?: string;
  promptFile?: string;
  /** Values for `{{name}}` placeholders; non-strings are inserted as JSON text. */
  vars?: JsonObject;
  image?: ImageRef | null;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: "text" | "json";
}

/** Output of `core/llm`. While streaming, partial outputs have the same shape with `finishReason: null`. */
export interface LlmStepOutput {
  text: string;
  reasoning: string | null;
  finishReason: AiFinishReason | null;
}

const KEYS = ["system", "systemFile", "prompt", "promptFile", "vars", "image", "temperature", "maxTokens", "responseFormat"];

/** `{{ name }}`; names are letters, digits, "_", "-" and ".". */
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

function invalid(message: string): TooleryError {
  return new TooleryError({ code: "step_failed", message: `core/llm: ${message}` });
}

function optionalString(input: JsonObject, key: string): string | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw invalid(`"${key}" must be a string, got ${describeType(value)}`);
  return value;
}

/**
 * Replaces every `{{name}}` in one pass, so placeholders inside inserted
 * values are left as they are. A name missing from `vars` is an error.
 */
export function fillTemplate(template: string, vars: JsonObject, label: string): string {
  const missing = new Set<string>();
  const result = template.replace(PLACEHOLDER, (whole, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, name)) {
      missing.add(name);
      return whole;
    }
    const value = vars[name];
    return typeof value === "string" ? value : JSON.stringify(value);
  });
  if (missing.size > 0) {
    throw invalid(`${label} uses ${[...missing].map((name) => `{{${name}}}`).join(", ")} but "vars" has no such entr${missing.size === 1 ? "y" : "ies"}`);
  }
  return result;
}

function isImageRef(value: unknown): value is ImageRef {
  return (
    isPlainObject(value) &&
    typeof value.id === "string" &&
    typeof value.mime === "string" &&
    typeof value.width === "number" &&
    typeof value.height === "number"
  );
}

interface Checked {
  system?: { text: string } | { file: string };
  prompt: { text: string } | { file: string };
  vars: JsonObject;
  image: ImageRef | null;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: "text" | "json";
}

function check(input: JsonObject): Checked {
  for (const key of Object.keys(input)) {
    if (!KEYS.includes(key)) throw invalid(`unknown input "${key}" (allowed: ${KEYS.join(", ")})`);
  }
  const system = optionalString(input, "system");
  const systemFile = optionalString(input, "systemFile");
  if (system !== undefined && systemFile !== undefined) throw invalid('give "system" or "systemFile", not both');
  const prompt = optionalString(input, "prompt");
  const promptFile = optionalString(input, "promptFile");
  if ((prompt === undefined) === (promptFile === undefined)) throw invalid('give exactly one of "prompt" and "promptFile"');
  const vars = input.vars ?? {};
  if (!isPlainObject(vars)) throw invalid(`"vars" must be an object, got ${describeType(vars)}`);
  const image = input.image ?? null;
  if (image !== null && !isImageRef(image)) throw invalid('"image" must be an ImageRef ({ id, mime, width, height }) or null');
  const checked: Checked = {
    prompt: prompt !== undefined ? { text: prompt } : { file: promptFile! },
    vars: vars as JsonObject,
    image,
  };
  if (system !== undefined) checked.system = { text: system };
  else if (systemFile !== undefined) checked.system = { file: systemFile };
  const temperature = input.temperature;
  if (temperature !== undefined && temperature !== null) {
    if (typeof temperature !== "number" || !Number.isFinite(temperature) || temperature < 0) throw invalid('"temperature" must be a non-negative number');
    checked.temperature = temperature;
  }
  const maxTokens = input.maxTokens;
  if (maxTokens !== undefined && maxTokens !== null) {
    if (typeof maxTokens !== "number" || !Number.isInteger(maxTokens) || maxTokens <= 0) throw invalid('"maxTokens" must be a positive integer');
    checked.maxTokens = maxTokens;
  }
  const responseFormat = input.responseFormat;
  if (responseFormat !== undefined && responseFormat !== null) {
    if (responseFormat !== "text" && responseFormat !== "json") throw invalid('"responseFormat" must be "text" or "json"');
    checked.responseFormat = responseFormat;
  }
  return checked;
}

async function text(source: { text: string } | { file: string }, context: StepContext): Promise<string> {
  return "text" in source ? source.text : context.readText(source.file);
}

/** The `core/llm` step definition. */
export const llmStep = defineStep<JsonObject, JsonObject>({
  name: "core/llm",
  async run(input, context) {
    const checked = check(input);
    const [systemTemplate, promptTemplate] = await Promise.all([
      checked.system ? text(checked.system, context) : Promise.resolve(undefined),
      text(checked.prompt, context),
    ]);
    const system = systemTemplate === undefined ? undefined : fillTemplate(systemTemplate, checked.vars, "the system prompt");
    const prompt = fillTemplate(promptTemplate, checked.vars, "the prompt");
    context.cancel.throwIfCancelled();

    const content: string | AiContentPart[] = checked.image
      ? [
          { type: "image", image: checked.image },
          { type: "text", text: prompt },
        ]
      : prompt;
    const request: AiRequest = { messages: [{ role: "user", content }] };
    if (system !== undefined) request.system = system;
    if (checked.temperature !== undefined) request.temperature = checked.temperature;
    if (checked.maxTokens !== undefined) request.maxTokens = checked.maxTokens;
    if (checked.responseFormat !== undefined) request.responseFormat = checked.responseFormat;
    // A follow-up: the same request, continued as a conversation (see `answerFollowUp` in @toolery/protocol).
    if (context.followUp) return { ...(await answerFollowUp(context, request)) };

    let streamed = "";
    let reasoning = "";
    const result = await context.host.ai.complete(request, {
      cancel: context.cancel,
      onEvent: (event) => {
        if (event.type === "text") streamed += event.delta;
        else if (event.type === "reasoning") reasoning += event.delta;
        else return;
        const partial: LlmStepOutput = { text: streamed, reasoning: reasoning === "" ? null : reasoning, finishReason: null };
        context.progress({ ...partial });
      },
    });
    const output: LlmStepOutput = {
      text: result.text,
      reasoning: result.reasoning === undefined || result.reasoning === "" ? null : result.reasoning,
      finishReason: result.finishReason,
    };
    return { ...output };
  },
});

/** Built-in steps of this package by full name, for the integrator to merge into `coreSteps`. */
export const steps = { "core/llm": llmStep } as const;
