/**
 * The build functions of the tool format:
 *
 *   buildStep       a step file → a step script
 *   buildView       a view folder (index.html, main.ts, style.css) → a bundled page
 *   checkNoNetwork  the network addresses in built view files
 *   buildTool       a tool's source folder → its installable folder
 *
 * They are the only implementation: `toolery build`, view-kit's build of the
 * core views, the development host and the macOS app's resource script all
 * call them.
 */

import * as esbuild from "esbuild";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { inside, isTypeScript, outputOf, readManifest, sourceOf, toolFiles } from "./tool-files.ts";

/**
 * Syntax level of step scripts and of core.js: ES2022, which every engine the
 * core runs in understands (the app's JavaScriptCore, Node's `vm` in the
 * development host, the jsc shell of the JavaScriptCore check).
 */
export const STEP_TARGET = ["es2022"];

/** Syntax level of view bundles: the WKWebView of macOS 26. */
export const VIEW_TARGET = ["safari26"];

function describe(error: unknown): string {
  const failure = error as { errors?: esbuild.Message[] };
  if (failure.errors?.length) {
    return failure.errors.map((m) => `${m.location ? `${m.location.file}:${m.location.line}: ` : ""}${m.text}`).join("\n");
  }
  return error instanceof Error ? error.message : String(error);
}

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

// ───────────────────────────── steps ─────────────────────────────

/**
 * Compiles a step file (TypeScript or JavaScript) into a step script: the
 * body of a CommonJS module whose default export is the step definition.
 * Everything the file imports is bundled in, except "@toolery/protocol",
 * which the host supplies through `require` so that `TooleryError` is the
 * host's own class. Paths in the script (esbuild's file comments) are
 * relative to the step's folder, so it carries none of the build machine.
 * Writes `outFile` when given and returns the script. Throws when the file
 * does not build.
 */
export async function buildStep(entry: string, outFile?: string): Promise<string> {
  const file = resolve(entry);
  let result: esbuild.BuildResult<{ write: false }>;
  try {
    result = await esbuild.build({
      entryPoints: [file],
      absWorkingDir: dirname(file),
      bundle: true,
      format: "cjs",
      platform: "neutral",
      mainFields: ["module", "main"],
      target: STEP_TARGET,
      external: ["@toolery/protocol"],
      charset: "utf8",
      legalComments: "none",
      logLevel: "silent",
      write: false,
    });
  } catch (error) {
    throw new Error(`Could not build the step ${entry}:\n${describe(error)}`);
  }
  const text = result.outputFiles[0]?.text ?? "";
  if (outFile) {
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, text);
  }
  return text;
}

// ───────────────────────────── views ─────────────────────────────

/** KaTeX lists woff2, woff and ttf for every face; WebKit only needs woff2. */
const woff2Only: esbuild.Plugin = {
  name: "katex-woff2-only",
  setup(build) {
    build.onLoad({ filter: /katex(\.min)?\.css$/ }, (args) => {
      const css = readFileSync(args.path, "utf8").replace(/,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\("(?:woff|truetype)"\)/g, "");
      return { contents: css, loader: "css" };
    });
  },
};

/** The npm package an esbuild input belongs to: its name and folder. Null for files outside node_modules. */
function packageOf(input: string, workingDir: string): { name: string; dir: string } | null {
  const match = /^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(input);
  return match ? { name: match[2]!, dir: resolve(workingDir, match[1]!) } : null;
}

/** The license files of `packages`, one after the other. */
function licenses(packages: Map<string, string>): string {
  return [...packages]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, dir]) => {
      const file = readdirSync(dir).find((f) => /^licen[sc]e/i.test(f));
      const text = file ? readFileSync(join(dir, file), "utf8").trim() : "(license file not found)";
      return `${name}\n${"=".repeat(name.length)}\n${text}\n`;
    })
    .join("\n");
}

export interface ViewBuildReport {
  outDir: string;
  /** Every file in `outDir` after the build, relative to it, with its size. */
  files: { path: string; bytes: number }[];
  /** The npm packages bundled into main.js and the bytes each contributes to it. */
  packages: { [name: string]: number };
}

/**
 * Bundles a view folder into `outDir`:
 *
 *   main.ts      → main.js, one classic script (no modules, no eval)
 *   style.css    → style.css with everything it imports, when present; the
 *                  fonts it refers to go to fonts/ (KaTeX: woff2 only)
 *   index.html   copied as it is
 *   THIRD_PARTY_LICENSES.txt, the license of every npm package bundled in
 *
 * Other files already in `outDir` are left alone. Throws when the view does
 * not build.
 */
export async function buildView(sourceDir: string, outDir: string): Promise<ViewBuildReport> {
  const source = resolve(sourceDir);
  const out = resolve(outDir);
  const entryPoints: { [name: string]: string } = { main: join(source, "main.ts") };
  if (existsSync(join(source, "style.css"))) entryPoints.style = join(source, "style.css");
  mkdirSync(out, { recursive: true });
  let result: esbuild.BuildResult<{ metafile: true }>;
  try {
    result = await esbuild.build({
      entryPoints,
      outdir: out,
      absWorkingDir: source,
      bundle: true,
      minify: true,
      format: "iife",
      target: VIEW_TARGET,
      platform: "browser",
      legalComments: "none",
      loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" },
      assetNames: "fonts/[name]-[hash]",
      plugins: [woff2Only],
      metafile: true,
      logLevel: "silent",
    });
  } catch (error) {
    throw new Error(`Could not build the view ${source}:\n${describe(error)}`);
  }
  copyFileSync(join(source, "index.html"), join(out, "index.html"));

  const bundled = new Map<string, string>();
  for (const input of Object.keys(result.metafile.inputs)) {
    const found = packageOf(input, source);
    if (found) bundled.set(found.name, found.dir);
  }
  if (bundled.size > 0) writeFileSync(join(out, "THIRD_PARTY_LICENSES.txt"), licenses(bundled));

  const packages: { [name: string]: number } = {};
  const script = Object.entries(result.metafile.outputs).find(([file]) => file.endsWith("main.js"));
  for (const [input, info] of Object.entries(script?.[1].inputs ?? {})) {
    const found = packageOf(input, source);
    if (found) packages[found.name] = (packages[found.name] ?? 0) + info.bytesInOutput;
  }
  const files = listFiles(out).map((path) => ({ path: relative(out, path), bytes: statSync(path).size }));
  return { outDir: out, files, packages };
}

/**
 * XML namespace identifiers that look like URLs but are never fetched.
 * Any other absolute or protocol-relative URL in the output is a failure.
 */
const NAMESPACES = new Set([
  "http://www.w3.org/1998/Math/MathML",
  "http://www.w3.org/2000/svg",
  "http://www.w3.org/1999/xhtml",
  "http://www.w3.org/1999/xlink",
  "http://www.w3.org/XML/1998/namespace",
]);

/**
 * URL-shaped strings in dependencies that are never requested:
 * highlight.js prints these documentation links in console warnings, and
 * markdown-it's linkify code builds `http://…` strings from text (linkify is off).
 */
const KNOWN_STRINGS = new Set([
  "https://github.com/highlightjs/highlight.js/issues/2277",
  "https://github.com/highlightjs/highlight.js/wiki/security",
]);
const TEMPLATE_PREFIX = /^https?:\/\/\$\{/;

/** Every network address in the .html, .js and .css files under `dir` (empty when there is none). */
export function checkNoNetwork(dir: string): string[] {
  const problems: string[] = [];
  for (const path of listFiles(dir)) {
    if (!/\.(html|js|css)$/.test(path)) continue;
    const text = readFileSync(path, "utf8");
    const name = relative(dir, path);
    for (const match of text.matchAll(/\b(?:https?|wss?|ftp):\/\/[^\s"'`)<>\\]*/gi)) {
      const url = match[0].replace(/[.,;]+$/, "");
      if (!NAMESPACES.has(url) && !KNOWN_STRINGS.has(url) && !TEMPLATE_PREFIX.test(url)) problems.push(`${name}: ${url}`);
    }
    if (path.endsWith(".css")) {
      for (const match of text.matchAll(/url\(\s*["']?([^"')]+)/g)) {
        if (/^(?:[a-z]+:|\/\/)/i.test(match[1]!) && !match[1]!.startsWith("data:")) problems.push(`${name}: url(${match[1]})`);
      }
      for (const match of text.matchAll(/@import\s+(?:url\()?["']?([^"');]+)/g)) problems.push(`${name}: @import ${match[1]}`);
    }
    if (path.endsWith(".html")) {
      for (const match of text.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)/gi)) {
        if (/^(?:[a-z]+:|\/\/)/i.test(match[1]!)) problems.push(`${name}: ${match[1]}`);
      }
    }
  }
  return problems;
}

// ───────────────────────────── tools ─────────────────────────────

const SKIPPED_DIRS = new Set(["dist", "node_modules", "test"]);
const SKIPPED_FILES = /^(?:package(?:-lock)?\.json|tsconfig(?:\..+)?\.json|vitest\.config\.[cm]?[jt]s)$/;

/**
 * Copies the files a tool reads at run time: everything except sources
 * (TypeScript), tests, package and configuration files, dist, node_modules,
 * dot files and symbolic links.
 */
function copyDataFiles(from: string, to: string): void {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const source = join(from, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) copyDataFiles(source, join(to, entry.name));
    } else if (entry.isFile() && !isTypeScript(entry.name) && !SKIPPED_FILES.test(entry.name)) {
      mkdirSync(to, { recursive: true });
      copyFileSync(source, join(to, entry.name));
    }
  }
}

export interface ToolBuildReport {
  id: string;
  /** The installable folder. */
  outDir: string;
  /** Step scripts compiled from TypeScript, relative to `outDir`. */
  steps: string[];
  /** The tool's own view, when it was bundled from main.ts. */
  view: ViewBuildReport | null;
}

export interface BuildToolOptions {
  /** The folder that receives `<id>/`. Default: the tool's own dist/ folder. */
  out?: string;
}

/**
 * Writes the installable folder of the tool in `toolDir` to `<out>/<id>/`,
 * replacing what was there:
 *
 *   - tool.json, byte for byte, and the data files (see copyDataFiles);
 *   - each "./x.js" step the manifest names, compiled from "./x.ts" when that
 *     exists, else copied as it is;
 *   - the tool's own view: its folder is bundled with buildView when it has a
 *     main.ts, else copied as it is; then checked with checkNoNetwork.
 *
 * Throws (and leaves no output) when the manifest is invalid, names a
 * TypeScript file or a file that does not exist, a step or the view does not
 * build, or the view refers to the network.
 */
export async function buildTool(toolDir: string, options: BuildToolOptions = {}): Promise<ToolBuildReport> {
  const dir = resolve(toolDir);
  const manifest = readManifest(dir);
  const outDir = resolve(options.out ?? join(dir, "dist"), manifest.id);
  if (inside(outDir, dir)) throw new Error(`The output folder ${outDir} would replace the tool's own folder; choose another one`);
  if (inside(dir, outDir) && !inside(join(dir, "dist"), outDir)) {
    throw new Error(`The output folder ${outDir} is inside the tool folder; use its dist/ folder or a folder outside it`);
  }
  const files = toolFiles(manifest);
  rmSync(outDir, { recursive: true, force: true });
  try {
    copyDataFiles(dir, outDir);
    const steps: string[] = [];
    for (const use of files.steps) {
      const path = use.slice(2);
      if (isTypeScript(path)) {
        throw new Error(`tool.json names the TypeScript file "${use}"; name the file the build makes from it, "${outputOf(use)}"`);
      }
      if (path.endsWith(".js") && existsSync(join(dir, sourceOf(path)))) {
        await buildStep(join(dir, sourceOf(path)), join(outDir, path));
        steps.push(path);
      } else if (!existsSync(join(dir, path))) {
        throw new Error(`tool.json names "${use}", which does not exist${path.endsWith(".js") ? ` (nor "${sourceOf(use)}" to build it from)` : ""}`);
      }
    }
    let view: ViewBuildReport | null = null;
    if (files.view) {
      const page = files.view.slice(2);
      const viewDir = dirname(page);
      if (existsSync(join(dir, viewDir, "main.ts"))) view = await buildView(join(dir, viewDir), join(outDir, viewDir));
      if (!existsSync(join(outDir, page))) throw new Error(`tool.json names the view "${files.view}", which does not exist`);
      const problems = checkNoNetwork(join(outDir, viewDir));
      if (problems.length > 0) throw new Error(`The view refers to the network, which views may not use:\n${problems.join("\n")}`);
    }
    return { id: manifest.id, outDir, steps, view };
  } catch (error) {
    rmSync(outDir, { recursive: true, force: true });
    throw error;
  }
}
