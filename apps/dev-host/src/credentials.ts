/**
 * API keys. They live only in the Node process: read from
 * `<data>/credentials.json` (written with mode 0600) or from environment
 * variables, and never returned by any endpoint.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { TooleryError } from "@toolery/protocol";

/** `TOOLERY_KEY_<PROVIDER ID>`, upper case, other characters as "_": "my-proxy" → TOOLERY_KEY_MY_PROXY. */
export function envVarFor(providerId: string): string {
  return `TOOLERY_KEY_${providerId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

export type CredentialSource = "env" | "file";

export class CredentialStore {
  private file: { [providerId: string]: string } = {};

  constructor(
    private readonly path: string,
    private readonly env: NodeJS.ProcessEnv = {},
    private readonly onProblem: (message: string) => void = () => {},
  ) {
    this.reload();
  }

  /** Re-reads the file. A malformed file is reported and treated as empty. */
  reload(): void {
    this.file = {};
    if (!existsSync(this.path)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8")) as unknown;
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not a JSON object");
      for (const [id, key] of Object.entries(parsed)) if (typeof key === "string" && key !== "") this.file[id] = key;
    } catch (error) {
      this.onProblem(`credentials.json is unreadable (${error instanceof Error ? error.message : String(error)}); ignoring it`);
    }
  }

  /** The key for a provider; the environment variable wins over the file. */
  get(providerId: string): string | undefined {
    const fromEnv = this.env[envVarFor(providerId)];
    if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
    return this.file[providerId];
  }

  has(providerId: string): boolean {
    return this.get(providerId) !== undefined;
  }

  source(providerId: string): CredentialSource | null {
    const fromEnv = this.env[envVarFor(providerId)];
    if (fromEnv !== undefined && fromEnv !== "") return "env";
    return this.file[providerId] !== undefined ? "file" : null;
  }

  /** Stores or (with null or "") removes a key in the file. */
  set(providerId: string, key: string | null): void {
    if (typeof providerId !== "string" || providerId.trim() === "") {
      throw new TooleryError({ code: "bad_request", message: "A provider id is required" });
    }
    if (key === null || key.trim() === "") delete this.file[providerId];
    else this.file[providerId] = key.trim();
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, `${JSON.stringify(this.file, null, 2)}\n`, { mode: 0o600 });
    try {
      chmodSync(this.path, 0o600);
    } catch {
      // Not supported on every file system.
    }
  }

  /** Every key currently known, for redaction. */
  secrets(): string[] {
    const values = new Set<string>(Object.values(this.file));
    for (const [name, value] of Object.entries(this.env)) {
      if (name.startsWith("TOOLERY_KEY_") && value) values.add(value);
    }
    return [...values];
  }

  /** Which providers have a key and where it comes from. Never the key itself. */
  status(providerIds: readonly string[]): { [providerId: string]: CredentialSource | null } {
    const out: { [providerId: string]: CredentialSource | null } = {};
    for (const id of new Set([...providerIds, ...Object.keys(this.file)])) out[id] = this.source(id);
    return out;
  }
}
