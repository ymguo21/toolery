import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AiContentPart, AiRequest, PipelineInput } from "@toolery/protocol";
import { FAKE_EXPLAIN_ANSWER, FAKE_REVISION_NOTE, fakeFollowUpAnswer, fakeRevision } from "../src/fake-ai.ts";
import { RecordingChannel } from "../src/testing.ts";
import { makeHost, REPO_ROOT, runTool, textInput, type TestHost } from "./helpers.ts";

const SYSTEM = readFileSync(join(REPO_ROOT, "tools/explain/prompts/system.md"), "utf8");
const IMAGE = { id: "shot-1", mime: "image/png", width: 800, height: 400 };

/** The system prompt as core/llm fills it in for a level and a language. */
const system = (level: string, language: string): string => SYSTEM.replace("{{level}}", level).replace("{{language}}", language);

/** The parts of the first user message. */
function parts(request: AiRequest): AiContentPart[] {
  const content = request.messages[0]!.content;
  return typeof content === "string" ? [{ type: "text", text: content }] : content;
}
const userText = (request: AiRequest): string => parts(request).flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");

const fromXcode: PipelineInput = { kind: "text", text: "let x = try? decoder.decode(User.self, from: data)", source: "selection", app: { bundleId: "com.apple.dt.Xcode", name: "Xcode" } };

describe("explain tool", () => {
  let t: TestHost;
  afterEach(() => t.cleanup());

  it("explains a selection in the user's first language and shows the answer in core/markdown", async () => {
    t = makeHost();
    const { final, view } = await runTool(t.host, "explain", fromXcode);
    expect(final.status).toBe("done");
    expect(Object.keys(final.steps)).toEqual(["prompt", "explain"]);
    expect(final.steps.explain!.output).toEqual({ text: FAKE_EXPLAIN_ANSWER, reasoning: null, finishReason: "stop" });

    const request = t.host.aiRecords()[0]!.request;
    expect(request.system).toBe(system("plain", "Simplified Chinese (zh-Hans)"));
    expect(request.temperature).toBe(0.3);
    expect(request.maxTokens).toBeUndefined();
    expect(request.messages).toEqual([
      {
        role: "user",
        content: `The text was selected in Xcode.\n\n<text_to_explain>\n${fromXcode.kind === "text" ? fromXcode.text : ""}\n</text_to_explain>\n\nExplain what this means.\n`,
      },
    ]);

    const snapshot = view.lastSnapshot()!;
    expect(snapshot.props).toEqual({ text: FAKE_EXPLAIN_ANSWER, reasoning: null, speak: fromXcode.kind === "text" ? fromXcode.text : "", params: ["level"] });
    expect(snapshot.tool).toMatchObject({ id: "explain", name: "Explain", actions: ["copy", "open-url", "speak", "close"] });
    expect(snapshot.state.params).toEqual({ level: "plain", language: "auto", sendImage: true });
  });

  it("explains again at the expert level when the toolbar control changes, and in an explicit language", async () => {
    t = makeHost({}, { toolParams: { explain: { language: "en" } } });
    const view = new RecordingChannel().ready();
    const { run } = await t.host.start("explain", textInput("idempotent"), { view });
    await run.done;
    view.send({ type: "rerun", params: { level: "expert" } });
    await view.waitFor(() => t.host.aiRecords().length === 2 && view.lastSnapshot()?.state.status === "done");
    const [plain, expert] = t.host.aiRecords().map((record) => record.request);
    expect(plain!.system).toBe(system("plain", "English (en)"));
    expect(expert!.system).toBe(system("expert", "English (en)"));
    expect(userText(expert!)).toContain("The text was selected in another app.");
  });

  it("sends the screenshot before its recognised text", async () => {
    t = makeHost();
    const text = "Revenue by quarter\nQ1 Q2 Q3 Q4";
    const { final } = await runTool(t.host, "explain", { kind: "text", text, source: "screenshot", image: IMAGE, ocr: { text, lines: [] } });
    expect(final.status).toBe("done");
    const content = parts(t.host.aiRecords()[0]!.request);
    expect(content[0]).toEqual({ type: "image", image: IMAGE });
    expect(content[1]).toMatchObject({ type: "text" });
    expect(userText(t.host.aiRecords()[0]!.request)).toMatch(/^The text was recognised from the screenshot above and may contain recognition errors;[^\n]*\n\n<text_to_explain>\nRevenue by quarter\nQ1 Q2 Q3 Q4\n<\/text_to_explain>/);
  });

  it("explains a screenshot without recognised text from the image alone", async () => {
    t = makeHost();
    const { final } = await runTool(t.host, "explain", { kind: "text", text: "", source: "screenshot", image: IMAGE });
    expect(final.status).toBe("done");
    const request = t.host.aiRecords()[0]!.request;
    expect(parts(request)[0]).toEqual({ type: "image", image: IMAGE });
    expect(userText(request)).toContain("No text was recognised in the screenshot above: the image is all there is.");
  });

  it("sends only the recognised text when sendImage is off, and refuses a screenshot without text then", async () => {
    t = makeHost({}, { toolParams: { explain: { sendImage: false } } });
    const { final } = await runTool(t.host, "explain", { kind: "text", text: "p < 0.05", source: "screenshot", image: IMAGE });
    expect(final.status).toBe("done");
    const request = t.host.aiRecords()[0]!.request;
    expect(typeof request.messages[0]!.content).toBe("string");
    expect(userText(request)).toContain("the screenshot itself is not available");

    const empty = await runTool(t.host, "explain", { kind: "text", text: "", source: "screenshot", image: IMAGE });
    expect(empty.final.status).toBe("error");
    expect(empty.final.error).toMatchObject({ code: "unsupported_input", step: "prompt" });
    expect(t.host.aiRecords()).toHaveLength(1);
  });

  it("answers a follow-up question, then revises the explanation and can undo it", async () => {
    t = makeHost();
    const view = new RecordingChannel().ready();
    const { run } = await t.host.start("explain", fromXcode, { view });
    const base = await run.done;

    run.followUp("What does try? do?");
    await view.waitFor(() => run.followUpState?.turns.length === 1);
    expect(run.current).toBe(run);
    expect(run.followUpState?.turns[0]).toEqual({ kind: "answer", instruction: "What does try? do?", text: fakeFollowUpAnswer("What does try? do?", 1) });
    const question = t.host.aiRecords().at(-1)!.request;
    expect(question.system!.startsWith(system("plain", "Simplified Chinese (zh-Hans)"))).toBe(true);
    expect(question.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(question.messages[1]!.content).toBe(FAKE_EXPLAIN_ANSWER);

    run.followUp("simpler");
    await view.waitFor(() => run.followUpState?.turns.length === 2);
    const revision = run.current.state;
    expect(revision.runId).not.toBe(base.runId);
    expect(revision.status).toBe("done");
    expect(revision.steps.prompt).toEqual(base.steps.prompt);
    expect(revision.steps.explain!.output!.text).toBe(fakeRevision(FAKE_EXPLAIN_ANSWER, "simpler"));
    expect(run.followUpState).toMatchObject({ turns: [{ kind: "answer" }, { kind: "revision", note: FAKE_REVISION_NOTE }], undoable: 1 });
    expect(view.lastSnapshot()!.props.text).toBe(fakeRevision(FAKE_EXPLAIN_ANSWER, "simpler"));

    run.undoFollowUp();
    expect(run.current.runId).toBe(base.runId);
    expect(view.lastSnapshot()!.props.text).toBe(FAKE_EXPLAIN_ANSWER);
  });

  it("copies, opens links and reads aloud, but never writes over the user's text", async () => {
    t = makeHost();
    const { view } = await runTool(t.host, "explain", fromXcode);
    expect((await view.act("copy", { text: FAKE_EXPLAIN_ANSWER })).result.ok).toBe(true);
    expect((await view.act("open-url", { url: "https://git-scm.com/docs/git-stash" })).result.ok).toBe(true);
    expect((await view.act("speak", { text: "git stash" })).result.ok).toBe(true);
    expect(t.page.actions.map((a) => a.action)).toEqual(["copy", "open-url", "speak"]);
    expect((await view.act("replace-selection", { text: "x" })).result).toMatchObject({ ok: false, error: { code: "permission_denied" } });
  });
});
