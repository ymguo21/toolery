/**
 * Loading tool steps ("./steps/foo.js" in a manifest).
 *
 * The step file is read from the tool's folder with the host's `readText`
 * and must be JavaScript in the "step script" format: the body of a
 * CommonJS module. It runs as
 *
 *     (function (module, exports, require) { "use strict"; <file> })
 *
 * and must leave a step definition (an object with a `run` function) in
 * `module.exports.default`, `exports.default` or `module.exports`.
 * `require("@toolery/protocol")` returns the core's own protocol package,
 * so `TooleryError` thrown by a step is the class the runtime checks for;
 * any other `require` throws. `buildStep` of @toolery/cli (`toolery build`)
 * produces exactly this from a TypeScript or JavaScript step file.
 */

import * as protocol from "@toolery/protocol";
import { TooleryError, type StepDefinition } from "@toolery/protocol";
import { isRecord, messageOf } from "./json.ts";

const TYPESCRIPT = /\.(?:ts|tsx|mts|cts)$/i;

export interface StepLoaderOptions {
  readText(folder: string, path: string): Promise<string>;
  /** Evaluates a function expression; defaults to indirect eval. */
  evaluate?: (source: string, sourceUrl: string) => unknown;
}

interface Cached {
  source: string;
  definition: StepDefinition;
}

function notFound(message: string): TooleryError {
  return new TooleryError({ code: "step_not_found", message });
}

function requireForSteps(name: string): unknown {
  if (name === "@toolery/protocol") return protocol;
  throw new Error(`Step files may only require "@toolery/protocol", not "${name}"`);
}

function indirectEval(source: string, sourceUrl: string): unknown {
  // Indirect eval: global scope, no access to this module's variables.
  const globalEval = eval;
  return globalEval(`${source}\n//# sourceURL=${sourceUrl}`);
}

/** A source URL that is safe to put in a `//# sourceURL=` comment. */
function sourceUrlFor(folder: string, path: string): string {
  const clean = (text: string): string => text.replace(/[^A-Za-z0-9._~:/@+-]/g, (ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, "0")}`);
  return `toolery-step://${clean(folder)}/${clean(path.replace(/^\.\//, ""))}`;
}

/**
 * Evaluates the text of a step script and returns its step definition.
 * Throws TooleryError "step_not_found" when it does not evaluate or exports no step.
 */
export function evaluateStepScript(
  source: string,
  label: string,
  sourceUrl: string,
  evaluate: (source: string, sourceUrl: string) => unknown = indirectEval,
): StepDefinition {
  const wrapped = `(function (module, exports, require) {"use strict";\n${source}\n})`;
  const module: { exports: unknown } = { exports: {} };
  try {
    const factory = evaluate(wrapped, sourceUrl);
    if (typeof factory !== "function") throw new Error("the script did not evaluate to a function");
    (factory as (module: unknown, exports: unknown, require: unknown) => void)(module, module.exports, requireForSteps);
  } catch (error) {
    throw notFound(`Step "${label}" failed while loading: ${messageOf(error)}`);
  }
  const exported = module.exports;
  const candidate = isRecord(exported) && exported.default !== undefined ? exported.default : exported;
  if (!isRecord(candidate) || typeof candidate.run !== "function") {
    throw notFound(`"${label}" exports no step definition (an object with a run function) as its default export`);
  }
  return candidate as unknown as StepDefinition;
}

/**
 * Loads the steps of tool folders: reads the file, evaluates it as a step
 * script and keeps the definition until the file's text changes.
 */
export class StepLoader {
  private readonly cache = new Map<string, Cached>();
  private readonly options: StepLoaderOptions;

  constructor(options: StepLoaderOptions) {
    this.options = options;
  }

  async load(folder: string, path: string): Promise<StepDefinition> {
    if (TYPESCRIPT.test(path)) {
      throw notFound(
        `"${path}" is a TypeScript file. A tool names the step script the app loads ("${path.replace(TYPESCRIPT, ".js")}"); run "toolery build" to make it from the TypeScript source`,
      );
    }
    const source = await this.options.readText(folder, path);
    const key = `${folder}\u0000${path}`;
    const cached = this.cache.get(key);
    if (cached && cached.source === source) return cached.definition;
    const definition = evaluateStepScript(source, path, sourceUrlFor(folder, path), this.options.evaluate);
    this.cache.set(key, { source, definition });
    return definition;
  }
}
