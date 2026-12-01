/**
 * The `toolery` command (src/main.ts runs it):
 *
 *   toolery new <id> [--dir <parent>]          scaffold a tool in <parent>/<id>/ (default: the current folder)
 *   toolery check <tool-dir>                   validate tool.json and the files it names
 *   toolery build <tool-dir>... [--out <dir>]  write each installable folder to <dir>/<id>/
 *                                              (default: <tool-dir>/dist/<id>/)
 */

import { join, relative, resolve } from "node:path";
import { buildTool } from "./build.ts";
import { checkTool } from "./check.ts";
import { newTool } from "./new.ts";

export const USAGE = `Usage:
  toolery new <id> [--dir <parent>]
  toolery check <tool-dir>
  toolery build <tool-dir>... [--out <dir>]`;

export interface Output {
  out(line: string): void;
  err(line: string): void;
}

const CONSOLE: Output = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
};

interface Parsed {
  command: string | undefined;
  args: string[];
  options: { [name: string]: string };
}

function parse(argv: string[], known: readonly string[]): Parsed {
  const [command, ...rest] = argv;
  const args: string[] = [];
  const options: { [name: string]: string } = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!;
    if (!arg.startsWith("--")) {
      args.push(arg);
      continue;
    }
    const name = arg.slice(2);
    const value = rest[i + 1];
    if (!known.includes(name)) throw new Error(`Unknown option ${arg}`);
    if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value`);
    options[name] = value;
    i += 1;
  }
  return { command, args, options };
}

function shown(path: string): string {
  const rel = relative(process.cwd(), path);
  return rel === "" ? "." : rel.startsWith("..") ? path : rel;
}

/** Runs one command; resolves with the exit code (0 success, 1 failure, 2 usage error). */
export async function main(argv: string[], output: Output = CONSOLE): Promise<number> {
  let parsed: Parsed;
  try {
    parsed = parse(argv, ["dir", "out"]);
  } catch (error) {
    output.err(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  const { command, args, options } = parsed;
  const usage = (): number => {
    output.err(USAGE);
    return 2;
  };
  try {
    switch (command) {
      case "new": {
        if (args.length !== 1 || options.out !== undefined) return usage();
        const dir = newTool(args[0]!, options.dir ?? process.cwd());
        output.out(`Created ${shown(dir)}`);
        output.out("Next:");
        output.out(`  1. Write what the tool should do in ${shown(join(dir, "prompts", "system.md"))}`);
        output.out(`  2. Check the folder: npm run toolery -- check ${shown(dir)}`);
        return 0;
      }
      case "check": {
        if (args.length !== 1 || Object.keys(options).length > 0) return usage();
        const problems = checkTool(args[0]!);
        for (const problem of problems) output.err(problem);
        if (problems.length === 0) output.out(`${shown(resolve(args[0]!))}: no problems`);
        return problems.length === 0 ? 0 : 1;
      }
      case "build": {
        if (args.length === 0 || options.dir !== undefined) return usage();
        for (const dir of args) {
          const report = await buildTool(dir, options.out !== undefined ? { out: options.out } : {});
          output.out(`Built ${report.id} → ${shown(report.outDir)}`);
        }
        return 0;
      }
      case "help":
      case "--help":
      case undefined:
        output.out(USAGE);
        return command === undefined ? 2 : 0;
      default:
        output.err(`Unknown command "${command}"`);
        return usage();
    }
  } catch (error) {
    output.err(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
