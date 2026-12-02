import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scaffold } from "@toolery/cli";
import { UNDONE_PREFIX, type FollowUpState } from "@toolery/protocol";
import { FAKE_REVISION_NOTE, FAKE_TRANSLATION, fakeAnswer, fakeFollowUpAnswer, fakeRevision, looksLikeQuestion } from "../src/fake-ai.ts";
import { followUpBar } from "../src/page/follow-up-model.ts";
import { DevServer, type PageEvent } from "../src/server.ts";
import { RecordingChannel } from "../src/testing.ts";
import { EventReader, makeHost, textInput, type TestHost } from "./helpers.ts";

const tagged = (text: string): string => `<revised_result>\n${text}\n</revised_result>`;

describe("the fake AI on follow-ups", () => {
  const prompt = { role: "user" as const, content: "Translate: Hallo" };

  it("tells questions from requests for a change", () => {
    for (const question of ["Why?", "what does it mean", "Is this formal", "为什么这样译？", "什么意思", "这是正式的吗？"]) expect(looksLikeQuestion(question), question).toBe(true);
    for (const change of ["more formal", "use 'whereas' here", "更自然一点", "align at the equals signs"]) expect(looksLikeQuestion(change), change).toBe(false);
  });

  it("answers a question, without assuming one message", () => {
    const answer = fakeAnswer("grammar-review", {
      messages: [prompt, { role: "assistant", content: "Hello" }, { role: "user", content: "Why?" }, { role: "assistant", content: "x" }, { role: "user", content: "Sure?" }],
    });
    expect(answer).toBe(fakeFollowUpAnswer("Sure?", 2));
    // One message: the scripted answers as before.
    expect(fakeAnswer("translate", { messages: [prompt] })).toBe(FAKE_TRANSLATION);
  });

  it("revises the current result: the first reply, the latest revision, or the one restated after an undo", () => {
    const first = fakeAnswer("translate", { messages: [prompt, { role: "assistant", content: "Hello" }, { role: "user", content: "more formal" }] });
    expect(first).toBe(`${tagged("Hello\n\n[Revised as asked: more formal]")}\n${FAKE_REVISION_NOTE}`);
    const later = fakeAnswer("translate", {
      messages: [prompt, { role: "assistant", content: "Hello" }, { role: "user", content: "a" }, { role: "assistant", content: `${tagged("Good day")}\nNote.` }, { role: "user", content: "b" }],
    });
    expect(later).toBe(`${tagged(fakeRevision("Good day", "b"))}\n${FAKE_REVISION_NOTE}`);
    const afterUndo = fakeAnswer("translate", {
      messages: [
        prompt,
        { role: "assistant", content: "Hello" },
        { role: "user", content: "a" },
        { role: "assistant", content: tagged("Good day") },
        { role: "user", content: `${UNDONE_PREFIX}\n${tagged("Hello")}\n\nshorter` },
      ],
    });
    expect(afterUndo).toBe(`${tagged(fakeRevision("Hello", "shorter"))}\n${FAKE_REVISION_NOTE}`);
    // Inside the result tags of a grammar reply, so the review shows the change.
    expect(fakeRevision("<result>Fixed.</result>", "x")).toBe("<result>Fixed. [Revised as asked: x]</result>");
    // As LaTeX after the formula, taken out of the fenced reply of a screenshot.
    expect(fakeRevision("Here:\n\n```latex\n$$x^2$$\n```", "use_t", "formula-latex")).toBe("x^2 \\quad \\text{(revised as asked: uset)}");
  });
});

describe("the follow-up input model", () => {
  const strings = {
    placeholder: "Ask, or describe a change…",
    turns: (n: number) => `${n} turns`,
    undoable: (n: number) => `undoable: ${n}`,
    failed: (code: string) => `failed: ${code}`,
    stopped: "stopped",
  };
  const state = (change: Partial<FollowUpState> = {}): FollowUpState => ({ placeholder: null, available: true, turns: [], pending: null, undoable: 0, ...change });

  it("is hidden for a tool without follow-up, and disabled until there is a result", () => {
    expect(followUpBar(false, state(), null, strings).visible).toBe(false);
    expect(followUpBar(true, null, "Ask about it", strings)).toEqual({ visible: true, enabled: false, placeholder: "Ask about it", running: false, undo: false, note: "" });
    expect(followUpBar(true, state({ available: false }), null, strings)).toMatchObject({ enabled: false, placeholder: "Ask, or describe a change…" });
    expect(followUpBar(true, state({ placeholder: "From the runtime" }), null, strings).placeholder).toBe("From the runtime");
  });

  it("offers undo when there is something to undo and nothing runs, stop while something runs, and says what happened", () => {
    const turns = [{ kind: "revision" as const, instruction: "a", note: null }];
    expect(followUpBar(true, state({ turns, undoable: 1 }), null, strings)).toMatchObject({ undo: true, running: false, note: "1 turns · undoable: 1" });
    expect(followUpBar(true, state({ turns, undoable: 1, pending: { instruction: "b", status: "running", kind: null } }), null, strings)).toMatchObject({ undo: false, running: true });
    expect(followUpBar(true, state({ turns, pending: { instruction: "b", status: "error", kind: "answer", error: { code: "network", message: "x" } } }), null, strings).note).toBe("1 turns · failed: network");
    expect(followUpBar(true, state({ pending: { instruction: "b", status: "error", kind: null, error: { code: "cancelled", message: "x" } } }), null, strings).note).toBe("stopped");
  });
});

describe("follow-ups in the development host", () => {
  let t: TestHost;
  afterEach(() => t.cleanup());

  it("Translate: a question, a change (a new run, earlier steps carried over), then undo", async () => {
    t = makeHost();
    const events: FollowUpState[] = [];
    t.host.on((event) => {
      if (event.type === "follow-up") events.push(event.followUp);
    });
    const view = new RecordingChannel().ready();
    const { run } = await t.host.start("translate", textInput("Good morning, everyone."), { view });
    const base = await run.done;
    expect(base.steps.translate?.output?.text).toBe(FAKE_TRANSLATION);

    run.followUp("What does it mean?");
    await view.waitFor(() => run.followUpState?.turns.length === 1);
    expect(run.current).toBe(run);
    expect(run.followUpState?.turns[0]).toEqual({ kind: "answer", instruction: "What does it mean?", text: fakeFollowUpAnswer("What does it mean?", 1) });

    run.followUp("more natural");
    await view.waitFor(() => run.followUpState?.turns.length === 2);
    const revision = run.current.state;
    expect(revision.runId).not.toBe(base.runId);
    expect(revision.status).toBe("done");
    expect(revision.steps.translate?.output?.text).toBe(fakeRevision(FAKE_TRANSLATION, "more natural"));
    expect(revision.steps.detect).toEqual(base.steps.detect);
    expect(run.followUpState).toMatchObject({ turns: [{ kind: "answer" }, { kind: "revision", note: FAKE_REVISION_NOTE }], undoable: 1, pending: null });
    expect(events.at(-1)?.undoable).toBe(1);
    const record = t.host.aiRecords().at(-1)!;
    expect(record.request.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);

    run.undoFollowUp();
    expect(run.current.runId).toBe(base.runId);
    expect(view.lastSnapshot()?.props.translation).toBe(FAKE_TRANSLATION);
    expect(run.followUpState).toMatchObject({ turns: [{ kind: "answer" }, { kind: "revision", undone: true }], undoable: 0 });
    expect(t.host.logs.entries().some((entry) => entry.message.includes("1 undoable"))).toBe(true);
  });

  it("Grammar review: a change shows in the review, an undo goes back", async () => {
    t = makeHost();
    const view = new RecordingChannel().ready();
    const { run } = await t.host.start("grammar-review", textInput("I dont think so."), { view });
    expect((await run.done).steps.diff?.output?.changes).toHaveLength(1);
    run.followUp("Why was dont changed?");
    await view.waitFor(() => run.followUpState?.turns.length === 1);
    run.followUp("use 'do not' instead");
    await view.waitFor(() => run.followUpState?.turns.length === 2);
    const changes = run.current.state.steps.diff?.output?.changes as { after: string }[];
    expect(changes.map((change) => change.after).join("")).toContain("[Revised as asked: use 'do not' instead]");
    run.undoFollowUp();
    expect((run.current.state.steps.diff?.output?.changes as unknown[]).length).toBe(1);
  });

  it("Formula to LaTeX on typed LaTeX: a question and a change go to the AI", async () => {
    t = makeHost();
    const view = new RecordingChannel().ready();
    const { run } = await t.host.start("formula-latex", textInput("x_m + 1"), { view });
    expect((await run.done).steps.clean?.output?.latex).toBe("x_m + 1");
    run.followUp("What is m?");
    await view.waitFor(() => run.followUpState?.turns.length === 1);
    run.followUp("rename x to t");
    await view.waitFor(() => run.followUpState?.turns.length === 2);
    expect(run.current.state.status).toBe("done");
    expect(run.current.state.steps.clean?.output?.latex).toBe("x_m + 1 \\quad \\text{(revised as asked: rename x to t)}");
    expect(run.followUpState?.undoable).toBe(1);
    const record = t.host.aiRecords().at(-1)!;
    expect(record.request.messages[0]?.content).toBe("x_m + 1");
    expect(record.request.system).toMatch(/reproduce what is written/);
  });

  it("answers questions about the result of a tool made with toolery new", async () => {
    t = makeHost();
    for (const [path, text] of Object.entries(scaffold("asker"))) t.write(`tools/asker/${path}`, text);
    const view = new RecordingChannel().ready();
    const { run } = await t.host.start("asker", textInput("What is a monad?"), { view });
    expect((await run.done).status).toBe("done");
    run.followUp("Why?");
    await view.waitFor(() => run.followUpState?.turns.length === 1);
    expect(run.current).toBe(run);
    expect(run.followUpState?.turns[0]).toEqual({ kind: "answer", instruction: "Why?", text: fakeFollowUpAnswer("Why?", 1) });
    expect(view.snapshots().some((s) => s.followUp?.pending?.status === "running" && typeof s.followUp.pending.text === "string")).toBe(true);
    const record = t.host.aiRecords().at(-1)!;
    expect(record.request.system).toMatch(/\n\nYou completed the task above for the user/);
  });
});

describe("the follow-up routes of the server", () => {
  let t: TestHost;
  let server: DevServer;
  let base: string;
  let reader: EventReader;

  beforeEach(async () => {
    // Slow enough that a cancel always arrives while the reply is still streaming.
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
  const followUps = (panelId: string): FollowUpState[] =>
    reader.events.flatMap((e) => (e.type === "follow-up" && e.panelId === panelId ? [e.followUp] : []));

  it("lists the follow-up of each tool, takes a change, undoes it, and refuses what it cannot take", async () => {
    // A tool of the user's without follow-up.
    t.write("tools/plain/tool.json", { api: 0, id: "plain", name: "Plain", version: "1", input: ["text"], steps: [], view: { use: "core/markdown" } });
    const { tools } = (await (await fetch(`${base}api/tools`)).json()) as { tools: { id: string; followUp: unknown }[] };
    expect(tools.find((tool) => tool.id === "translate")?.followUp).toEqual({ step: "translate", placeholder: { en: expect.any(String), "zh-Hans": expect.any(String) } });
    expect(tools.find((tool) => tool.id === "formula-latex")?.followUp).toMatchObject({ step: "recognize" });
    expect(tools.find((tool) => tool.id === "grammar-review")?.followUp).toMatchObject({ step: "fix" });
    expect(tools.find((tool) => tool.id === "plain")?.followUp).toBeNull();

    const run = (await (await post("api/run", { toolId: "translate", input: { kind: "text", text: "Good morning." } })).json()) as { panelId: string; runId: string };
    await post(`api/panels/${run.panelId}/message`, { message: { type: "ready" } });
    await reader.waitFor(() => followUps(run.panelId).some((s) => s.available));
    const nothing = await post(`api/panels/${run.panelId}/undo`, {});
    expect(nothing.status).toBe(400);
    expect(((await nothing.json()) as { error: { message: string } }).error.message).toMatch(/nothing to undo/);

    expect((await post(`api/panels/${run.panelId}/follow-up`, { instruction: "more natural" })).status).toBe(200);
    const done = await reader.waitFor((events) =>
      events.find((e): e is Extract<PageEvent, { type: "pipeline" }> => e.type === "pipeline" && e.state.runId !== run.runId && e.state.status === "done" && e.followUp?.undoable === 1),
    );
    expect(done.followUp?.turns).toEqual([{ kind: "revision", instruction: "more natural", note: FAKE_REVISION_NOTE }]);
    expect(done.props?.translation).toBe(fakeRevision(FAKE_TRANSLATION, "more natural"));
    expect(followUps(run.panelId).some((s) => s.pending?.kind === "revision")).toBe(true);

    const undone = await post(`api/panels/${run.panelId}/undo`, {});
    expect(undone.status).toBe(200);
    expect(((await undone.json()) as { runId: string }).runId).toBe(run.runId);
    await reader.waitFor(() => followUps(run.panelId).some((s) => s.undoable === 0 && s.turns.length === 1));

    const empty = await post(`api/panels/${run.panelId}/follow-up`, { instruction: "  " });
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as { error: { code: string } }).error.code).toBe("bad_request");
    expect((await post(`api/panels/${run.panelId}/follow-up`, {})).status).toBe(400);

    const plain = (await (await post("api/run", { toolId: "plain", input: { kind: "text", text: "Hello." } })).json()) as { panelId: string };
    const refused = await post(`api/panels/${plain.panelId}/follow-up`, { instruction: "shorter" });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toMatch(/declares no followUp/);
  });

  it("stops a follow-up with the cancel route, and refuses undo while one runs", async () => {
    const run = (await (await post("api/run", { toolId: "translate", input: { kind: "text", text: "Good morning." } })).json()) as { panelId: string };
    await post(`api/panels/${run.panelId}/message`, { message: { type: "ready" } });
    await reader.waitFor(() => followUps(run.panelId).some((s) => s.available));
    await post(`api/panels/${run.panelId}/follow-up`, { instruction: "Why this word?" });
    expect((await post(`api/panels/${run.panelId}/undo`, {})).status).toBe(400);
    expect((await post(`api/panels/${run.panelId}/cancel`, {})).status).toBe(200);
    const stopped = await reader.waitFor(() => followUps(run.panelId).find((s) => s.pending?.status === "error"));
    expect(stopped.pending?.error?.code).toBe("cancelled");
    expect(stopped.turns).toEqual([]);
  });
});
