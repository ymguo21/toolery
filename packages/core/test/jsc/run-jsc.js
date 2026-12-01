/*
 * Driver for the `jsc` shell: runs every scenario of harness.js and prints
 * one "RESULT <json>" line per check, then "SUMMARY <json>".
 * Run as: jsc fixture.js dist/core.js harness.js run-jsc.js
 * (scripts/verify-jsc.ts does that and formats the output).
 */
(function () {
  "use strict";
  const harness = globalThis.tooleryHarness;
  const drain = typeof drainMicrotasks === "function" ? drainMicrotasks : () => {};
  for (const scenario of harness.scenarios) {
    scenario.setup();
    let guard = 0;
    do {
      drain();
      guard += 1;
    } while (harness.tick() && guard < 200000);
    drain();
    scenario.check();
  }
  let failed = 0;
  for (const result of harness.results) {
    if (!result.ok) failed += 1;
    print(`RESULT ${JSON.stringify(result)}`);
  }
  print(`SUMMARY ${JSON.stringify({ checks: harness.results.length, failed, drainMicrotasks: typeof drainMicrotasks === "function" })}`);
})();
