/**
 * Starts the development host: `npm run dev` in the repository root.
 *
 * Options: --port <n> (default 5317, 0 picks a free port), --data-dir <path>
 * (default <repo>/.local), --tools-dir <path> (default <repo>/my-tools).
 * Environment: TOOLERY_PORT, TOOLERY_DATA_DIR, TOOLERY_TOOLS_DIR,
 * TOOLERY_KEY_<PROVIDER> for keys.
 */

import { DevHost } from "./host.ts";
import { devPaths } from "./paths.ts";
import { DevServer } from "./server.ts";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const paths = devPaths({
    env: process.env,
    ...(option("data-dir") ? { dataDir: option("data-dir")! } : {}),
    ...(option("tools-dir") ? { toolsDir: option("tools-dir")! } : {}),
  });
  const host = new DevHost({ paths, env: process.env, echoLogs: "info" });
  const server = new DevServer(host);
  const port = Number(option("port") ?? process.env.TOOLERY_PORT ?? 5317);
  const url = await server.listen(port);

  const found = await host.discover();
  const views = host.coreViews();
  process.stdout.write(`\ntoolery development host: ${url}\n`);
  process.stdout.write(`  your tools: ${paths.toolsDir}\n`);
  process.stdout.write(`  data directory: ${paths.dataDir}\n`);
  process.stdout.write(`  built tools: ${host.loader.buildDir}\n`);
  process.stdout.write(`  tools: ${found.tools.map((m) => `${m.id} (${m.source})`).join(", ") || "none"}\n`);
  if (found.problems.length > 0) process.stdout.write(`  ${found.problems.length} manifest problem(s); see the page\n`);
  for (const entry of found.tools) {
    const location = host.viewLocation(entry);
    if (location.problem) process.stdout.write(`  warning: ${location.problem}\n`);
  }
  process.stdout.write(`  core views: ${[...views.keys()].join(", ") || "none (run npm run build:views)"}\n`);
  const fake = host.fakeReason();
  if (fake) process.stdout.write(`  AI: fake (${fake === "switch" ? "turned on in settings" : "no provider has a key"})\n`);
  process.stdout.write("\n");

  const stop = (): void => {
    void server.close().then(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exit(1);
});
