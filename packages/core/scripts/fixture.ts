/**
 * The in-memory files the JS harness (test/jsc/harness.js) serves from its
 * fake native host: the repository's tools as `toolery build` makes them,
 * and the hand-written tool in test/jsc/fixture.
 */

import { buildTool } from "@toolery/cli";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { PACKAGE_DIR, REPO_ROOT } from "./build.ts";

export interface HarnessFixture {
  /** The built tools, in order; the harness gives each the folder handle "bundled/<id>". */
  tools: { id: string; file: string; text: string }[];
  /** Folder handle to (path relative to the folder, with "/") to text. */
  files: { [folder: string]: { [path: string]: string } };
}

function readTree(dir: string, skip: (path: string) => boolean = () => false): { [path: string]: string } {
  const files: { [path: string]: string } = {};
  const walk = (current: string): void => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name);
      const rel = relative(dir, full).split(sep).join("/");
      if (skip(rel)) continue;
      if (statSync(full).isDirectory()) walk(full);
      else files[rel] = readFileSync(full, "utf8");
    }
  };
  walk(dir);
  return files;
}

/** The folders under `<repo>/tools` that hold a tool.json, sorted. */
export function repositoryTools(): string[] {
  const root = join(REPO_ROOT, "tools");
  return readdirSync(root)
    .sort()
    .map((name) => join(root, name))
    .filter((dir) => statSync(dir).isDirectory() && existsSync(join(dir, "tool.json")));
}

/**
 * Builds the repository's tools into `buildDir` with `buildTool` and reads
 * what the core reads from them (their views are the host's business).
 */
export async function harnessFixture(buildDir: string): Promise<HarnessFixture> {
  const fixture: HarnessFixture = { tools: [], files: {} };
  for (const dir of repositoryTools()) {
    const report = await buildTool(dir, { out: buildDir });
    const files = readTree(report.outDir, (rel) => /^view(\/|$)/.test(rel));
    fixture.files[`bundled/${report.id}`] = files;
    fixture.tools.push({ id: report.id, file: `Tools/${report.id}/tool.json`, text: files["tool.json"]! });
  }
  fixture.files["user/tools/echo"] = readTree(join(PACKAGE_DIR, "test", "jsc", "fixture", "tools", "echo"));
  return fixture;
}

/** The fixture as a classic script that defines `FIXTURE`. */
export async function fixtureScript(buildDir: string): Promise<string> {
  return `var FIXTURE = ${JSON.stringify(await harnessFixture(buildDir))};\n`;
}
