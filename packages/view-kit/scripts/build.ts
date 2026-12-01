/**
 * Bundles the core views (core/markdown, core/diff-review) into
 * dist/views/<name>/ with the CLI's buildView, and fails when anything in the
 * output refers to the network.
 *
 * Usage: node scripts/build.ts [outdir]
 */

import { buildView, checkNoNetwork, type ViewBuildReport } from "@toolery/cli";
import { rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The core views, by the name a manifest uses after "core/". */
export const VIEWS = ["markdown", "diff-review"] as const;

/** Builds every core view into `<outdir>/<name>/`, replacing what was there. */
export async function buildCoreViews(outdir = join(PACKAGE_DIR, "dist", "views")): Promise<ViewBuildReport[]> {
  rmSync(outdir, { recursive: true, force: true });
  const reports: ViewBuildReport[] = [];
  for (const view of VIEWS) reports.push(await buildView(join(PACKAGE_DIR, "views", view), join(outdir, view)));
  return reports;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outdir = process.argv[2] ? resolve(process.argv[2]) : join(PACKAGE_DIR, "dist", "views");
  const reports = await buildCoreViews(outdir);
  for (const [index, report] of reports.entries()) {
    console.log(`core/${VIEWS[index]} → ${report.outDir}`);
    for (const file of report.files) console.log(`${String(file.bytes).padStart(9)}  ${file.path}`);
    const packages = Object.entries(report.packages).sort((a, b) => b[1] - a[1]);
    console.log(`  JavaScript per package: ${packages.map(([name, bytes]) => `${name} ${bytes}`).join(", ")}`);
  }
  const problems = checkNoNetwork(outdir);
  if (problems.length > 0) {
    console.error(`\nNetwork addresses found in the output:\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log("\nNo network addresses in the output.");
}
