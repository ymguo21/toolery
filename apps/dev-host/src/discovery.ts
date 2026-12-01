/**
 * Finds tools on disk, builds them and loads the built folders, the way the
 * app loads its tools:
 *
 *   bundled tools  <repo>/tools/<dir>/
 *   user tools     <tools dir>/<dir>/ (default <repo>/my-tools/<dir>/)
 *
 * Each tool folder is built with `buildTool` into
 * `<build>/<bundled|user>/<dir>/<id>/`, and that built folder is what the
 * host reads, runs and serves. A folder is built again when one of its files
 * changed. A broken manifest or a failed build never stops the others: it is
 * reported as a problem and skipped. Bundled tools are taken first, so a
 * user tool cannot take the id of one.
 */

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { buildTool } from "@toolery/cli";
import { resolveTool, type ResolvedTool } from "@toolery/runtime";
import { TooleryError, type ToolManifest } from "@toolery/protocol";
import type { FolderRegistry } from "./folders.ts";
import type { DevPaths } from "./paths.ts";

export type ToolSource = "bundled" | "user";

export interface ToolEntry {
  id: string;
  source: ToolSource;
  /** The tool's source folder. */
  dir: string;
  /** The built folder the host loads and serves. */
  builtDir: string;
  tool: ResolvedTool;
}

export interface LoadProblem {
  /** Path relative to the repository, for display. */
  file: string;
  code: "invalid_manifest" | "build_failed";
  message: string;
  toolId?: string;
}

export interface Discovery {
  tools: ToolEntry[];
  problems: LoadProblem[];
}

interface Build {
  /** What the source folder looked like when it was built. */
  stamp: string;
  outDir: string | null;
  problem: LoadProblem | null;
}

function subdirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => !name.startsWith("."))
    .filter((name) => {
      try {
        return statSync(join(dir, name)).isDirectory();
      } catch {
        return false;
      }
    })
    .sort();
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Names, sizes and modification times of the files a build reads; changes when any of them does. */
function stampOf(dir: string): string {
  const parts: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "dist" || entry.name === "node_modules") continue;
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        const info = statSync(path);
        parts.push(`${relative(dir, path)}:${info.size}:${info.mtimeMs}`);
      }
    }
  };
  walk(dir);
  return parts.sort().join("\n");
}

/** The id a manifest claims, read without validating it; undefined when there is none. */
function claimedId(file: string): string | undefined {
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as { id?: unknown };
    return typeof value.id === "string" ? value.id : undefined;
  } catch {
    return undefined;
  }
}

export class ToolLoader {
  /** Where built tools go. */
  readonly buildDir: string;
  private readonly paths: DevPaths;
  private readonly folders: FolderRegistry;
  /** The last build of each source folder. */
  private readonly builds = new Map<string, Build>();
  /** The scan in progress; scans run one after the other so two never build the same folder. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(paths: DevPaths, folders: FolderRegistry, buildDir: string) {
    this.paths = paths;
    this.folders = folders;
    this.buildDir = buildDir;
  }

  private display(file: string): string {
    return relative(this.paths.repoRoot, file);
  }

  /** Builds the folder unless it is unchanged since its last build. */
  private async build(source: ToolSource, name: string, dir: string): Promise<Build> {
    const stamp = stampOf(dir);
    const known = this.builds.get(dir);
    if (known && known.stamp === stamp) return known;
    const parent = join(this.buildDir, source, name);
    rmSync(parent, { recursive: true, force: true });
    let build: Build;
    try {
      const report = await buildTool(dir, { out: parent });
      build = { stamp, outDir: report.outDir, problem: null };
    } catch (error) {
      const file = this.display(join(dir, "tool.json"));
      const id = claimedId(join(dir, "tool.json"));
      const code = error instanceof TooleryError && error.info.code === "invalid_manifest" ? "invalid_manifest" : "build_failed";
      build = { stamp, outDir: null, problem: { file, code, message: message(error), ...(id !== undefined ? { toolId: id } : {}) } };
    }
    this.builds.set(dir, build);
    return build;
  }

  /** Builds what changed and loads every tool. Cheap enough to call before every run. */
  discover(): Promise<Discovery> {
    const scan = this.queue.then(() => this.scan());
    this.queue = scan.catch(() => undefined);
    return scan;
  }

  private async scan(): Promise<Discovery> {
    const problems: LoadProblem[] = [];
    const tools: ToolEntry[] = [];
    /** Ids of every manifest seen so far, valid or not. */
    const taken = new Set<string>();
    const roots: [ToolSource, string][] = [
      ["bundled", join(this.paths.repoRoot, "tools")],
      ["user", this.paths.toolsDir],
    ];
    for (const [source, root] of roots) {
      for (const name of subdirs(root)) {
        const dir = join(root, name);
        if (!existsSync(join(dir, "tool.json"))) continue;
        const build = await this.build(source, name, dir);
        const file = this.display(join(dir, "tool.json"));
        if (build.outDir === null) {
          if (build.problem?.toolId !== undefined) taken.add(build.problem.toolId);
          if (build.problem) problems.push(build.problem);
          continue;
        }
        let manifest: ToolManifest;
        try {
          manifest = JSON.parse(readFileSync(join(build.outDir, "tool.json"), "utf8")) as ToolManifest;
        } catch (error) {
          problems.push({ file, code: "invalid_manifest", message: `Not valid JSON: ${message(error)}` });
          continue;
        }
        if (taken.has(manifest.id)) {
          problems.push({ file, code: "invalid_manifest", toolId: manifest.id, message: `Another tool already has the id "${manifest.id}"; this one is ignored` });
          continue;
        }
        taken.add(manifest.id);
        const folder = this.folders.register(`${source}:${name}`, build.outDir);
        try {
          tools.push({ id: manifest.id, source, dir, builtDir: build.outDir, tool: resolveTool({ manifest, folder }) });
        } catch (error) {
          problems.push({ file, code: "invalid_manifest", toolId: manifest.id, message: message(error) });
        }
      }
    }
    return { tools, problems };
  }
}
