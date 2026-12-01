/**
 * Where the development host finds the repository and its local data.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The repository root: the nearest ancestor of `start` whose package.json
 * declares workspaces. Works from `src/` and from the bundled `dist/`.
 */
export function findRepoRoot(start: string = dirname(fileURLToPath(import.meta.url))): string {
  let dir = resolve(start);
  for (;;) {
    const file = join(dir, "package.json");
    if (existsSync(file)) {
      try {
        const json = JSON.parse(readFileSync(file, "utf8")) as { workspaces?: unknown };
        if (Array.isArray(json.workspaces)) return dir;
      } catch {
        // Not the root; keep looking.
      }
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`No workspace root above ${start}`);
    dir = parent;
  }
}

export interface DevPaths {
  repoRoot: string;
  /** Local, git-ignored data: settings.json, credentials.json, build/. */
  dataDir: string;
  /** The author's own tools, one folder each. */
  toolsDir: string;
}

/**
 * Default data directory is `<repo>/.local`, default tools directory
 * `<repo>/my-tools` (both ignored by git). The arguments, else
 * `TOOLERY_DATA_DIR` and `TOOLERY_TOOLS_DIR`, override them; relative paths
 * are relative to the repository.
 */
export function devPaths(options: { repoRoot?: string; dataDir?: string; toolsDir?: string; env?: NodeJS.ProcessEnv } = {}): DevPaths {
  const repoRoot = options.repoRoot ?? findRepoRoot();
  const pick = (given: string | undefined, variable: string, fallback: string): string => {
    const fromEnv = options.env?.[variable];
    return resolve(repoRoot, given ?? (fromEnv && fromEnv.trim() !== "" ? fromEnv : fallback));
  };
  return {
    repoRoot,
    dataDir: pick(options.dataDir, "TOOLERY_DATA_DIR", ".local"),
    toolsDir: pick(options.toolsDir, "TOOLERY_TOOLS_DIR", "my-tools"),
  };
}
