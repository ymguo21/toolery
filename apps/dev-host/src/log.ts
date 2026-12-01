/**
 * The host log: a ring buffer the page shows, with every known secret
 * replaced before anything is stored or printed.
 */

import type { Json } from "@toolery/protocol";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogEntry {
  seq: number;
  /** Milliseconds since the epoch. */
  time: number;
  level: LogLevel;
  message: string;
  data?: Json;
}

export const REDACTED = "[redacted]";

/**
 * Replaces every occurrence of a secret in `text`. Secrets shorter than four
 * characters are ignored: they would match ordinary text and protect nothing.
 */
export function redact(text: string, secrets: Iterable<string>): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length < 4) continue;
    out = out.split(secret).join(REDACTED);
  }
  return out;
}

/** Applies {@link redact} to every string inside a JSON value. */
export function redactJson(value: Json, secrets: readonly string[]): Json {
  if (typeof value === "string") return redact(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redactJson(item, secrets));
  if (value !== null && typeof value === "object") {
    const out: { [key: string]: Json } = {};
    for (const [key, item] of Object.entries(value)) out[redact(key, secrets)] = redactJson(item, secrets);
    return out;
  }
  return value;
}

/** Turns anything into JSON for the log; values JSON cannot carry become strings. */
function toJson(value: unknown): Json {
  try {
    const text = JSON.stringify(value, (_key, item: unknown) => {
      if (item instanceof Error) return { name: item.name, message: item.message };
      if (typeof item === "bigint") return item.toString();
      return item;
    });
    return text === undefined ? null : (JSON.parse(text) as Json);
  } catch {
    return String(value);
  }
}

export interface LogBookOptions {
  /** Current secrets; asked on every entry so new credentials are covered at once. */
  secrets: () => readonly string[];
  capacity?: number;
  /** Also print entries at or above this level to stderr. */
  echo?: LogLevel | false;
}

const ORDER: { [level in LogLevel]: number } = { debug: 0, info: 1, warn: 2, error: 3 };

export class LogBook {
  private readonly items: LogEntry[] = [];
  private readonly listeners = new Set<(entry: LogEntry) => void>();
  private seq = 0;

  constructor(private readonly options: LogBookOptions) {}

  add(level: LogLevel, message: string, data?: unknown): LogEntry {
    const secrets = this.options.secrets();
    const entry: LogEntry = { seq: ++this.seq, time: Date.now(), level, message: redact(String(message), secrets) };
    if (data !== undefined) entry.data = redactJson(toJson(data), secrets);
    this.items.push(entry);
    const capacity = this.options.capacity ?? 500;
    if (this.items.length > capacity) this.items.splice(0, this.items.length - capacity);
    const echo = this.options.echo ?? false;
    if (echo !== false && ORDER[level] >= ORDER[echo]) {
      process.stderr.write(`[${level}] ${entry.message}${entry.data === undefined ? "" : ` ${JSON.stringify(entry.data)}`}\n`);
    }
    for (const listener of [...this.listeners]) {
      try {
        listener(entry);
      } catch {
        // A listener must not break logging.
      }
    }
    return entry;
  }

  entries(): LogEntry[] {
    return this.items.slice();
  }

  onEntry(listener: (entry: LogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
