import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_TRANSLATION } from "../src/fake-ai.ts";
import { makeHost, REPO_ROOT, runTool, textInput, type TestHost } from "./helpers.ts";

const prompt = (file: string): string => readFileSync(join(REPO_ROOT, "tools/translate/prompts", file), "utf8");
/** The first sentence of a prompt file, which has no placeholders before its first "{{". */
const opening = (file: string): string => prompt(file).split("{{")[0]!;

describe("translate tool", () => {
  let t: TestHost;
  afterEach(() => t.cleanup());

  it("runs a sentence through every step and gives the view the agreed props", async () => {
    t = makeHost();
    const { final, view } = await runTool(t.host, "translate", textInput("The quick brown fox jumps over the lazy dog."));
    expect(final.status).toBe("done");
    expect(Object.keys(final.steps)).toEqual(["normalize", "detect", "target", "prompt", "translate"]);
    for (const step of Object.values(final.steps)) expect(step.status).toBe("done");

    const s = final.steps;
    expect(s.normalize!.output).toMatchObject({ text: "The quick brown fox jumps over the lazy dog.", changed: false });
    expect(Array.isArray(s.normalize!.output!.paragraphs)).toBe(true);
    expect(s.detect!.output).toMatchObject({ language: "en", kind: "sentence" });
    expect(s.target!.output).toMatchObject({ target: "zh-Hans" });
    expect(s.prompt!.output).toMatchObject({ mode: "translate" });
    expect(s.translate!.output).toEqual({ text: FAKE_TRANSLATION, reasoning: null, finishReason: "stop" });

    // The props of the tool's view: source, translation, reasoning, sourceLanguage, targetLanguage, kind.
    const props = view.lastSnapshot()!.props;
    expect(props).toEqual({
      source: "The quick brown fox jumps over the lazy dog.",
      translation: FAKE_TRANSLATION,
      reasoning: null,
      sourceLanguage: "en",
      targetLanguage: "zh-Hans",
      kind: "sentence",
    });
    expect(view.lastSnapshot()!.tool).toMatchObject({ id: "translate", name: "Translate" });
    expect(view.lastSnapshot()!.tool.actions).toEqual(["copy", "replace-selection", "speak", "close"]);
  });

  it("uses the translation prompt for a single word as for a sentence", async () => {
    t = makeHost();
    const { final } = await runTool(t.host, "translate", textInput("serendipity"));
    await runTool(t.host, "translate", textInput("I would like to book a table for two, please."));
    expect(final.steps.detect!.output).toMatchObject({ kind: "word" });
    expect(final.steps.prompt!.output).toMatchObject({ mode: "translate" });
    const [word, sentence] = t.host.aiRecords();
    expect(word!.request.system).toContain(opening("translate.system.md"));
    expect(word!.request.temperature).toBe(0.2);
    expect(sentence!.request.system).toBe(word!.request.system);
    // The user text travels in the user message, filled into the template.
    expect(JSON.stringify(word!.request.messages)).toContain("serendipity");
  });

  it("translates a screenshot from the image, and edited text as text", async () => {
    t = makeHost();
    const image = { id: "shot-1", mime: "image/png", width: 800, height: 400 };
    const ocrText = "The MMD distance between two feature sets is computed with an RBF kernel: k（2,g） =exp（-M|2-g|1）";
    const ocr = { text: ocrText, lines: [], languages: ["zh-Hans", "en-US"] };
    const { final, run } = await runTool(t.host, "translate", { kind: "text", text: ocrText, source: "screenshot", ocr, image });
    expect(final.status).toBe("done");
    expect(final.steps.prompt!.output).toMatchObject({ mode: "screenshot", image });
    const shot = t.host.aiRecords()[0]!.request;
    expect(shot.system).toContain(opening("screenshot.system.md"));
    expect(JSON.stringify(shot.messages)).toContain('"type":"image"');
    expect(JSON.stringify(shot.messages)).not.toContain("RBF kernel");

    const edited = await run.rerun({ text: "The kernel is an RBF kernel." }).done;
    expect(edited.steps.prompt!.output).toMatchObject({ mode: "translate", image: null });
    const text = t.host.aiRecords()[1]!.request;
    expect(JSON.stringify(text.messages)).not.toContain('"type":"image"');
  });

  it("joins lines broken by layout before translating", async () => {
    t = makeHost();
    const text = "The development host runs the portable core in\nNode and uses a web page in place of the native\napp, so tools can be tried on any system.";
    const { final } = await runTool(t.host, "translate", textInput(text));
    const normalized = final.steps.normalize!.output!;
    expect(normalized.changed).toBe(true);
    expect(normalized.text).toBe(text.replace(/\n/g, " "));
    const request = t.host.aiRecords()[0]!.request;
    expect(JSON.stringify(request.messages)).toContain("portable core in Node and uses");
  });

  it("keeps the line breaks when the parameter is off", async () => {
    t = makeHost({}, { toolParams: { translate: { removeLineBreaks: false } } });
    const text = "first line of a paragraph that goes on\nsecond line of a paragraph that goes on";
    const { final } = await runTool(t.host, "translate", textInput(text));
    expect(final.steps.normalize!.output!.text).toContain("\n");
  });

  it("picks the target language automatically from the user's languages", async () => {
    t = makeHost();
    const english = await runTool(t.host, "translate", textInput("Where is the train station?"));
    expect(english.final.steps.target!.output!.target).toBe("zh-Hans");
    const chinese = await runTool(t.host, "translate", textInput("今天天气很好，我们去公园散步吧。"));
    expect(chinese.final.steps.detect!.output!.language).toMatch(/^zh/);
    expect(chinese.final.steps.target!.output!.target).toBe("en");
    expect(chinese.view.lastSnapshot()!.props.targetLanguage).toBe("en");
    const japanese = await runTool(t.host, "translate", textInput("これは日本語の文章です。"));
    expect(japanese.final.steps.target!.output!.target).toBe("zh-Hans");
  });

  it("follows an explicit target and a rerun with a new target from the view", async () => {
    t = makeHost({}, { toolParams: { translate: { target: "zh-Hans" } } });
    const { run, view, final } = await runTool(t.host, "translate", textInput("Good morning, everyone."));
    expect(final.steps.target!.output!.target).toBe("zh-Hans");
    view.send({ type: "rerun", params: { target: "en" } });
    const next = await run.current.done;
    expect(run.current).not.toBe(run);
    expect(next.status).toBe("done");
    expect(next.steps.target!.output!.target).toBe("en");
  });

  it("streams the translation to the view before the run ends", async () => {
    t = makeHost();
    const { view } = await runTool(t.host, "translate", textInput("Streaming should be visible."));
    const partial = view
      .snapshots()
      .filter((s) => s.state.status === "running" && typeof s.props.translation === "string")
      .map((s) => s.props.translation as string);
    expect(partial.length).toBeGreaterThan(1);
    expect(partial.some((p) => p.length > 0 && p.length < FAKE_TRANSLATION.length)).toBe(true);
    for (const p of partial) expect(FAKE_TRANSLATION.startsWith(p)).toBe(true);
  });

  it("passes copy and replace-selection to the page and refuses actions the manifest does not list", async () => {
    t = makeHost();
    const { view } = await runTool(t.host, "translate", textInput("Hello there."));
    const replaced = await view.act("replace-selection", { text: FAKE_TRANSLATION });
    expect(replaced.result.ok).toBe(true);
    expect(t.page.actions).toMatchObject([{ action: "replace-selection", payload: { text: FAKE_TRANSLATION }, toolId: "translate" }]);
    expect((await view.act("speak", { text: FAKE_TRANSLATION, language: "zh-Hans" })).result.ok).toBe(true);
    expect(t.page.actions[1]).toMatchObject({ action: "speak", payload: { text: FAKE_TRANSLATION, language: "zh-Hans" }, toolId: "translate" });
    const refused = await view.act("open-url", { url: "https://example.com" });
    expect(refused.result).toMatchObject({ ok: false, error: { code: "permission_denied" } });
    expect(t.page.actions).toHaveLength(2);
  });

  it("rejects an image input, which this tool does not take", async () => {
    t = makeHost();
    const ref = t.host.images.put(new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...new Array(30).fill(0)]), "image/png");
    const { final } = await runTool(t.host, "translate", { kind: "image", image: ref, source: "screenshot" });
    expect(final.status).toBe("error");
    expect(final.error!.code).toBe("unsupported_input");
  });
});
