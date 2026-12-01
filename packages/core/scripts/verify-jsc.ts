/**
 * Runs the end-to-end scenarios of test/jsc/harness.js against the bundled
 * core in every real JavaScriptCore shell it can find: $JSC, /usr/bin/jsc
 * (WebKitGTK on Linux) and the jsc that macOS ships inside
 * JavaScriptCore.framework. Builds dist/core.js and the repository's tools
 * (with `buildTool`, into dist/verify/tools) first.
 *
 * Usage: node scripts/verify-jsc.ts [--jsc <path>]... [--verbose]
 * Exit code: 0 when every shell passed or none was found, 1 otherwise.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGE_DIR, buildCore } from "./build.ts";
import { fixtureScript } from "./fixture.ts";

export const MACOS_JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc";

export interface HarnessResult {
  scenario: string;
  name: string;
  ok: boolean;
  detail?: string;
  info?: unknown;
}

export interface ShellRun {
  jsc: string;
  results: HarnessResult[];
  summary: { checks: number; failed: number; drainMicrotasks: boolean } | null;
  /** Lines that were neither results nor the summary (crashes, uncaught exceptions). */
  other: string[];
  status: number | null;
}

/** Shells to try, in order, without duplicates; only those that exist. */
export function findShells(explicit: string[] = []): string[] {
  const candidates = [...explicit, process.env.JSC ?? "", "/usr/bin/jsc", MACOS_JSC].filter((p) => p !== "");
  return [...new Set(candidates)].filter((p) => existsSync(p));
}

/** Parses the output of test/jsc/run-jsc.js. */
export function parseOutput(output: string): Pick<ShellRun, "results" | "summary" | "other"> {
  const results: HarnessResult[] = [];
  let summary: ShellRun["summary"] = null;
  const other: string[] = [];
  for (const line of output.split("\n")) {
    if (line.startsWith("RESULT ")) results.push(JSON.parse(line.slice(7)) as HarnessResult);
    else if (line.startsWith("SUMMARY ")) summary = JSON.parse(line.slice(8)) as ShellRun["summary"];
    else if (line.trim() !== "") other.push(line);
  }
  return { results, summary, other };
}

/** Builds the core and runs the harness in `jsc`. */
export function runShell(jsc: string, coreFile: string, fixtureFile: string): ShellRun {
  const harness = join(PACKAGE_DIR, "test", "jsc", "harness.js");
  const driver = join(PACKAGE_DIR, "test", "jsc", "run-jsc.js");
  const child = spawnSync(jsc, [fixtureFile, coreFile, harness, driver], { encoding: "utf8", timeout: 120_000 });
  const output = `${child.stdout ?? ""}${child.stderr ?? ""}${child.error ? `\n${child.error.message}` : ""}`;
  return { jsc, status: child.status, ...parseOutput(output) };
}

function format(run: ShellRun, verbose: boolean): string {
  const lines = [`== ${run.jsc}`];
  for (const result of run.results) {
    if (result.info !== undefined) {
      if (verbose) lines.push(`   info  ${result.scenario} | ${result.name}: ${JSON.stringify(result.info)}`);
      continue;
    }
    if (!result.ok) lines.push(`   FAIL  ${result.scenario} | ${result.name}${result.detail ? `\n         ${result.detail}` : ""}`);
    else if (verbose) lines.push(`   ok    ${result.scenario} | ${result.name}`);
  }
  for (const line of run.other) lines.push(`   !!    ${line}`);
  const checks = run.results.filter((r) => r.info === undefined);
  const failed = checks.filter((r) => !r.ok).length;
  const complete = run.summary !== null;
  lines.push(`   ${failed === 0 && complete ? "PASS" : "FAIL"}: ${checks.length - failed}/${checks.length} checks passed${complete ? "" : " (the run did not finish)"}`);
  return lines.join("\n");
}

export function passed(run: ShellRun): boolean {
  return run.summary !== null && run.summary.failed === 0 && run.other.length === 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const verbose = args.includes("--verbose");
  const explicit: string[] = [];
  args.forEach((arg, i) => {
    if (arg === "--jsc" && args[i + 1]) explicit.push(args[i + 1]!);
  });
  const shells = findShells(explicit);
  if (shells.length === 0) {
    console.log(`No JavaScriptCore shell found (looked at $JSC, /usr/bin/jsc and ${MACOS_JSC}); skipped.`);
    console.log("On Debian/Ubuntu: apt install libjavascriptcoregtk-bin. On macOS the system shell is always present.");
  } else {
    const report = await buildCore();
    const outDir = join(PACKAGE_DIR, "dist", "verify");
    mkdirSync(outDir, { recursive: true });
    const fixtureFile = join(outDir, "fixture.js");
    writeFileSync(fixtureFile, await fixtureScript(join(outDir, "tools")));
    let ok = true;
    for (const jsc of shells) {
      const run = runShell(jsc, report.outFile, fixtureFile);
      console.log(format(run, verbose));
      ok &&= passed(run);
    }
    process.exitCode = ok ? 0 : 1;
  }
}
