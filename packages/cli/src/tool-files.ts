/**
 * Reading a tool folder: its manifest and the "./" files the manifest names.
 */

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { TooleryError, type StepSpec, type ToolManifest } from "@toolery/protocol";
import { validateManifest } from "@toolery/runtime";

const TYPESCRIPT = /\.(?:ts|tsx|mts|cts)$/i;

/** Whether `path` names a TypeScript file. */
export function isTypeScript(path: string): boolean {
  return TYPESCRIPT.test(path);
}

/** "./steps/x.js" → "./steps/x.ts": the source a step script is built from. */
export function sourceOf(path: string): string {
  return path.replace(/\.js$/, ".ts");
}

/** "./steps/x.ts" → "./steps/x.js": the file the build makes from it. */
export function outputOf(path: string): string {
  return path.replace(TYPESCRIPT, ".js");
}

/** Whether `path` is `root` or inside it. */
export function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/**
 * Reads and validates `<dir>/tool.json`. Throws TooleryError
 * "invalid_manifest" when it is not valid JSON or not a valid manifest
 * (`detail.issues` lists the problems), and a plain Error when it is missing.
 */
export function readManifest(dir: string): ToolManifest {
  const file = join(dir, "tool.json");
  if (!existsSync(file)) throw new Error(`${dir} has no tool.json`);
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch (error) {
    throw new TooleryError({ code: "invalid_manifest", message: `tool.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}` });
  }
  return validateManifest(value, "tool.json");
}

export interface ToolFiles {
  /** The "./" steps of the main pipeline and of every handler, without duplicates. */
  steps: string[];
  /** The tool's own view page ("./view/index.html"), or null when it uses a core view. */
  view: string | null;
}

/** The "./" files a valid manifest names. */
export function toolFiles(manifest: ToolManifest): ToolFiles {
  const lists: StepSpec[][] = [manifest.steps, ...Object.values(manifest.on ?? {})];
  const steps = [...new Set(lists.flat().map((step) => step.use))].filter((use) => use.startsWith("./"));
  return { steps, view: manifest.view.use.startsWith("./") ? manifest.view.use : null };
}
