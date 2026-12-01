#!/usr/bin/env node
/** The `toolery` executable; see cli.ts for the commands. */

import { main } from "./cli.ts";

process.exitCode = await main(process.argv.slice(2));
