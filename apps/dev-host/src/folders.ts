/**
 * Folder handles, file reads confined to a folder, and the evaluation of step
 * scripts in Node.
 *
 * A FolderHandle is an opaque name ("bundled:translate", "user:my-tool")
 * registered here with the built folder it stands for. Nothing outside a
 * registered directory can be read through it: paths are checked before and
 * after symbolic links are resolved.
 */

import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import vm from "node:vm";
import { TooleryError, type FolderHandle } from "@toolery/protocol";

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

function denied(message: string): TooleryError {
  return new TooleryError({ code: "permission_denied", message });
}

export class FolderRegistry {
  private readonly dirs = new Map<FolderHandle, string>();

  /** Registers (or re-registers) a handle. */
  register(handle: FolderHandle, dir: string): FolderHandle {
    this.dirs.set(handle, resolve(dir));
    return handle;
  }

  has(handle: FolderHandle): boolean {
    return this.dirs.has(handle);
  }

  dir(handle: FolderHandle): string {
    const dir = this.dirs.get(handle);
    if (dir === undefined) throw new TooleryError({ code: "not_configured", message: `Unknown folder "${handle}"` });
    return dir;
  }

  /**
   * The real path of `relativePath` inside the folder. Refuses absolute
   * paths, paths that climb out with "..", and symbolic links that point
   * outside the folder ("permission_denied"). A missing file is "step_failed".
   */
  async resolveFile(handle: FolderHandle, relativePath: string): Promise<string> {
    const root = this.dir(handle);
    if (typeof relativePath !== "string" || relativePath === "" || relativePath.includes("\0")) {
      throw denied(`Invalid path ${JSON.stringify(relativePath)}`);
    }
    if (isAbsolute(relativePath) || /^[A-Za-z]:[\\/]/.test(relativePath) || relativePath.startsWith("\\")) {
      throw denied(`"${relativePath}" is absolute; only paths inside the tool folder are allowed`);
    }
    const target = resolve(root, relativePath);
    if (!inside(root, target)) throw denied(`"${relativePath}" leaves the folder`);
    let realRoot: string;
    let realTarget: string;
    try {
      realRoot = await realpath(root);
      realTarget = await realpath(target);
    } catch {
      throw new TooleryError({ code: "step_failed", message: `File not found: "${relativePath}" in ${handle}` });
    }
    if (!inside(realRoot, realTarget)) throw denied(`"${relativePath}" leaves the folder through a symbolic link`);
    const info = await stat(realTarget);
    if (!info.isFile()) throw new TooleryError({ code: "step_failed", message: `"${relativePath}" in ${handle} is not a file` });
    return realTarget;
  }

  async readText(handle: FolderHandle, relativePath: string): Promise<string> {
    const file = await this.resolveFile(handle, relativePath);
    return readFile(file, "utf8");
  }
}

/** Globals a step must not rely on: they do not exist in JavaScriptCore, where steps run in the macOS app. */
export const HIDDEN_GLOBALS = [
  "process",
  "Buffer",
  "global",
  "require",
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "setImmediate",
  "clearImmediate",
  "TextEncoder",
  "TextDecoder",
  "AbortController",
  "AbortSignal",
  "URL",
  "URLSearchParams",
  "console",
] as const;

/**
 * Evaluates the function expression of a step script (see `StepLoader` in
 * @toolery/core) in Node's realm, with every name in HIDDEN_GLOBALS shadowed
 * so that steps written against platform APIs fail here as they would in the
 * app. This is not a sandbox: `globalThis.*` still reaches them.
 */
export function evaluateStepSource(source: string, sourceUrl: string): unknown {
  const wrapper = `(function (${HIDDEN_GLOBALS.join(", ")}) { return ${source}; })`;
  return (new vm.Script(wrapper, { filename: sourceUrl }).runInThisContext() as () => unknown)();
}
