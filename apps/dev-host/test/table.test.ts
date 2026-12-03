import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AiContentPart } from "@toolery/protocol";
import { FAKE_REVISION_NOTE, FAKE_TABLE_REPLY } from "../src/fake-ai.ts";
import { RecordingChannel } from "../src/testing.ts";
import { makeHost, PNG_BYTES, REPO_ROOT, runTool, textInput, type TestHost } from "./helpers.ts";

const prompt = (file: string): string => readFileSync(join(REPO_ROOT, "tools", "table-extract", "prompts", file), "utf8");

/** The tables of {@link FAKE_TABLE_REPLY}, as the parse step reads them. */
const FAKE_TABLES = [
  {
    header: ["Item", "Qty", "Price"],
    rows: [
      ["Apples", "3", "1,20 €"],
      ["Pears\n(Conference)", "12", "0,95 €"],
    ],
    align: ["left", "right", "right"],
  },
];

describe("table-extract tool", () => {
  let t: TestHost;
  afterEach(() => t.cleanup());

  it("sends a screenshot to the AI with the image prompts and parses the table", async () => {
    t = makeHost();
    const image = t.host.images.put(PNG_BYTES, "image/png");
    const { final, view } = await runTool(t.host, "table-extract", { kind: "image", image, source: "screenshot" });
    expect(final.status).toBe("done");
    expect(Object.keys(final.steps)).toEqual(["prompt", "extract", "parse"]);

    const [record] = t.host.aiRecords();
    // The user's first language (zh-Hans in the test settings) fills the prompt; no token limit is set.
    expect(record!.request.system).toBe(prompt("image.system.md").replace("{{language}}", "zh-Hans"));
    expect(record!.request.temperature).toBe(0);
    expect(record!.request.maxTokens).toBeUndefined();
    expect(record!.request.messages).toEqual([{ role: "user", content: [{ type: "image", image }, { type: "text", text: prompt("image.user.md") }] }]);

    expect(final.steps.parse!.output).toEqual({ tables: FAKE_TABLES, note: null, truncated: false });
    expect(view.lastSnapshot()!.props).toEqual({ tables: FAKE_TABLES, note: null, truncated: false, draft: FAKE_TABLE_REPLY, image });
    // The answer streams into the view before it is parsed.
    expect(view.snapshots().some((s) => s.state.status === "running" && typeof s.props.draft === "string" && s.props.tables === null)).toBe(true);
  });

  it("sends selected text between markers, without an image", async () => {
    t = makeHost();
    const text = "Item Qty Price\nApples 3 1,20 €\nPears 12 0,95 €";
    const { final, view } = await runTool(t.host, "table-extract", textInput(text));
    expect(final.status).toBe("done");
    const request = t.host.aiRecords()[0]!.request;
    expect(request.system).toBe(prompt("text.system.md").replace(/\{\{tag\}\}/g, "table_text").replace("{{language}}", "zh-Hans"));
    const content = request.messages[0]!.content;
    const message = typeof content === "string" ? content : (content as AiContentPart[]).map((part) => (part.type === "text" ? part.text : "<image>")).join("");
    expect(message).toBe(`Recover the tables in the following text as Markdown pipe tables.\n\n<table_text>\n${text}\n</table_text>\n`);
    expect(final.steps.parse!.output!.tables).toEqual(FAKE_TABLES);
    expect(view.lastSnapshot()!.props.image).toBeNull();
  });

  it("keeps the rows of an answer cut off at the token limit and flags it", async () => {
    t = makeHost({ fake: { delayMs: 0, finishReason: "length" } });
    const { final } = await runTool(t.host, "table-extract", textInput("a b\n1 2"));
    expect(final.status).toBe("done");
    // The fake keeps the first half of its answer, which ends inside the first row: the half row is left out.
    expect(final.steps.extract!.output!.text).toMatch(/\| Apples $/);
    expect(final.steps.parse!.output).toEqual({ tables: [{ ...FAKE_TABLES[0], rows: [] }], note: null, truncated: true });
  });

  it("shows the model's sentence when there is no table", async () => {
    t = makeHost({ fake: { delayMs: 0, answer: () => "这段文字里没有表格。" } });
    const { final } = await runTool(t.host, "table-extract", textInput("Just a sentence."));
    expect(final.steps.parse!.output).toEqual({ tables: [], note: "这段文字里没有表格。", truncated: false });
  });

  it("parses a follow-up revision again, with the screenshot and the first answer in the request", async () => {
    t = makeHost();
    const image = t.host.images.put(PNG_BYTES, "image/png");
    const view = new RecordingChannel().ready();
    const { run } = await t.host.start("table-extract", { kind: "image", image, source: "screenshot" }, { view });
    expect((await run.done).status).toBe("done");

    run.followUp("add a total row");
    await view.waitFor(() => run.followUpState?.turns.length === 1);
    const revision = run.current.state;
    expect(revision.status).toBe("done");
    expect(revision.runId).not.toBe(run.state.runId);
    // The fake revision is the first answer with the request noted below it: the same table, and a note.
    expect(revision.steps.parse!.output).toEqual({ tables: FAKE_TABLES, note: "[Revised as asked: add a total row]", truncated: false });
    expect(run.followUpState?.turns[0]).toMatchObject({ kind: "revision", instruction: "add a total row", note: FAKE_REVISION_NOTE });

    const request = t.host.aiRecords().at(-1)!.request;
    expect(request.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect((request.messages[0]!.content as AiContentPart[])[0]).toEqual({ type: "image", image });
    expect(request.messages[1]!.content).toBe(FAKE_TABLE_REPLY);
    expect(request.messages[2]!.content).toBe("add a total row");
    expect(request.temperature).toBe(0);
  });
});
