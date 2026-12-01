/**
 * Small helpers for JSON values that cross trust boundaries (manifests, step
 * outputs, view messages). Everything here uses only the ES2022 library.
 */

import type { Json, JsonObject } from "@toolery/protocol";

/** True for `{...}` objects made by literals or JSON.parse; false for arrays, null, class instances. */
export function isPlainObject(value: unknown): value is { [key: string]: unknown } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/**
 * True when `value` is a JSON value: finite numbers only, plain objects only,
 * no `undefined` anywhere (including object members). Cycles return false.
 */
export function isJson(value: unknown, seen: Set<object> = new Set()): value is Json {
  if (value === null) return true;
  switch (typeof value) {
    case "boolean":
    case "string":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object": {
      if (seen.has(value)) return false;
      seen.add(value);
      let ok: boolean;
      if (Array.isArray(value)) ok = value.every((item) => isJson(item, seen));
      else if (isPlainObject(value)) ok = Object.values(value).every((item) => isJson(item, seen));
      else ok = false;
      seen.delete(value);
      return ok;
    }
    default:
      return false;
  }
}

export type NormalizeResult = { ok: true; value: Json } | { ok: false; reason: string };

/**
 * Copies a value produced by tool code into plain JSON. Object members whose
 * value is `undefined` are dropped (as JSON.stringify would); anything else
 * that JSON cannot carry (functions, NaN, class instances, cycles, holes or
 * `undefined` in arrays) is rejected with the path where it was found.
 */
export function normalizeJson(value: unknown, path = "", seen: Set<object> = new Set()): NormalizeResult {
  if (value === null || typeof value === "string" || typeof value === "boolean") return { ok: true, value };
  if (typeof value === "number") {
    return Number.isFinite(value) ? { ok: true, value } : { ok: false, reason: `${path || "value"} is ${value}` };
  }
  if (typeof value !== "object") return { ok: false, reason: `${path || "value"} is ${describeType(value)}` };
  if (seen.has(value)) return { ok: false, reason: `${path || "value"} is circular` };
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const out: Json[] = [];
      for (let i = 0; i < value.length; i++) {
        const item: unknown = value[i];
        if (item === undefined) return { ok: false, reason: `${path}[${i}] is undefined` };
        const result = normalizeJson(item, `${path}[${i}]`, seen);
        if (!result.ok) return result;
        out.push(result.value);
      }
      return { ok: true, value: out };
    }
    if (!isPlainObject(value)) return { ok: false, reason: `${path || "value"} is not a plain object` };
    const out: JsonObject = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      const result = normalizeJson(item, path ? `${path}.${key}` : key, seen);
      if (!result.ok) return result;
      out[key] = result.value;
    }
    return { ok: true, value: out };
  } finally {
    seen.delete(value);
  }
}

/** True for a plain object whose members are all JSON. */
export function isJsonObject(value: unknown): value is JsonObject {
  return isPlainObject(value) && isJson(value);
}

/** Deep copy of a JSON value. The input must already be JSON. */
export function cloneJson<T extends Json>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => cloneJson(item)) as T;
  const out: JsonObject = {};
  for (const [key, item] of Object.entries(value)) out[key] = cloneJson(item);
  return out as T;
}

/** Own-property lookup that ignores the prototype chain ("constructor", "__proto__" …). */
export function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

/** Short description of a value's type for error messages. */
export function describeType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  return typeof value;
}
