/**
 * Reference resolution for `with` maps (see `WithMap` in the protocol).
 *
 * A string whose first character is "$" is a reference such as
 * "$steps.fix.text". "$$…" is the escape for a literal string starting with
 * "$" (only the first "$" is removed). References are looked for in nested
 * objects and arrays too; object keys are never references. A reference that
 * ends in "?" ("$input.ocr?") is optional: it resolves to null when there is
 * no value, also in step input.
 */

import { TooleryError, type Json, type JsonObject, type PipelineInput } from "@toolery/protocol";
import { cloneJson, hasOwn, isPlainObject } from "./json.ts";

export type RefRoot = "input" | "params" | "steps" | "event" | "settings";

export interface ParsedRef {
  root: RefRoot;
  /** Path segments after the root. For "steps" the first segment is the step id. */
  path: string[];
  /** Written with a trailing "?": resolves to null instead of failing when there is no value. */
  optional: boolean;
}

const ROOTS: readonly RefRoot[] = ["input", "params", "steps", "event", "settings"];
const SEGMENT = /^[A-Za-z0-9_-]+$/;

/** What a string under `with` is: a literal (with `$$` already unescaped), a reference, or a malformed reference. */
export type RefClassification =
  | { kind: "literal"; value: string }
  | { kind: "ref"; ref: ParsedRef }
  | { kind: "invalid"; reason: string };

export function classifyString(text: string): RefClassification {
  if (!text.startsWith("$")) return { kind: "literal", value: text };
  if (text.startsWith("$$")) return { kind: "literal", value: text.slice(1) };
  const optional = text.endsWith("?");
  const parts = (optional ? text.slice(1, -1) : text.slice(1)).split(".");
  const root = parts[0] ?? "";
  if (!(ROOTS as readonly string[]).includes(root)) {
    return { kind: "invalid", reason: `unknown reference root "$${root}" (expected $input, $params, $steps, $event or $settings; write "$$" for a literal "$")` };
  }
  const path = parts.slice(1);
  for (const segment of path) {
    if (!SEGMENT.test(segment)) return { kind: "invalid", reason: `malformed reference "${text}"` };
  }
  if (root === "steps" && path.length === 0) return { kind: "invalid", reason: `"$steps" needs a step id, e.g. "$steps.<id>.text"` };
  return { kind: "ref", ref: { root: root as RefRoot, path, optional } };
}

/**
 * Calls `visit` for every string in a JSON value with the path to it, e.g.
 * `with.vars.text` or `with.list[2]`.
 */
export function walkStrings(value: Json, path: string, visit: (text: string, path: string) => void): void {
  if (typeof value === "string") visit(value, path);
  else if (Array.isArray(value)) value.forEach((item, index) => walkStrings(item, `${path}[${index}]`, visit));
  else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) walkStrings(item, `${path}.${key}`, visit);
  }
}

/** The values references resolve against. A missing step output means "not produced yet". */
export interface RefScope {
  input: PipelineInput;
  params: JsonObject;
  steps: { [stepId: string]: JsonObject | undefined };
  /** Present only inside `on` handlers. */
  event?: JsonObject;
  /** The user's languages and the interface language: `$settings.locale`, `$settings.languages.primary`. */
  settings?: JsonObject;
}

/**
 * - "strict": an unresolvable reference throws TooleryError "unresolved_reference" (step input).
 * - "lenient": it becomes null (view props).
 */
export type ResolveMode = "strict" | "lenient";

const MISSING = Symbol("missing");

function lookup(ref: ParsedRef, scope: RefScope): Json | typeof MISSING {
  let current: unknown;
  let path = ref.path;
  switch (ref.root) {
    case "input":
      current = scope.input;
      break;
    case "params":
      current = scope.params;
      break;
    case "event":
      if (scope.event === undefined) return MISSING;
      current = scope.event;
      break;
    case "settings":
      if (scope.settings === undefined) return MISSING;
      current = scope.settings;
      break;
    case "steps": {
      const [stepId, ...rest] = path;
      if (stepId === undefined || !hasOwn(scope.steps, stepId)) return MISSING;
      current = scope.steps[stepId];
      path = rest;
      break;
    }
  }
  for (const segment of path) {
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(segment)) return MISSING;
      current = current[Number(segment)];
    } else if (isPlainObject(current)) {
      if (!hasOwn(current, segment)) return MISSING;
      current = current[segment];
    } else {
      return MISSING;
    }
  }
  return current === undefined ? MISSING : (current as Json);
}

/**
 * Returns a copy of `value` with every reference replaced. The result shares
 * nothing with `scope`, so a step cannot change pipeline state through its input.
 */
export function resolveRefs(value: Json, scope: RefScope, mode: ResolveMode): Json {
  if (typeof value === "string") {
    const kind = classifyString(value);
    if (kind.kind === "literal") return kind.value;
    if (kind.kind === "invalid") {
      if (mode === "lenient") return null;
      throw new TooleryError({ code: "unresolved_reference", message: `Cannot resolve "${value}": ${kind.reason}` });
    }
    const found = lookup(kind.ref, scope);
    if (found === MISSING) {
      if (mode === "lenient" || kind.ref.optional) return null;
      throw new TooleryError({ code: "unresolved_reference", message: `Reference "${value}" has no value`, detail: { reference: value } });
    }
    return cloneJson(found);
  }
  if (Array.isArray(value)) return value.map((item) => resolveRefs(item, scope, mode));
  if (value !== null && typeof value === "object") {
    const out: JsonObject = {};
    for (const [key, item] of Object.entries(value)) out[key] = resolveRefs(item, scope, mode);
    return out;
  }
  return value;
}

/** `resolveRefs` for a `with` map; the result is always an object. */
export function resolveWith(withMap: JsonObject, scope: RefScope, mode: ResolveMode): JsonObject {
  return resolveRefs(withMap, scope, mode) as JsonObject;
}
