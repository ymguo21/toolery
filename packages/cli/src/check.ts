/**
 * `toolery check`: whether a tool folder, as source or as built, is one a
 * host can load.
 */

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { TooleryError } from "@toolery/protocol";
import { isTypeScript, outputOf, readManifest, sourceOf, toolFiles } from "./tool-files.ts";

/**
 * Validates tool.json with the runtime's validator and checks that every
 * "./" file it names exists: a step as the ".js" file, or as the ".ts" file
 * `toolery build` makes it from. Returns the problems, empty when there are none.
 */
export function checkTool(toolDir: string): string[] {
  const dir = resolve(toolDir);
  let manifest;
  try {
    manifest = readManifest(dir);
  } catch (error) {
    const issues = error instanceof TooleryError ? error.info.detail : undefined;
    if (issues && typeof issues === "object" && !Array.isArray(issues) && Array.isArray(issues.issues)) {
      return issues.issues.map((issue) => {
        const { path, message } = issue as { path: string; message: string };
        return `tool.json: ${path}: ${message}`;
      });
    }
    return [error instanceof Error ? error.message : String(error)];
  }
  const problems: string[] = [];
  const files = toolFiles(manifest);
  for (const use of files.steps) {
    const path = use.slice(2);
    if (isTypeScript(path)) {
      problems.push(`${use}: name the file the app loads, "${outputOf(use)}"; toolery build makes it from "${use}"`);
    } else if (!existsSync(join(dir, path)) && !(path.endsWith(".js") && existsSync(join(dir, sourceOf(path))))) {
      problems.push(`${use}: no such file${path.endsWith(".js") ? `, and no "${sourceOf(use)}" to build it from` : ""}`);
    }
  }
  if (files.view && !existsSync(join(dir, files.view.slice(2)))) problems.push(`${files.view}: no such file`);
  return problems;
}
