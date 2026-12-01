/**
 * Turning a validated manifest into a `ResolvedTool`: the plain data the
 * runtime runs, with the defaults of optional fields filled in.
 */

import type {
  ActionName,
  BlockRef,
  FolderHandle,
  FollowUpSpec,
  InputKind,
  Json,
  LoadedTool,
  LocalizedString,
  PanelEntry,
  ParamSpec,
  StepSpec,
  ToolIcon,
  WithMap,
} from "@toolery/protocol";
import { cloneJson } from "./json.ts";
import { validateManifest } from "./validate.ts";

export interface ResolvedStep {
  id: string;
  use: BlockRef;
  with: WithMap;
}

export interface ResolvedView {
  use: BlockRef;
  with: WithMap;
}

/** A tool ready to run. Plain data; safe to keep and reuse for many runs. */
export interface ResolvedTool {
  id: string;
  name: LocalizedString;
  version: string;
  description?: LocalizedString;
  icon?: ToolIcon;
  /** The tool's folder; every "./" path of the manifest is relative to it. */
  folder: FolderHandle;
  input: InputKind[];
  /** Which entry picking the tool in the panel stands for; "hotkey" when the manifest says nothing. */
  panel: PanelEntry;
  params: { [name: string]: ParamSpec };
  steps: ResolvedStep[];
  view: ResolvedView;
  on: { [event: string]: ResolvedStep[] };
  actions: ActionName[];
  /** Absent when the tool has no follow-up. `step` names a step of `steps`. */
  followUp?: FollowUpSpec;
}

function resolveStep(step: StepSpec): ResolvedStep {
  return { id: step.id, use: step.use, with: cloneJson(step.with ?? {}) };
}

/**
 * Validates the manifest and resolves it. The argument is not modified, and
 * the result shares no objects with it. Throws TooleryError
 * "invalid_manifest" listing every problem with its path.
 */
export function resolveTool(loaded: LoadedTool): ResolvedTool {
  const manifest = validateManifest(loaded.manifest);
  const on: { [event: string]: ResolvedStep[] } = {};
  for (const [event, steps] of Object.entries(manifest.on ?? {})) on[event] = steps.map(resolveStep);
  const params: { [name: string]: ParamSpec } = {};
  for (const [name, spec] of Object.entries(manifest.params ?? {})) params[name] = cloneJson(spec as unknown as Json) as unknown as ParamSpec;
  const resolved: ResolvedTool = {
    id: manifest.id,
    name: cloneJson(manifest.name),
    version: manifest.version,
    folder: loaded.folder,
    input: [...manifest.input],
    panel: manifest.panel ?? "hotkey",
    params,
    steps: manifest.steps.map(resolveStep),
    view: { use: manifest.view.use, with: cloneJson(manifest.view.with ?? {}) },
    on,
    actions: [...(manifest.actions ?? [])],
  };
  if (manifest.description !== undefined) resolved.description = cloneJson(manifest.description);
  if (manifest.icon !== undefined) resolved.icon = { ...manifest.icon };
  if (manifest.followUp !== undefined) {
    const { step, mode, placeholder } = manifest.followUp;
    resolved.followUp = { step, mode, ...(placeholder !== undefined ? { placeholder: cloneJson(placeholder) } : {}) };
  }
  return resolved;
}
