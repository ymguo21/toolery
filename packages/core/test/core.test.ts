/**
 * createCore from the TypeScript sources, for behaviour of the boundary that
 * the end-to-end harness does not reach. The bundled script is covered by
 * vm.test.ts and the real shells.
 */

import { describe, expect, it } from "vitest";
import { steps as runtimeSteps } from "@toolery/runtime";
import { steps as textSteps } from "@toolery/steps-text";
import { createCore, providerOriginJson, sameOrigin } from "../src/core.ts";
import { loadTools } from "../src/tools.ts";
import type { CoreApi, LoadToolsResult } from "../src/native.ts";
import { callsOf, lastSnapshot, recorder, settle, type Recorder } from "./helpers.ts";

const NORMALIZE = {
  api: 0,
  id: "norm",
  name: { en: "Normalize", "zh-Hans": "规整" },
  version: "1.0.0",
  input: ["text"],
  params: { flag: { type: "boolean", default: false } },
  steps: [{ id: "n", use: "core/normalize-text", with: { text: "$input.text" } }],
  view: { use: "core/markdown", with: { markdown: "$steps.n.text" } },
  actions: ["copy", "close"],
};

const WAITING = {
  api: 0,
  id: "waiting",
  name: "Waiting",
  version: "1.0.0",
  input: ["text"],
  steps: [{ id: "w", use: "./steps/wait.js" }],
  view: { use: "core/markdown" },
  actions: ["close"],
};

function setup(tools: object[] = [NORMALIZE, WAITING]): { rec: Recorder; api: CoreApi; load: LoadToolsResult } {
  const rec = recorder({
    readText: (callId, _folder, path) => {
      if (path === "./steps/wait.js") queueMicrotask(() => api.resolveText(callId as string, "exports.default = { run: (input, ctx) => ctx.readText('never.txt').then(() => ({})) };"));
    },
  });
  const api = createCore(rec.native, { coreSteps: { ...runtimeSteps, ...textSteps } });
  const load = JSON.parse(api.loadTools(JSON.stringify({ tools: tools.map((m, i) => ({ folder: `f${i}`, file: `m${i}.json`, text: JSON.stringify(m) })) }))) as LoadToolsResult;
  return { rec, api, load };
}

const start = (api: CoreApi, sessionId: string, toolId = "norm", view: object | null = {}): { ok: boolean; runId?: string; error?: { code: string } } =>
  JSON.parse(api.start(JSON.stringify({ sessionId, toolId, input: { kind: "text", text: "a  b", source: "typed" }, view })));

describe("createCore", () => {
  it("throws a plain Error naming missing native members", () => {
    expect(() => createCore({} as never, { coreSteps: {} })).toThrow(/lacks: settings/);
  });

  it("lists tool summaries in the settings locale", () => {
    const rec = recorder();
    rec.settings = { ...(rec.settings as object), locale: "zh-Hans" };
    const api = createCore(rec.native, { coreSteps: runtimeSteps });
    const load = JSON.parse(api.loadTools(JSON.stringify({ tools: [{ folder: "f", file: "m.json", text: JSON.stringify(NORMALIZE) }] }))) as LoadToolsResult;
    expect(load.tools[0]).toMatchObject({ id: "norm", displayName: "规整", input: ["text"], panel: "hotkey", actions: ["copy", "close"], view: { use: "core/markdown" } });
  });

  it("answers a malformed loadTools request with a problem, not an exception", () => {
    const { api } = setup();
    expect(JSON.parse(api.loadTools("{"))).toEqual({ tools: [], problems: [{ file: "(request)", code: "invalid_manifest", message: expect.stringContaining("not valid JSON") }] });
    expect(JSON.parse(api.loadTools("{}")).problems[0].message).toMatch(/needs \{ tools/);
  });

  it("runs a tool, reports the end and keeps the session until close", async () => {
    const { rec, api } = setup();
    expect(start(api, "s", "norm", null)).toMatchObject({ ok: true });
    await settle();
    const [sessionId, stateJson] = callsOf(rec, "runEnded")[0] as [string, string];
    expect(sessionId).toBe("s");
    expect(JSON.parse(stateJson!)).toMatchObject({ status: "done", steps: { n: { output: { text: "a b" } } } });
    expect(JSON.parse(api.sessionState("s")).status).toBe("done");
    api.close("s");
    expect(api.sessionState("s")).toBe("null");
    expect(start(api, "s", "norm", null)).toMatchObject({ ok: true });
  });

  it("holds view messages per session before start, with limits", async () => {
    const { rec, api } = setup();
    for (let i = 0; i < 33; i += 1) api.viewMessage(`early-${i}`, JSON.stringify({ type: "ready" }));
    expect(rec.logs.filter((l) => l.message.includes('session "early-0", which never started'))).toHaveLength(1);
    expect(start(api, "early-0")).toMatchObject({ ok: true });
    expect(start(api, "early-32")).toMatchObject({ ok: true });
    await settle();
    expect(rec.posts.filter((p) => p.sessionId === "early-0")).toEqual([]);
    expect(rec.posts.filter((p) => p.sessionId === "early-32").length).toBeGreaterThan(0);
  });

  it("ignores garbage and messages for headless or closed sessions", async () => {
    const { rec, api } = setup();
    start(api, "h", "norm", null);
    api.viewMessage("h", JSON.stringify({ type: "ready" }));
    api.viewMessage("h", "{");
    api.viewMessage("", JSON.stringify({ type: "ready" }));
    api.close("gone");
    api.viewMessage("gone", JSON.stringify({ type: "ready" }));
    await settle();
    expect(rec.logs.map((l) => l.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('headless session "h"'),
        expect.stringContaining("not valid JSON"),
        expect.stringContaining("without a session id"),
      ]),
    );
    expect(start(api, "gone")).toMatchObject({ ok: true });
    await settle();
    expect(rec.posts.filter((p) => p.sessionId === "gone")).toEqual([]);
  });

  it("re-sends the last snapshot when the native toolbar is switched", async () => {
    const { rec, api } = setup();
    start(api, "v", "norm", { nativeToolbar: false });
    api.viewMessage("v", JSON.stringify({ type: "ready" }));
    await settle();
    const before = rec.posts.length;
    api.setNativeToolbar("v", false);
    expect(rec.posts.length).toBe(before);
    api.setNativeToolbar("v", true);
    const last = lastSnapshot(rec);
    expect(rec.posts.length).toBe(before + 1);
    expect(last.nativeToolbar).toBe(true);
    expect(last.state.status).toBe("done");
    api.setNativeToolbar("nobody", true);
    expect(rec.logs.some((l) => l.message.includes('setNativeToolbar: no open session "nobody"'))).toBe(true);
  });

  it("applies appearance changes to open and later sessions, and ignores bad values", async () => {
    const { rec, api } = setup();
    start(api, "v", "norm", {});
    api.viewMessage("v", JSON.stringify({ type: "ready" }));
    await settle();
    api.setAppearance(JSON.stringify({ theme: "purple", locale: "" }));
    expect(rec.logs.filter((l) => l.message.startsWith("setAppearance: ignoring"))).toHaveLength(2);
    api.setAppearance(JSON.stringify({ theme: "dark" }));
    const resent = lastSnapshot(rec);
    expect([resent.theme, resent.locale]).toEqual(["dark", "en"]);
    start(api, "w", "norm", {});
    api.viewMessage("w", JSON.stringify({ type: "ready" }));
    await settle();
    expect(lastSnapshot(rec, "w").theme).toBe("dark");
    expect(lastSnapshot(rec, "w").textSize).toBeUndefined();
    api.setAppearance(JSON.stringify({ textSize: "large", markRevisions: false }));
    expect(lastSnapshot(rec, "w")).toMatchObject({ theme: "dark", textSize: "large", markRevisions: false });
    api.setAppearance(JSON.stringify({ textSize: "huge", markRevisions: "yes" }));
    expect(rec.logs.filter((l) => /ignoring (textSize|markRevisions)/.test(l.message))).toHaveLength(2);
    expect(lastSnapshot(rec, "w")).toMatchObject({ textSize: "large", markRevisions: false });
    api.setAppearance("[]");
    expect(rec.logs.some((l) => l.level === "error" && l.message.includes("setAppearance needs an object"))).toBe(true);
  });

  it("passes the palette to open and later sessions, and ignores one it does not know", async () => {
    const { rec, api } = setup();
    start(api, "v", "norm", {});
    api.viewMessage("v", JSON.stringify({ type: "ready" }));
    await settle();
    expect(lastSnapshot(rec).palette).toBeUndefined();
    for (const palette of ["paper", "slate", "neutral"]) {
      api.setAppearance(JSON.stringify({ palette }));
      expect(lastSnapshot(rec).palette).toBe(palette);
    }
    api.setAppearance(JSON.stringify({ palette: "paper" }));
    for (const palette of ["sepia", "", 3, null]) api.setAppearance(JSON.stringify({ palette }));
    expect(rec.logs.filter((l) => l.message.startsWith("setAppearance: ignoring palette"))).toHaveLength(4);
    // Another setting keeps it, and a session opened later has it too.
    api.setAppearance(JSON.stringify({ textSize: "large" }));
    expect(lastSnapshot(rec)).toMatchObject({ palette: "paper", textSize: "large" });
    start(api, "w", "norm", {});
    api.viewMessage("w", JSON.stringify({ type: "ready" }));
    await settle();
    expect(lastSnapshot(rec, "w").palette).toBe("paper");
  });

  it("rerun: unknown session, malformed change, accumulated params", async () => {
    const { rec, api } = setup();
    expect(JSON.parse(api.rerun("nope", "{}"))).toMatchObject({ ok: false, error: { code: "bad_request" } });
    start(api, "r", "norm", null);
    expect(JSON.parse(api.rerun("r", JSON.stringify({ text: 5 })))).toMatchObject({ ok: false, error: { code: "bad_request" } });
    const next = JSON.parse(api.rerun("r", JSON.stringify({ text: "c   d", params: { flag: true } }))) as { ok: boolean; runId: string };
    expect(next.ok).toBe(true);
    await settle();
    const ends = (callsOf(rec, "runEnded") as [string, string][]).map(([, json]) => JSON.parse(json) as { runId: string; status: string; params: object });
    expect(ends.map((s) => s.status).sort()).toEqual(["cancelled", "done"]);
    expect(ends.find((s) => s.runId === next.runId)).toMatchObject({ status: "done", params: { flag: true } });
  });

  it("the close action cancels the run before the host hears of it", async () => {
    const { rec, api } = setup();
    start(api, "c", "waiting", {});
    await settle();
    expect(JSON.parse(api.sessionState("c")).status).toBe("running");
    api.viewMessage("c", JSON.stringify({ type: "action", requestId: "r", action: "close", payload: {} }));
    await settle();
    const [, action, , contextJson] = callsOf(rec, "performAction")[0] as string[];
    expect(action).toBe("close");
    expect(JSON.parse(contextJson!)).toMatchObject({ sessionId: "c", toolId: "waiting" });
    expect(JSON.parse(api.sessionState("c")).status).toBe("cancelled");
  });

  it("does not report anything for a session after close", async () => {
    const { rec, api } = setup();
    start(api, "q", "waiting", null);
    await settle();
    api.close("q");
    await settle();
    expect(callsOf(rec, "runEnded")).toEqual([]);
    expect(callsOf(rec, "reportError")).toEqual([]);
  });

  it("command for an unknown session only warns", () => {
    const { rec, api } = setup();
    api.command("x", "copy");
    api.cancel("x");
    expect(rec.logs.filter((l) => l.level === "warn").map((l) => l.message)).toEqual(['command: no open session "x"', 'cancel: no open session "x"']);
  });
});

const ASK = {
  api: 0,
  id: "ask",
  name: "Ask",
  version: "1.0.0",
  input: ["text"],
  steps: [{ id: "a", use: "core/llm", with: { prompt: "$input.text" } }],
  view: { use: "core/markdown", with: { markdown: "$steps.a.text" } },
  actions: ["close"],
};

/** Answers the last `httpSend` with an OpenAI-style stream that says `text`. */
function answerStream(rec: Recorder, api: CoreApi, text: string): void {
  const [id] = callsOf(rec, "httpSend").at(-1) as [string, string];
  api.httpHead(id, 200, JSON.stringify({ "content-type": "text/event-stream" }));
  api.httpText(id, `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  api.httpEnd(id);
}

describe("providers", () => {
  const sent = (rec: Recorder, index: number): { providerId: string; body: string } => {
    const [, request] = callsOf(rec, "httpSend")[index] as [string, string];
    return JSON.parse(request) as { providerId: string; body: string };
  };

  it("sends a tool's AI calls to the provider in toolProviders, else to the first one", async () => {
    const { rec, api } = setup([ASK]);
    rec.settings = { ...(rec.settings as object), toolProviders: { ask: "q", other: "p" } };
    expect(start(api, "s1", "ask", null).ok).toBe(true);
    await settle();
    expect(sent(rec, 0).providerId).toBe("q");
    expect(JSON.parse(sent(rec, 0).body)).toMatchObject({ model: "chosen" });

    rec.settings = { ...(rec.settings as object), toolProviders: { ask: "gone" } };
    expect(start(api, "s2", "ask", null).ok).toBe(true);
    await settle();
    expect(sent(rec, 1).providerId).toBe("p");
    expect(JSON.parse(sent(rec, 1).body)).toMatchObject({ model: "m" });
  });

  it("fails the run with not_configured when no provider is set up", async () => {
    const { rec, api } = setup([ASK]);
    rec.settings = { ...(rec.settings as object), ai: { providers: [] } };
    expect(start(api, "s1", "ask", null).ok).toBe(true);
    await settle();
    expect(callsOf(rec, "httpSend")).toHaveLength(0);
    const [, state] = callsOf(rec, "runEnded")[0] as [string, string];
    expect(JSON.parse(state)).toMatchObject({ status: "error", error: { code: "not_configured" } });
  });

  it("checkProvider answers with the reply, or with the gateway's error", async () => {
    const { rec, api } = setup([]);
    api.checkProvider("c1", "q");
    await settle();
    expect(sent(rec, 0).providerId).toBe("q");
    answerStream(rec, api, "OK");
    await settle();
    const [id, json] = callsOf(rec, "providerChecked")[0] as [string, string];
    expect(id).toBe("c1");
    expect(JSON.parse(json)).toMatchObject({ ok: true, provider: "q", model: "chosen", text: "OK" });

    api.checkProvider("c2", "nobody");
    await settle();
    expect(JSON.parse((callsOf(rec, "providerChecked")[1] as string[])[1]!)).toMatchObject({ ok: false, error: { code: "not_configured" } });
  });
});

describe("origin helpers", () => {
  it("wrap providerOrigin as JSON results", () => {
    expect(JSON.parse(providerOriginJson("api.example.com/v1"))).toEqual({ ok: true, origin: "https://api.example.com" });
    expect(JSON.parse(providerOriginJson(5 as unknown as string))).toMatchObject({ ok: false, error: { code: "bad_request" } });
    expect(sameOrigin("api.example.com", "https://API.example.com/x")).toBe(true);
    expect(sameOrigin(undefined as unknown as string, "https://api.example.com")).toBe(false);
  });
});

describe("loadTools", () => {
  const source = (m: object, extra: object = {}) => ({ folder: "f", file: "m.json", text: JSON.stringify(m), ...extra });

  it("takes tools in the order given, so a later tool cannot take an id", () => {
    const { result, registry } = loadTools({ tools: [source(NORMALIZE, { folder: "app", file: "a.json" }), source(WAITING), source(NORMALIZE, { folder: "user", file: "u.json" })] }, "en");
    expect(result.tools.map((m) => [m.id, m.folder])).toEqual([
      ["norm", "app"],
      ["waiting", "f"],
    ]);
    expect(result.problems).toEqual([expect.objectContaining({ file: "u.json", code: "invalid_manifest", toolId: "norm" })]);
    expect(registry.get("norm")!.folder).toBe("app");
  });

  it("reports malformed host entries and keeps the well-formed ones", () => {
    const { result, registry } = loadTools({ tools: [source(NORMALIZE), { folder: 1 }] }, "en");
    expect(result.problems.map((p) => [p.file, p.code])).toEqual([["tools[1]", "invalid_manifest"]]);
    expect(registry.get("norm")!.params.flag).toMatchObject({ default: false });
  });

  it("keeps the first of two tools with the same id, also when the first is invalid", () => {
    const { result } = loadTools({ tools: [source({ ...NORMALIZE, version: 5 }, { file: "a.json" }), source(NORMALIZE, { file: "b.json" })] }, "en");
    expect(result.tools).toEqual([]);
    expect(result.problems.map((p) => [p.file, p.toolId])).toEqual([
      ["a.json", "norm"],
      ["b.json", "norm"],
    ]);
  });

  it("drops an invalid manifest and keeps the rest", () => {
    const { result } = loadTools({ tools: [source({ ...NORMALIZE, id: "Bad Id" }), source(WAITING), { folder: "x", text: "{" }] }, "en");
    expect(result.tools.map((m) => m.id)).toEqual(["waiting"]);
    expect(result.problems.map((p) => p.code)).toEqual(["invalid_manifest", "invalid_manifest"]);
  });

  it("lists the files a tool names, each once, and its icon", () => {
    const tool = {
      ...NORMALIZE,
      icon: { symbol: "function", color: "purple" },
      steps: [{ id: "a", use: "./steps/a.js" }, { id: "b", use: "core/llm" }, { id: "c", use: "./steps/a.js" }],
      on: { explain: [{ id: "x", use: "./steps/explain.js" }] },
      view: { use: "./view/index.html" },
    };
    const { result } = loadTools({ tools: [source(tool)] }, "en");
    expect(result.tools[0]!.files).toEqual(["./steps/a.js", "./steps/explain.js", "./view/index.html"]);
    expect(result.tools[0]!.icon).toEqual({ symbol: "function", color: "purple" });
    expect(loadTools({ tools: [source(NORMALIZE)] }, "en").result.tools[0]!.files).toEqual([]);
  });

  it("refuses a request without a tool list", () => {
    expect(() => loadTools({}, "en")).toThrow(/needs \{ tools/);
  });
});
