import { afterEach, describe, expect, it } from "vitest";
import { harness, snapshot, tick } from "../src/testing.ts";
import { startMarkdownView } from "../views/markdown/app.ts";
import { layOutEntry } from "../views/markdown/entry.ts";

describe("a dictionary entry in core/markdown", () => {
  let root: HTMLElement;
  let stop: () => void;
  const mount = (): ReturnType<typeof harness> => {
    root = document.createElement("div");
    document.body.append(root);
    const h = harness();
    stop = startMarkdownView(root, h.view);
    return h;
  };
  const content = (): HTMLElement => root.querySelector<HTMLElement>(".tb-markdown-card > .tb-content")!;
  const texts = (selector: string): string[] => [...content().querySelectorAll(selector)].map((node) => node.textContent ?? "");

  afterEach(() => {
    stop();
    root.remove();
  });

  const ENTRY = "### run /rʌn/\n\n- *verb* to move fast\n- *noun* an act of running\n\n**Examples**\nI *run* every day.\n我每天跑步。\n\nHe went for a run.\n他去跑步了。";

  it("sets off the pronunciation, the parts of speech, and the examples with their translations", () => {
    const h = mount();
    h.push(snapshot({ props: { text: ENTRY } }));
    expect(content().classList.contains("tb-entry")).toBe(true);
    expect(root.querySelector("h3")!.textContent).toBe("run /rʌn/");
    expect(texts(".tb-entry-sound")).toEqual([" /rʌn/"]);
    expect(content().querySelectorAll("ul.tb-entry-senses")).toHaveLength(1);
    const examples = [...content().querySelectorAll(".tb-entry-example")];
    expect(examples.map((block) => block.textContent?.trim())).toEqual(["Examples\nI run every day.\n我每天跑步。", "He went for a run.\n他去跑步了。"]);
    expect(examples.map((block) => block.classList.contains("tb-entry-example-first"))).toEqual([true, false]);
    expect(examples.map((block) => block.classList.contains("tb-entry-example-last"))).toEqual([false, true]);
    expect(texts(".tb-entry-translation")).toEqual(["我每天跑步。", "他去跑步了。"]);
  });

  it("goes by the form of the entry, not its words, and takes only the pronunciation out of the heading", () => {
    const h = mount();
    h.push(snapshot({ props: { text: "### tomato UK /təˈmɑːtəʊ/\n\n- *名词* 番茄\n\n**例句**\n\n- A ripe tomato.\n  熟透的番茄。" } }));
    expect(texts(".tb-entry-sound")).toEqual([" UK /təˈmɑːtəʊ/"]);
    expect(content().querySelectorAll(".tb-entry-example")).toHaveLength(2);
    expect(content().querySelectorAll(".tb-entry-senses")).toHaveLength(1);
    expect(texts(".tb-entry-translation")).toEqual(["熟透的番茄。"]);
  });

  it("takes a label with its colon outside the bold text for a label, not for the first sentence", () => {
    const h = mount();
    for (const label of ["**Examples**:", "**例句**：", "**Examples:**", "**Examples** :"]) {
      h.push(snapshot({ props: { text: ENTRY.replace("**Examples**", label) } }));
      expect(texts(".tb-entry-translation"), label).toEqual(["我每天跑步。", "他去跑步了。"]);
    }
    // Bold text that opens a sentence is no label.
    h.push(snapshot({ props: { text: ENTRY.replace("**Examples**\nI *run* every day.", "**Run** every day.") } }));
    expect(texts(".tb-entry-translation")).toEqual(["我每天跑步。", "他去跑步了。"]);
  });

  it("takes the layout off unchanged blocks when the heading stops being a headword", () => {
    const h = mount();
    h.push(snapshot({ props: { text: ENTRY } }));
    const list = content().querySelector("ul")!;
    expect(list.classList.contains("tb-entry-senses")).toBe(true);
    layOutEntry(content(), () => null);
    expect(content().querySelector("ul")).toBe(list);
    expect(content().classList.contains("tb-entry")).toBe(false);
    expect(content().querySelector(".tb-entry-senses, .tb-entry-example")).toBeNull();
    layOutEntry(content(), () => "run");
    expect(list.classList.contains("tb-entry-senses")).toBe(true);
    expect(texts(".tb-entry-translation")).toEqual(["我每天跑步。", "他去跑步了。"]);
  });

  it("follows the entry as it streams, and stays off ordinary answers", async () => {
    const h = mount();
    const push = async (text: string): Promise<void> => {
      h.push(snapshot({ status: "running", props: { text } }));
      await tick(150);
    };
    await push("### run");
    expect(content().classList.contains("tb-entry")).toBe(false);
    for (const end of [ENTRY.indexOf("我每") + 2, ENTRY.length]) {
      await push(ENTRY.slice(0, end));
      expect(content().querySelectorAll(".tb-entry-example-last")).toHaveLength(1);
      expect(content().querySelectorAll(".tb-entry-sound")).toHaveLength(1);
    }
    h.push(snapshot({ props: { text: "### Summary\n\n- *Note* this\n\n**Examples**\none\ntwo" } }));
    expect(content().classList.contains("tb-entry")).toBe(false);
    expect(content().querySelector(".tb-entry-example, .tb-entry-senses, .tb-entry-sound, .tb-entry-translation")).toBeNull();
    // A dictionary heading further down does not make the whole answer an entry.
    h.push(snapshot({ props: { text: "# Words\n\n### run /rʌn/\n\n- *verb* to move fast" } }));
    expect(content().classList.contains("tb-entry")).toBe(false);
  });
});
