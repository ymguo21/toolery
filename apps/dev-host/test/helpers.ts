import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PipelineInput, PipelineState } from "@toolery/protocol";
import type { PageEvent } from "../src/server.ts";
import type { Run } from "@toolery/runtime";
import { DevHost, type DevHostOptions } from "../src/host.ts";
import { findRepoRoot } from "../src/paths.ts";
import { RecordingChannel, RecordingPage } from "../src/testing.ts";

export const REPO_ROOT = findRepoRoot();

export interface TestHost {
  host: DevHost;
  page: RecordingPage;
  dataDir: string;
  /** Writes a file under the data directory; the user's tools are in its tools/ folder. */
  write(path: string, content: string | object): void;
  cleanup(): void;
}

export function makeHost(options: Partial<DevHostOptions> = {}, settings: object = {}): TestHost {
  const dataDir = mkdtempSync(join(tmpdir(), "dev-host-test-"));
  const write = (path: string, content: string | object): void => {
    const file = join(dataDir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  };
  write("settings.json", {
    ai: { providers: [] },
    languages: { primary: "zh-Hans", secondary: "en" },
    locale: "en",
    theme: "light",
    toolParams: {},
    toolProviders: {},
    fakeAi: false,
    ...settings,
  });
  const host = new DevHost({
    paths: { repoRoot: REPO_ROOT, dataDir, toolsDir: join(dataDir, "tools") },
    fake: { delayMs: 0, chunkSize: 5 },
    snapshotIntervalMs: 0,
    ...options,
  });
  const page = new RecordingPage();
  host.page = page;
  return { host, page, dataDir, write, cleanup: () => rmSync(dataDir, { recursive: true, force: true }) };
}

export interface Started {
  run: Run;
  view: RecordingChannel;
  final: PipelineState;
}

/** Starts a tool with a ready view and waits for the run (following reruns) to end. */
export async function runTool(host: DevHost, toolId: string, input: PipelineInput): Promise<Started> {
  const view = new RecordingChannel().ready();
  const { run } = await host.start(toolId, input, { view });
  const final = await run.done;
  return { run, view, final };
}

export function textInput(text: string): PipelineInput {
  return { kind: "text", text, source: "selection" };
}

/** A 2×1 PNG. */
export const PNG_BYTES = Uint8Array.from(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8DwHwYYGBgAQiEH+Yr7GxEAAAAASUVORK5CYII=", "base64"),
);

/** Reads the server-sent events of a DevServer into a list. */
export class EventReader {
  readonly events: (PageEvent | { type: "hello" })[] = [];
  private readonly controller = new AbortController();

  constructor(base: string) {
    void (async () => {
      const response = await fetch(`${base}api/events`, { signal: this.controller.signal });
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let cut: number;
          while ((cut = buffer.indexOf("\n\n")) >= 0) {
            const block = buffer.slice(0, cut);
            buffer = buffer.slice(cut + 2);
            for (const line of block.split("\n")) if (line.startsWith("data: ")) this.events.push(JSON.parse(line.slice(6)));
          }
        }
      } catch {
        // Aborted.
      }
    })();
  }

  async waitFor<T>(find: (events: this["events"]) => T | undefined, timeoutMs = 5000): Promise<T> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const found = find(this.events);
      if (found !== undefined && found !== false) return found;
      if (Date.now() > until) throw new Error("timed out waiting for an event");
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  close(): void {
    this.controller.abort();
  }
}
