/**
 * Turning manifest texts read by the host into resolved tools.
 *
 * The host only reads files. Parsing and validation happen here, with the
 * runtime's `resolveTool`. A broken manifest drops that tool and is reported
 * as a problem with the file name the host gave. Every tool is loaded the
 * same way, wherever its folder is.
 */

import { localize, resolveTool, type ResolvedTool } from "@toolery/runtime";
import { TooleryError, type ToolManifest } from "@toolery/protocol";
import { isRecord, messageOf } from "./json.ts";
import type { LoadProblem, LoadToolsRequest, LoadToolsResult, ManifestSource, ToolSummary } from "./native.ts";

/** The loaded tools by id. */
export type ToolRegistry = Map<string, ResolvedTool>;

function sourcesFrom(request: unknown): { tools: ManifestSource[]; problems: LoadProblem[] } {
  const problems: LoadProblem[] = [];
  if (!isRecord(request) || !Array.isArray(request.tools)) {
    throw new TooleryError({ code: "bad_request", message: "loadTools needs { tools: [...] }" });
  }
  const tools: ManifestSource[] = [];
  request.tools.forEach((entry: unknown, index: number) => {
    if (isRecord(entry) && typeof entry.folder === "string" && typeof entry.text === "string") {
      tools.push({
        folder: entry.folder,
        file: typeof entry.file === "string" && entry.file !== "" ? entry.file : `tools[${index}]`,
        text: entry.text,
      });
    } else {
      problems.push({ file: `tools[${index}]`, code: "invalid_manifest", message: "The host passed an entry without folder and text" });
    }
  });
  return { tools, problems };
}

/**
 * Resolves every tool whose manifest is valid, in the order given. A tool
 * whose id an earlier manifest (valid or not) already has is rejected.
 */
export function loadTools(request: LoadToolsRequest | unknown, locale: string): { registry: ToolRegistry; result: LoadToolsResult } {
  const { tools: sources, problems } = sourcesFrom(request);
  const registry: ToolRegistry = new Map();
  const summaries: ToolSummary[] = [];
  /** Ids of every manifest seen so far, valid or not. */
  const taken = new Set<string>();

  for (const source of sources) {
    let manifest: unknown;
    try {
      manifest = JSON.parse(source.text) as unknown;
    } catch (error) {
      problems.push({ file: source.file, code: "invalid_manifest", message: `Not valid JSON: ${messageOf(error)}` });
      continue;
    }
    const id = isRecord(manifest) && typeof manifest.id === "string" ? manifest.id : source.file;
    if (taken.has(id)) {
      problems.push({ file: source.file, code: "invalid_manifest", toolId: id, message: `Another tool already has the id "${id}"; this one is ignored` });
      continue;
    }
    taken.add(id);
    let tool: ResolvedTool;
    try {
      tool = resolveTool({ manifest: manifest as ToolManifest, folder: source.folder });
    } catch (error) {
      problems.push({ file: source.file, code: "invalid_manifest", toolId: id, message: messageOf(error) });
      continue;
    }
    registry.set(tool.id, tool);
    summaries.push(summarize(tool, locale));
  }
  return { registry, result: { tools: summaries, problems } };
}

function summarize(tool: ResolvedTool, locale: string): ToolSummary {
  const summary: ToolSummary = {
    id: tool.id,
    name: tool.name,
    displayName: localize(tool.name, locale),
    version: tool.version,
    folder: tool.folder,
    input: [...tool.input],
    panel: tool.panel,
    params: JSON.parse(JSON.stringify(tool.params)) as ToolSummary["params"],
    paramOrder: Object.keys(tool.params),
    actions: [...tool.actions],
    view: { use: tool.view.use },
    files: filesOf(tool),
    followUp: tool.followUp
      ? {
          step: tool.followUp.step,
          mode: tool.followUp.mode,
          placeholder: tool.followUp.placeholder === undefined ? null : localize(tool.followUp.placeholder, locale),
        }
      : null,
  };
  if (tool.description !== undefined) summary.description = tool.description;
  if (tool.icon !== undefined) summary.icon = { ...tool.icon };
  return summary;
}

/** The "./" paths of the tool's steps (main and `on`) and view page, each once. */
function filesOf(tool: ResolvedTool): string[] {
  const refs = [...tool.steps, ...Object.values(tool.on).flat(), tool.view].map((block) => block.use);
  return [...new Set(refs.filter((ref) => ref.startsWith("./")))];
}
