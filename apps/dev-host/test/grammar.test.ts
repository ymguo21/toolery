import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DiffResult } from "@toolery/steps-diff";
import { FAKE_EXPLANATION, fakeGrammarFix } from "../src/fake-ai.ts";
import { makeHost, REPO_ROOT, runTool, textInput, type TestHost } from "./helpers.ts";

const SOURCE = "I dont think teh answer is right, and their is alot more to check.";

describe("grammar-review tool", () => {
  let t: TestHost;
  afterEach(() => t.cleanup());

  it("runs fix, clean and diff, and the changes match the fake model's edits", async () => {
    t = makeHost();
    const { final, view } = await runTool(t.host, "grammar-review", textInput(SOURCE));
    expect(final.status).toBe("done");
    expect(Object.keys(final.steps)).toEqual(["fix", "clean", "diff"]);
    const expected = fakeGrammarFix(SOURCE);
    expect(expected).toBe("I don't think the answer is right, and there is a lot more to check.");

    expect(final.steps.fix!.output).toMatchObject({ text: `<result>${expected}</result>`, finishReason: "stop" });
    expect(final.steps.clean!.output).toMatchObject({ text: expected });
    const diff = final.steps.diff!.output as unknown as DiffResult;
    expect(diff.identical).toBe(false);
    expect(diff.changes.map((c) => [c.before, c.after])).toEqual([
      ["dont", "don't"],
      ["teh", "the"],
      ["their", "there"],
      ["alot", "a lot"],
    ]);
    for (const change of diff.changes) {
      expect(SOURCE.slice(change.beforeStart, change.beforeEnd)).toBe(change.before);
      expect(expected.slice(change.afterStart, change.afterEnd)).toBe(change.after);
    }

    // core/diff-review props: original, revised, diff, and the parameter it offers in the toolbar.
    const props = view.lastSnapshot()!.props;
    expect(Object.keys(props).sort()).toEqual(["diff", "original", "params", "revised"]);
    expect(props.params).toEqual(["strength"]);
    expect(props.original).toBe(SOURCE);
    expect(props.revised).toBe(`<result>${expected}</result>`);
    expect(props.diff).toEqual(diff);

    // The prompt carried the text and the strength parameter.
    const request = t.host.aiRecords()[0]!.request;
    expect(JSON.stringify(request.messages)).toContain(`<proofread_source>${SOURCE}</proofread_source>`);
    expect(request.system).toBe(readFileSync(join(REPO_ROOT, "tools/grammar-review/prompts/correct.system.md"), "utf8").replace("{{strength}}", "errors"));
  });

  it("reports no changes for text the fake model leaves alone", async () => {
    t = makeHost();
    const { final } = await runTool(t.host, "grammar-review", textInput("This sentence is fine."));
    expect(final.status).toBe("done");
    expect(final.steps.diff!.output).toMatchObject({ identical: true, changes: [] });
  });

  it("answers the explain event with a streamed explanation", async () => {
    t = makeHost();
    const { view, final } = await runTool(t.host, "grammar-review", textInput(SOURCE));
    const change = (final.steps.diff!.output as unknown as DiffResult).changes[1]!;
    const { result, progress } = await view.emit("explain", {
      changeId: change.id,
      before: change.before,
      after: change.after,
      context: "I dont think teh answer is right,",
      contextAfter: "I don't think the answer is right,",
      locale: "en",
    });
    expect(result).toMatchObject({ ok: true, value: { text: FAKE_EXPLANATION, finishReason: "stop" } });
    expect(progress.length).toBeGreaterThan(0);
    const record = t.host.aiRecords().at(-1)!;
    expect(record.request.maxTokens).toBe(400);
    const prompt = JSON.stringify(record.request.messages);
    expect(prompt).toContain("<removed>teh</removed>");
    expect(prompt).toContain("<inserted>the</inserted>");
  });

  it("answers an unknown event with an error result", async () => {
    t = makeHost();
    const { view } = await runTool(t.host, "grammar-review", textInput(SOURCE));
    const { result } = await view.emit("summarize", {});
    expect(result).toMatchObject({ ok: false, error: { code: "step_not_found" } });
  });

  it("ends with an error when the model's output is cut off", async () => {
    t = makeHost({ fake: { delayMs: 0, finishReason: "length" } });
    const { final, view } = await runTool(t.host, "grammar-review", textInput(SOURCE));
    expect(final.status).toBe("error");
    expect(final.steps.fix!.status).toBe("done");
    expect(final.steps.fix!.output!.finishReason).toBe("length");
    expect(final.steps.clean!.status).toBe("error");
    expect(final.error).toMatchObject({ code: "step_failed", step: "clean" });
    expect(final.steps.diff!.status).toBe("pending");
    expect(view.lastSnapshot()!.state.status).toBe("error");
    expect(view.lastSnapshot()!.props.diff).toBeNull();
  });

  it("writes the reviewed text back through replace-selection", async () => {
    t = makeHost();
    const { view } = await runTool(t.host, "grammar-review", textInput(SOURCE));
    const { result } = await view.act("replace-selection", { text: fakeGrammarFix(SOURCE) });
    expect(result.ok).toBe(true);
    expect(t.page.actions[0]).toMatchObject({ action: "replace-selection", payload: { text: fakeGrammarFix(SOURCE) } });
  });

  it("can be cancelled from the view while the model is streaming", async () => {
    t = makeHost({ fake: { delayMs: 20, chunkSize: 1 } });
    const { RecordingChannel } = await import("../src/testing.ts");
    const view = new RecordingChannel().ready();
    const { run } = await t.host.start("grammar-review", textInput(SOURCE), { view });
    await view.waitFor((messages) => messages.some((m) => m.type === "snapshot" && typeof m.snapshot.props.revised === "string"));
    view.send({ type: "cancel" });
    const final = await run.done;
    expect(final.status).toBe("cancelled");
    expect(final.steps.fix!.error!.code).toBe("cancelled");
  });
});
