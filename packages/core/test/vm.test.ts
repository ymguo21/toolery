/**
 * The bundled core in a Node `vm` context that has nothing but the
 * ECMAScript built-ins (no console, timers, TextDecoder, URL, process …),
 * driven through the same scenarios the real JavaScriptCore shells run
 * (test/jsc/harness.js). Catches platform API use on machines without `jsc`.
 *
 * The real shells run too when present: /usr/bin/jsc on Linux, the system
 * jsc on macOS (see scripts/verify-jsc.ts).
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runInContext, createContext } from "node:vm";
import { beforeAll, describe, expect, it } from "vitest";
import { PACKAGE_DIR, buildCore, type CoreBuildReport } from "../scripts/build.ts";
import { fixtureScript } from "../scripts/fixture.ts";
import { findShells, passed, runShell, type HarnessResult } from "../scripts/verify-jsc.ts";

const OUT_DIR = join(PACKAGE_DIR, "dist", "test-build");

interface Harness {
  scenarios: { name: string; setup(): void; check(): void }[];
  tick(): boolean;
  results: HarnessResult[];
}

let report: CoreBuildReport;
let fixture: string;

beforeAll(async () => {
  report = await buildCore({ outDir: OUT_DIR });
  fixture = await fixtureScript(join(OUT_DIR, "tools"));
});

/** Waits until every queued promise job has run (the vm context shares the main microtask queue). */
const drain = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A context with only the ECMAScript built-ins. V8 adds its own `console` to every context; it is removed. */
function bareContext(): object {
  const context = createContext({});
  runInContext("delete globalThis.console", context);
  return context;
}

async function runHarnessInVm(): Promise<{ results: HarnessResult[]; globals: { [name: string]: string } }> {
  const context = bareContext();
  runInContext(fixture, context, { filename: "fixture.js" });
  runInContext(readFileSync(report.outFile, "utf8"), context, { filename: "core.js" });
  runInContext(readFileSync(join(PACKAGE_DIR, "test", "jsc", "harness.js"), "utf8"), context, { filename: "harness.js" });
  const harness = runInContext("tooleryHarness", context) as Harness;
  for (const scenario of harness.scenarios) {
    scenario.setup();
    do await drain();
    while (harness.tick());
    await drain();
    scenario.check();
  }
  const globals = runInContext(
    `({ console: typeof console, setTimeout: typeof setTimeout, TextDecoder: typeof TextDecoder, URL: typeof URL, structuredClone: typeof structuredClone, process: typeof process, queueMicrotask: typeof queueMicrotask })`,
    context,
  ) as { [name: string]: string };
  return { results: harness.results, globals };
}

describe("the bundle", () => {
  it("is a classic script that defines tooleryCore and nothing else", () => {
    const code = readFileSync(report.outFile, "utf8");
    expect(code).not.toMatch(/^\s*(import|export)\s/m);
    const context = bareContext();
    const before = new Set(runInContext("Object.getOwnPropertyNames(globalThis)", context) as string[]);
    runInContext(code, context);
    const after = (runInContext("Object.getOwnPropertyNames(globalThis)", context) as string[]).filter((name) => !before.has(name));
    expect(after).toEqual(["tooleryCore"]);
    const descriptor = runInContext("Object.getOwnPropertyDescriptor(globalThis, 'tooleryCore')", context) as PropertyDescriptor;
    expect([descriptor.writable, descriptor.configurable]).toEqual([false, false]);
  });

  it("does not call platform functions the step engine lacks", () => {
    const code = readFileSync(report.outFile, "utf8");
    // Member calls such as `timers.setTimeout(` are the host's own timers and fine.
    for (const pattern of [/(?<![.\w])setTimeout\(/, /new TextDecoder/, /new URL\(/, /(?<![.\w])structuredClone\(/, /(?<![.\w])console\./, /(?<![.\w])process\./, /(?<![.\w])fetch\(/]) {
      expect(code).not.toMatch(pattern);
    }
  });

  it("records what it was built from", () => {
    const info = JSON.parse(readFileSync(report.infoFile, "utf8")) as { target: string[]; sha256: string };
    expect(info.target).toEqual(["es2022", "safari16"]);
    expect(info.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("holds no tool code", () => {
    const code = readFileSync(report.outFile, "utf8");
    for (const name of ["formula-latex/", "translate/", "build-prompt", "clean-latex"]) expect(code).not.toContain(name);
  });
});

describe("end-to-end scenarios in a context without platform globals", () => {
  it("pass", async () => {
    const { results, globals } = await runHarnessInVm();
    expect(globals).toEqual({
      console: "undefined",
      setTimeout: "undefined",
      TextDecoder: "undefined",
      URL: "undefined",
      structuredClone: "undefined",
      process: "undefined",
      queueMicrotask: "undefined",
    });
    const failures = results.filter((r) => !r.ok).map((r) => `${r.scenario} | ${r.name}: ${r.detail}`);
    expect(failures).toEqual([]);
    const scenarios = new Set(results.map((r) => r.scenario));
    expect(scenarios.size).toBe(9);
    expect(results.filter((r) => r.info === undefined).length).toBeGreaterThan(80);
  }, 60_000);
});

const shells = findShells();

describe.skipIf(shells.length === 0)("end-to-end scenarios in real JavaScriptCore shells", () => {
  for (const jsc of shells) {
    it(`pass in ${jsc}`, () => {
      const fixtureFile = join(OUT_DIR, "fixture.js");
      writeFileSync(fixtureFile, fixture);
      const run = runShell(jsc, report.outFile, fixtureFile);
      const failures = run.results.filter((r) => !r.ok).map((r) => `${r.scenario} | ${r.name}: ${r.detail}`);
      expect([...failures, ...run.other]).toEqual([]);
      expect(passed(run)).toBe(true);
    }, 120_000);
  }
});
