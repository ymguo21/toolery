# @toolery/cli

The `toolery` command, and the build functions of the tool format that every host and build script uses.

## Commands

In this repository, run them as `npm run toolery -- <command>` from the repository folder; paths are relative to it.

```
toolery new <id> [--dir <parent>]          make a tool in <parent>/<id>/ (default: the current folder)
toolery check <tool-dir>                   validate tool.json and the files it names
toolery build <tool-dir>... [--out <dir>]  write each installable folder to <dir>/<id>/
                                           (default: <tool-dir>/dist/<id>/)
```

Exit codes: 0 success, 1 a problem with the tool, 2 wrong usage.

- **`new`** writes the smallest useful tool: `tool.json` with an `icon`, one `core/llm` step, the `core/markdown` view, the actions `copy`, `open-url` and `close`, and `"followUp": { "step": "answer" }` so the user can ask about the answer or ask for a change; `prompts/system.md`, `prompts/user.md` and a README. It needs no build. The id must be lower-case letters, digits and `-`, and the folder must not exist. It prints the folder and the next two steps.
- **`check`** validates `tool.json` with the runtime's validator (every problem, with its path) and checks that every `./` file the manifest names exists: a step as its `.js` file or as the `.ts` file it is built from, the view page. It works on a source folder and on a built one. A manifest that names a `.ts` step is a problem: it must name the `.js` file the app loads.
- **`build`** writes the installable folder, replacing what was there: `tool.json` byte for byte; every data file (everything except TypeScript sources, dot files, symbolic links, `dist`, `node_modules`, `test`, `package.json`, `package-lock.json`, `tsconfig*.json` and `vitest.config.*`); each `./x.js` step compiled from `./x.ts` when that exists; the view bundled when its folder has a `main.ts`. It fails, leaving no output, when the manifest is invalid, a named file is missing, a step or the view does not build, or the view refers to a network address. The output folder may not be the tool folder or lie inside it, except under its `dist/`.

## Public API

```ts
import { buildStep, buildView, buildTool, checkNoNetwork, checkTool, newTool } from "@toolery/cli";
```

| Export | What it does |
|---|---|
| `buildStep(entry, outFile?) → Promise<string>` | Compiles a TypeScript or JavaScript step file into a step script: a CommonJS body with everything it imports bundled in, except `@toolery/protocol`, which the host supplies through `require`. Target `STEP_TARGET` (`es2022`, `safari16`). File names in the script are relative to the step's folder, so a built tool holds no path of the machine that built it. |
| `buildView(sourceDir, outDir) → Promise<ViewBuildReport>` | Bundles a view folder: `main.ts` → `main.js` (one minified classic script, target `VIEW_TARGET`, `safari15`), `style.css` with its imports, fonts into `fonts/` (KaTeX: woff2 only), `index.html` copied, `THIRD_PARTY_LICENSES.txt` from every bundled npm package. Reports the files and the bytes each package contributes. |
| `checkNoNetwork(dir) → string[]` | Every network address in the `.html`, `.js` and `.css` files under `dir`: `http(s)`, `ws(s)` and `ftp` URLs, remote `url(…)` and any `@import` in CSS, remote `src`/`href` in HTML. XML namespace names and a few known strings inside libraries are allowed. |
| `buildTool(toolDir, { out? }) → Promise<ToolBuildReport>` | `toolery build` for one folder. |
| `checkTool(toolDir) → string[]` | `toolery check`; the problems, empty when there are none. |
| `newTool(id, parent) → string`, `scaffold(id)` | `toolery new`, and the files it writes. |
| `readManifest(dir)`, `toolFiles(manifest)` | Read and validate `tool.json`; the `./` files a manifest names. |
| `main(argv, output?) → Promise<number>`, `USAGE` | The command line itself. |

These functions are the only implementation of the build: `toolery build`, view-kit's build of the core views, the development host, the core's JavaScriptCore check and the app's resource script all call them.
