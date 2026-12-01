/**
 * Final parameter values for one run.
 */

import type { Json, JsonObject, ParamSpec } from "@toolery/protocol";
import { cloneJson, hasOwn, isPlainObject } from "./json.ts";
import { paramValueProblem } from "./validate.ts";

export type WarnFn = (message: string, data?: Json) => void;

/**
 * Layers, later wins: the declared default from the manifest, the user's
 * settings, then values from a view's `rerun`. A value of the wrong type or out of range, or for an undeclared
 * parameter, is ignored with a warning naming its origin.
 */
export function resolveParams(
  specs: { [name: string]: ParamSpec },
  layers: { origin: string; values: JsonObject | undefined }[],
  warn: WarnFn,
): JsonObject {
  const result: JsonObject = {};
  for (const [name, spec] of Object.entries(specs)) result[name] = cloneJson(spec.default);
  for (const layer of layers) {
    if (layer.values === undefined) continue;
    if (!isPlainObject(layer.values)) {
      warn(`Ignoring ${layer.origin} parameters: not an object`);
      continue;
    }
    for (const [name, value] of Object.entries(layer.values)) {
      if (!hasOwn(specs, name)) {
        warn(`Ignoring ${layer.origin} value for undeclared parameter "${name}"`);
        continue;
      }
      const problem = paramValueProblem(specs[name]!, value);
      if (problem) {
        warn(`Ignoring ${layer.origin} value for parameter "${name}": ${problem}`, { param: name });
        continue;
      }
      result[name] = cloneJson(value);
    }
  }
  return result;
}
