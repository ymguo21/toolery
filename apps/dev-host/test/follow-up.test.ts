import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scaffold } from "@toolery/cli";
import { reviseRequest } from "@toolery/runtime";
import type { FollowUpState } from "@toolery/protocol";
import { FAKE_TRANSLATION, fakeAnswer, fakeFollowUpAnswer, fakeRevision } from "../src/fake-ai.ts";
import { followUpBar } from "../src/page/follow-up-model.ts";
import { DevServer, type PageEvent } from "../src/server.ts";
import { RecordingChannel } from "../src/testing.ts";
import { EventReader, makeHost, textInput, type TestHost } from "./helpers.ts";

describe("the fake AI on follow-ups", () => {
  it("revises its previous reply as the request asks, and answers questions without assuming one message", () => {
    const prompt = { role: "user" as const, content: "Translate: Hallo" };
    const revise = fakeAnswer("translate", {
      messages: [prompt, { role: "assistant", content: "Hello" }, { role: "user", content: reviseRequest({ instruction: "more formal", turns: [{ instruction: "shorter", output: {} }] }) }],
    });
    expect(revise).toBe(fakeRevision("Hello", "more formal"));
    expect(revise).toBe("Hello\n\n[Revised as asked: more formal]");
    const question = fakeAnswer("grammar-review", {
      messages: [prompt, { role: "assistant", content: "Hello" }, { role: "user", content: "Why?" }, { role: "assistant", content: "x" }, { role: "user", content: "Sure?" }],
    });
    expect(question).toBe(fakeFollowUpAnswer("Sure?", 2));
    // One message: the scripted answers as before.
    expect(fakeAnswer("translate", { messages: [prompt] })).toBe(FAKE_TRANSLATION);
  });
});

describe("the follow-up input model", () => {
  const strings = { placeholder: "Type a follow-up…", turns: (n: number) => `${n} turns`, failed: (code: string) => `failed: ${code}`, stopped: "stopped" };
  const state = (change: Partial<FollowUpState> = {}): FollowUpState => ({ mode: "revise", placeholder: null, available: true, turns: [], pending: null, ...change });

  it("is hidden for a tool without follow-up, and disabled until there is a result", () => {
    expect(followUpBar(false, state(), null, strings).visible).toBe(false);
    expect(followUpBar(true, null, "Ask for a change", strings)).toEqual({ visible: true, enabled: false, placeholder: "Ask for a change", running: false, note: "" });
    expect(followUpBar(true, state({ available: false }), null, strings)).toMatchObject({ enabled: false, placeholder: "Type a follow-up…" });
    expect(followUpBar(true, state({ placeholder: "From the runtime" }), null, strings).placeholder).toBe("From the runtime");
  });

  it("offers stop while a turn runs, and says what happened", () => {
    const turns = [{ instruction: "a", output: {} }];
    expect(followUpBar(true, state({ turns, pending: { instruction: "b", status: "running" } }), null, strings)).toMatchObject({ enabled: true, running: true, note: "1 turns" });
    expect(followUpBar(true, state({ turns, pending: { instruction: "b", status: "error", error: { code: "network", message: "x" } } }), null, strings).note).toBe("1 turns · failed: network");
    expect(followUpBar(true, state({ pending: { instruction: "b", status: "error", error: { code: "cancelled", message: "x" } } }), null, strings).note).toBe("stopped");
  });
});

describe("follow-ups in the development host", () => {
  let t: TestHost;
  afterEach(() => t.cleanup());

  it("revises a translation: a new run, the earlier steps carried over, the fake's revision", async () => {
    t = makeHost();
    const events: FollowUpState[] = [];
    t.host.on((event) => {
      if (event.type === "follow-up") events.push(event.followUp);
    });
    const view = new RecordingChannel().ready();
    const { run } = await t.host.start("translate", textInput("Good morning, everyone."), { view });
    const base = await run.done;
    expect(base.steps.translate?.output?.text).toBe(FAKE_TRANSLATION);
    run.followUp("more formal");
    const turn = await run.current.done;
    expect(turn.runId).not.toBe(base.runId);
    expect(turn.status).toBe("done");
    expect(turn.steps.translate?.output?.text).toBe(fakeRevision(FAKE_TRANSLATION, "more formal"));
    expect(turn.steps.detect).toEqual(base.steps.detect);
    expect(run.followUpState).toMatchObject({ mode: "revise", available: true, turns: [{ instruction: "more formal" }], pending: null });
    expect(view.lastSnapshot()?.followUp?.turns).toHaveLength(1);
    expect(events.at(-1)?.turns).toHaveLength(1);
    const record = t.host.aiRecords().at(-1)!;
    expect(record.request.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(t.host.logs.entries().some((entry) => entry.message.startsWith("Follow-up of translate: available, 1 turn(s)"))).toBe(true);
  });

  it("answers questions about the result of a tool made with toolery new", async () => {
    t = makeHost();
    for (const [path, text] of Object.entries(scaffold("asker"))) t.write(`tools/asker/${path}`, text);
    const view = new RecordingChannel().ready();
    const { run } = await t.host.start("asker", textInput("What is a monad?"), { view });
    const base = await run.done;
    expect(base.status).toBe("done");
    run.followUp("Why?");
    await view.waitFor(() => run.followUpState?.turns.length === 1);
    expect(run.current).toBe(run);
    expect(run.followUpState?.turns[0]).toMatchObject({ instruction: "Why?", output: { text: fakeFollowUpAnswer("Why?", 1) } });
    expect(view.snapshots().some((s) => s.followUp?.pending?.status === "running" && typeof s.followUp.pending.output?.text === "string")).toBe(true);
    const record = t.host.aiRecords().at(-1)!;
    expect(record.request.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(record.request.system).toMatch(/\n\nYou completed the task above for the user/);
  });
});

describe("the follow-up routes of the server", () => {
  let t: TestHost;
  let server: DevServer;
  let base: string;
  let reader: EventReader;

  beforeEach(async () => {
    // Slow enough that a cancel always arrives while the answer is still streaming.
    t = makeHost({ fake: { delayMs: 20, chunkSize: 2 } }, { fakeAi: true });
    server = new DevServer(t.host);
    base = await server.listen(0);
    reader = new EventReader(base);
    await reader.waitFor((events) => events.some((e) => e.type === "hello"));
  });

  afterEach(async () => {
    reader.close();
    await server.close();
    t.cleanup();
  });

  const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("lists the follow-up of each tool, takes a follow-up, reports its state, and refuses an empty one or one for a tool without", async () => {
    // A tool of the user's without follow-up.
    t.write("tools/plain/tool.json", { api: 0, id: "plain", name: "Plain", version: "1", input: ["text"], steps: [], view: { use: "core/markdown" } });
    const { tools } = (await (await fetch(`${base}api/tools`)).json()) as { tools: { id: string; followUp: unknown }[] };
    expect(tools.find((tool) => tool.id === "translate")?.followUp).toMatchObject({ step: "translate", mode: "revise", placeholder: { en: expect.any(String) } });
    expect(tools.find((tool) => tool.id === "formula-latex")?.followUp).toMatchObject({ step: "recognize", mode: "revise" });
    expect(tools.find((tool) => tool.id === "grammar-review")?.followUp).toMatchObject({ step: "fix", mode: "thread" });
    expect(tools.find((tool) => tool.id === "plain")?.followUp).toBeNull();

    const run = (await (await post("api/run", { toolId: "translate", input: { kind: "text", text: "Good morning." } })).json()) as { panelId: string; runId: string };
    await post(`api/panels/${run.panelId}/message`, { message: { type: "ready" } });
    await reader.waitFor((events) => events.some((e) => e.type === "follow-up" && e.panelId === run.panelId && e.followUp.available));
    const accepted = await post(`api/panels/${run.panelId}/follow-up`, { instruction: "more formal" });
    expect(accepted.status).toBe(200);
    const { runId } = (await accepted.json()) as { runId: string };
    expect(runId).not.toBe(run.runId);
    const done = await reader.waitFor((events) =>
      events.find((e): e is Extract<PageEvent, { type: "pipeline" }> => e.type === "pipeline" && e.state.runId === runId && e.state.status === "done"),
    );
    expect(done.followUp?.turns).toEqual([{ instruction: "more formal", output: expect.objectContaining({ text: fakeRevision(FAKE_TRANSLATION, "more formal") }) }]);
    expect(reader.events.some((e) => e.type === "follow-up" && e.followUp.pending?.status === "running")).toBe(true);

    const empty = await post(`api/panels/${run.panelId}/follow-up`, { instruction: "  " });
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as { error: { code: string } }).error.code).toBe("bad_request");
    expect((await post(`api/panels/${run.panelId}/follow-up`, {})).status).toBe(400);

    const plain = (await (await post("api/run", { toolId: "plain", input: { kind: "text", text: "Hello." } })).json()) as { panelId: string };
    const refused = await post(`api/panels/${plain.panelId}/follow-up`, { instruction: "shorter" });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toMatch(/declares no followUp/);
  });

  it("stops a turn with the cancel route", async () => {
    const run = (await (await post("api/run", { toolId: "translate", input: { kind: "text", text: "Good morning." } })).json()) as { panelId: string };
    await post(`api/panels/${run.panelId}/message`, { message: { type: "ready" } });
    await reader.waitFor((events) => events.some((e) => e.type === "follow-up" && e.panelId === run.panelId && e.followUp.available));
    await post(`api/panels/${run.panelId}/follow-up`, { instruction: "more formal" });
    expect((await post(`api/panels/${run.panelId}/cancel`, {})).status).toBe(200);
    const stopped = await reader.waitFor((events) =>
      events.find((e): e is Extract<PageEvent, { type: "follow-up" }> => e.type === "follow-up" && e.followUp.pending?.status === "error"),
    );
    expect(stopped.followUp.pending?.error?.code).toBe("cancelled");
    expect(stopped.followUp.turns).toEqual([]);
  });
});
