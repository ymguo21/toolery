import { afterEach, describe, expect, it } from "vitest";
import type { AiContentPart } from "@toolery/protocol";
import { FAKE_LATEX, FAKE_LATEX_REPLY } from "../src/fake-ai.ts";
import { makeHost, PNG_BYTES, runTool, textInput, type TestHost } from "./helpers.ts";

describe("formula-latex tool", () => {
  let t: TestHost;
  afterEach(() => t.cleanup());

  it("sends the screenshot to the AI and cleans the reply", async () => {
    t = makeHost();
    const image = t.host.images.put(PNG_BYTES, "image/png");
    expect(image).toMatchObject({ mime: "image/png", width: 2, height: 1 });
    const { final, view } = await runTool(t.host, "formula-latex", { kind: "image", image, source: "screenshot" });
    expect(final.status).toBe("done");
    expect(Object.keys(final.steps)).toEqual(["recognize", "clean"]);

    const request = t.host.aiRecords()[0]!.request;
    expect(request.temperature).toBe(0);
    const content = request.messages[0]!.content as AiContentPart[];
    expect(content[0]).toEqual({ type: "image", image });
    expect(content[1]!.type).toBe("text");

    expect(final.steps.recognize!.output!.text).toBe(FAKE_LATEX_REPLY);
    const latex = final.steps.clean!.output!.latex as string;
    expect(latex).toBe(FAKE_LATEX);
    expect(latex).not.toContain("```");
    expect(latex).not.toContain("$");

    // The props of the tool's view: latex, image, and the optional draft.
    const props = view.lastSnapshot()!.props;
    expect(props).toEqual({ latex: FAKE_LATEX, image, draft: FAKE_LATEX_REPLY });
  });

  it("lets the view fetch the screenshot as a data URL", async () => {
    t = makeHost();
    const image = t.host.images.put(PNG_BYTES, "image/png");
    const { view } = await runTool(t.host, "formula-latex", { kind: "image", image, source: "screenshot" });
    view.send({ type: "image", requestId: "img1", image, maxEdge: 400 });
    await view.waitFor((messages) => messages.some((m) => m.type === "result" && m.requestId === "img1"));
    const result = view.messages.find((m) => m.type === "result" && m.requestId === "img1");
    expect(result).toMatchObject({ ok: true, value: { url: `data:image/png;base64,${Buffer.from(PNG_BYTES).toString("base64")}` } });
  });

  it("shows the draft while the model is still answering", async () => {
    t = makeHost();
    const image = t.host.images.put(PNG_BYTES, "image/png");
    const { view } = await runTool(t.host, "formula-latex", { kind: "image", image, source: "screenshot" });
    const drafts = view.snapshots().filter((s) => s.state.status === "running" && typeof s.props.draft === "string" && s.props.latex === null);
    expect(drafts.length).toBeGreaterThan(0);
  });

  it("renders typed LaTeX without asking the AI", async () => {
    t = makeHost({ fake: { delayMs: 0, answer: () => { throw new Error("no AI call expected"); } } });
    const { final, view } = await runTool(t.host, "formula-latex", textInput("\\frac{a}{b} + x^2"));
    expect(final.status).toBe("done");
    expect(final.steps.clean!.output!.latex).toBe("\\frac{a}{b} + x^2");
    expect(view.lastSnapshot()!.props.image).toBeNull();
  });

  it("fails the clean step when the reply has no LaTeX", async () => {
    t = makeHost({ fake: { delayMs: 0, answer: () => "Sorry, I cannot read this image." } });
    const image = t.host.images.put(PNG_BYTES, "image/png");
    const { final } = await runTool(t.host, "formula-latex", { kind: "image", image, source: "screenshot" });
    expect(final.status).toBe("error");
    expect(final.error).toMatchObject({ code: "step_failed", step: "clean" });
  });
});
