/**
 * A NativeHost for unit tests of the TypeScript sources (the bundle itself is
 * tested through test/jsc/harness.js). Members record their calls; a test
 * answers through the CoreApi itself, after the native call has returned.
 */

import type { RuntimeToViewMessage, ViewSnapshot } from "@toolery/protocol";
import type { NativeHost } from "../src/native.ts";

export const SETTINGS = {
  ai: {
    providers: [
      { id: "p", kind: "openai-compatible", baseUrl: "https://llm.example.test/v1", model: "m" },
      { id: "q", kind: "openai-compatible", baseUrl: "https://other.example.test/v1", model: "chosen" },
    ],
  },
  languages: { primary: "en", secondary: "zh-Hans" },
  locale: "en",
  theme: "light",
  toolParams: {},
  toolProviders: {},
};

export interface Recorder {
  native: NativeHost;
  calls: { name: string; args: unknown[] }[];
  logs: { level: string; message: string }[];
  posts: { sessionId: string; message: RuntimeToViewMessage }[];
  settings: unknown;
}

/** Every member records its call; nothing answers on its own unless `answer` says how. */
export function recorder(answer: Partial<{ [K in keyof NativeHost]: NativeHost[K] }> = {}): Recorder {
  const rec: Recorder = { native: undefined as unknown as NativeHost, calls: [], logs: [], posts: [], settings: SETTINGS };
  const record =
    (name: string, fallback?: (...args: never[]) => unknown) =>
    (...args: unknown[]): unknown => {
      rec.calls.push({ name, args });
      const custom = (answer as { [name: string]: ((...a: unknown[]) => unknown) | undefined })[name];
      if (custom) return custom(...args);
      return fallback ? (fallback as (...a: unknown[]) => unknown)(...args) : undefined;
    };
  rec.native = {
    settings: record("settings", () => JSON.stringify(rec.settings)) as () => string,
    now: record("now", () => 5) as () => number,
    log: (level, message) => {
      rec.logs.push({ level, message });
    },
    startTimer: record("startTimer") as NativeHost["startTimer"],
    cancelTimer: record("cancelTimer") as NativeHost["cancelTimer"],
    httpSend: record("httpSend") as NativeHost["httpSend"],
    httpCancel: record("httpCancel") as NativeHost["httpCancel"],
    readText: record("readText") as NativeHost["readText"],
    imageData: record("imageData") as NativeHost["imageData"],
    performAction: record("performAction") as NativeHost["performAction"],
    postToView: (sessionId, messageJson) => {
      rec.posts.push({ sessionId, message: JSON.parse(messageJson) as RuntimeToViewMessage });
    },
    runEnded: record("runEnded") as NonNullable<NativeHost["runEnded"]>,
    viewCommandsChanged: record("viewCommandsChanged") as NonNullable<NativeHost["viewCommandsChanged"]>,
    viewResized: record("viewResized") as NonNullable<NativeHost["viewResized"]>,
    reportError: record("reportError") as NonNullable<NativeHost["reportError"]>,
    providerChecked: record("providerChecked") as NonNullable<NativeHost["providerChecked"]>,
  };
  return rec;
}

export function callsOf(rec: Recorder, name: string): unknown[][] {
  return rec.calls.filter((c) => c.name === name).map((c) => c.args);
}

/** Lets pending promise jobs run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** The last snapshot posted (to `sessionId` when given). */
export function lastSnapshot(rec: Recorder, sessionId?: string): ViewSnapshot {
  const posts = rec.posts.filter((p) => p.message.type === "snapshot" && (sessionId === undefined || p.sessionId === sessionId));
  const message = posts.at(-1)?.message;
  if (!message || message.type !== "snapshot") throw new Error("no snapshot was posted");
  return message.snapshot;
}
