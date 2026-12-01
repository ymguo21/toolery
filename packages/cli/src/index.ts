/**
 * @toolery/cli — the `toolery` command and the build functions of the tool
 * format, for every host and build script that needs them.
 */

export { buildStep, buildView, buildTool, checkNoNetwork, STEP_TARGET, VIEW_TARGET } from "./build.ts";
export type { BuildToolOptions, ToolBuildReport, ViewBuildReport } from "./build.ts";
export { checkTool } from "./check.ts";
export { newTool, scaffold } from "./new.ts";
export { readManifest, toolFiles, type ToolFiles } from "./tool-files.ts";
export { main, USAGE, type Output } from "./cli.ts";
