import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { headwordOf, renderedText, selectedText, SpeechControl, speakText } from "../src/page.ts";
import { speechDuration } from "../src/speech.ts";
import { harness, key, snapshot, tick } from "../src/testing.ts";
import { startMarkdownView } from "../views/markdown/app.ts";

describe("headwordOf", () => {
  it("takes the word before a pronunciation", () => {
    const cases: [heading: string, word: string][] = [
      ["run /rʌn/", "run"],
      ["serendipity /ˌserənˈdɪpəti/", "serendipity"],
      ["tomato UK /təˈmɑːtəʊ/ US /təˈmeɪtoʊ/", "tomato"],
      ["take off (phrasal verb) /teɪk ˈɒf/", "take off"],
      ["schedule: [ˈʃedjuːl]", "schedule"],
      ["bed /bed/", "bed"],
      // The only phonetic letter is one that words and formulas use too.
      ["breath /breθ/", "breath"],
      ["health [helθ]", "health"],
      ["deux /dø/", "deux"],
      ["ich /iç/", "ich"],
      ["saber /saβer/", "saber"],
      ["Bach (/bax/, /baχ/)", "Bach"],
      // Several pronunciations, some without a phonetic letter.
      ["read /red/, /riːd/", "read"],
      ["hit /hit/ UK, /hit/ US", "hit"],
      ["bed /bed/ (noun)", "bed"],
      ["你好 nǐ hǎo", "你好"],
      ["苹果（píngguǒ）", "苹果"],
      ["行 /háng/, /xíng/", "行"],
      ["绿色 lǜsè", "绿色"],
    ];
    for (const [heading, word] of cases) expect(headwordOf(heading), heading).toBe(word);
  });

  it("leaves other headings alone", () => {
    for (const heading of ["", "Summary", "Files in /etc/", "The /usr/bin/env line", "Input/output", "/rʌn/", "苹果 Apple", "要点", "数组 [1, 2]", "See [docs]", "α/β/γ ratio", "Rotation [θ in radians]", "Angle [θ]", "Cut /etc/ or /usr/ out"]) {
      expect(headwordOf(heading), heading).toBeNull();
    }
  });
});

it("headwordOf stays fast on a heading with a long line of dashes", () => {
  const started = Date.now();
  expect(headwordOf(`a${"-".repeat(200)}b /rʌn/`)).toMatch(/^a-+b$/);
  expect(Date.now() - started).toBeLessThan(500);
});

describe("selectedText", () => {
  it("takes the selected part of the text field that has the focus, else selected page text", () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>page text</p><textarea></textarea><input type='text'><input type='checkbox'>";
    const outside = document.createElement("textarea");
    document.body.append(root, outside);
    const [area, input, box] = [root.querySelector("textarea")!, root.querySelector<HTMLInputElement>("[type=text]")!, root.querySelector<HTMLInputElement>("[type=checkbox]")!];
    for (const field of [area, input, outside]) {
      field.value = "one two three";
      field.focus();
      field.setSelectionRange(3, 8);
      expect(selectedText(root)).toBe(field === outside ? "" : "two");
      field.setSelectionRange(3, 3);
      expect(selectedText(root)).toBe("");
    }
    box.focus();
    expect(selectedText(root)).toBe("");
    const range = document.createRange();
    range.selectNodeContents(root.querySelector("p")!);
    document.getSelection()!.addRange(range);
    expect(selectedText(root)).toBe("page text");
    document.getSelection()!.removeAllRanges();
    root.remove();
    outside.remove();
  });
});

describe("renderedText", () => {
  it("is the text as shown, one line per block, without the buttons", () => {
    const content = document.createElement("div");
    content.innerHTML = "<div><h3>run <button>Read</button></h3>\n</div><div> </div><div><p>See <a href='#'>this</a></p></div>";
    expect(renderedText(content)).toBe("run\nSee this");
  });
});

describe("speakText", () => {
  it("asks the host only when the manifest allows it, and leaves an undetermined language out", async () => {
    const h = harness();
    expect(await speakText(h.view, snapshot({ actions: ["copy"] }), "hi")).toBe(false);
    expect(await speakText(h.view, null, "hi")).toBe(false);
    expect(h.actions("speak")).toHaveLength(0);
    const spoken = speakText(h.view, snapshot({ actions: ["speak"] }), "hi", "en-GB");
    h.answer("action", null);
    expect(await spoken).toBe(true);
    void speakText(h.view, snapshot({ actions: ["speak"] }), "hi", "und");
    expect(h.actions("speak").map((m) => m.payload)).toEqual([{ text: "hi", language: "en-GB" }, { text: "hi" }]);
  });
});

describe("SpeechControl", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("starts, switches, stops, and ends by itself after about the reading time", () => {
    const h = harness();
    h.push(snapshot({ actions: ["speak"] }));
    const seen: (string | null)[] = [];
    const speech = new SpeechControl(h.view, () => seen.push(speech.speaking));
    speech.toggle("a", "  ");
    speech.toggle("a", "one");
    speech.toggle("b", "two", "en");
    speech.toggle("b", "two", "en");
    expect(h.actions("speak").map((m) => m.payload)).toEqual([{ text: "one" }, { text: "two", language: "en" }, { text: "" }]);
    expect(seen).toEqual(["a", "b", null]);
    speech.toggle("a", "one");
    vi.advanceTimersByTime(speechDuration("one"));
    expect(speech.speaking).toBeNull();
    // It ended by itself: nothing to stop, and the next press reads again.
    speech.toggle("a", "one");
    expect(h.actions("speak").slice(3).map((m) => m.payload)).toEqual([{ text: "one" }, { text: "one" }]);
  });

  it("counts a Chinese character as longer than a letter", () => {
    expect(speechDuration("你好你好")).toBeGreaterThan(speechDuration("abcd"));
  });
});

describe("core/markdown reading aloud", () => {
  const ENTRY = "past tense of *run*\n\n### run /rʌn/\n\n- *verb* to move fast";
  let root: HTMLElement;
  let stop: () => void;
  const mount = (): ReturnType<typeof harness> => {
    root = document.createElement("div");
    document.body.append(root);
    const h = harness();
    stop = startMarkdownView(root, h.view);
    return h;
  };
  const headword = (): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>("h3 .tb-speak-headword");
  const command = (h: ReturnType<typeof harness>) => h.commands()?.commands.find((c) => c.id === "speak");
  const spoken = (h: ReturnType<typeof harness>) => h.actions("speak").map((m) => m.payload);

  afterEach(() => {
    document.getSelection()!.removeAllRanges();
    stop();
    root.remove();
  });

  it("offers nothing to a tool that may not speak", () => {
    const h = mount();
    h.push(snapshot({ props: { text: ENTRY, speak: "ran" } }));
    expect(root.querySelector(".tb-speak-btn")).toBeNull();
    expect(command(h)).toBeUndefined();
    key("s", { mod: true, alt: true });
    expect(spoken(h)).toEqual([]);
  });

  it("reads the headword from a button in its heading, and stops on a second click", () => {
    const h = mount();
    h.push(snapshot({ props: { text: ENTRY, speak: "ran" }, actions: ["copy", "speak"] }));
    expect(root.querySelectorAll(".tb-speak-btn")).toHaveLength(1);
    expect(root.querySelector("h3")!.textContent).toBe("run /rʌn/");
    expect(headword()!.title).toBe("Read aloud");
    headword()!.click();
    expect(headword()!.classList.contains("tb-speaking")).toBe(true);
    expect(headword()!.getAttribute("aria-label")).toBe("Stop reading");
    expect(command(h)?.label).toBe("Stop reading");
    // The heading's own button says and does this, so the toolbar has none; ⌥⌘S still works.
    expect(command(h)?.toolbar).toBe(false);
    expect(root.querySelector('button[data-command="speak"]')).toBeNull();
    // A snapshot that changes nothing keeps the one button and its state.
    h.push(snapshot({ props: { text: ENTRY, speak: "ran" }, actions: ["copy", "speak"], locale: "zh-Hans" }));
    expect(root.querySelectorAll(".tb-speak-btn")).toHaveLength(1);
    expect(headword()!.title).toBe("停止朗读");
    headword()!.click();
    expect(headword()!.classList.contains("tb-speaking")).toBe(false);
    expect(command(h)?.label).toBe("朗读");
    expect(spoken(h)).toEqual([{ text: "run" }, { text: "" }]);
  });

  it("has a toolbar button only without a headword button, or to stop what that button does not read", () => {
    const h = mount();
    const actions: ("copy" | "speak")[] = ["copy", "speak"];
    h.push(snapshot({ props: { text: "A plain answer." }, actions }));
    expect(command(h)?.toolbar).toBeUndefined();
    h.push(snapshot({ props: { text: ENTRY }, actions }));
    expect(command(h)?.toolbar).toBe(false);
    const range = document.createRange();
    range.selectNodeContents(root.querySelector("li")!);
    document.getSelection()!.addRange(range);
    key("s", { mod: true, alt: true });
    // The selection is read: the heading's button offers to read the word, so Stop goes on the toolbar.
    expect(headword()!.classList.contains("tb-speaking")).toBe(false);
    expect(command(h)).toMatchObject({ label: "Stop reading", icon: "stop-speak" });
    expect(command(h)?.toolbar).toBeUndefined();
    root.querySelector<HTMLButtonElement>('button[data-command="speak"]')!.click();
    expect(command(h)?.toolbar).toBe(false);
    expect(spoken(h).map((p) => p.text)).toEqual(["verb to move fast", ""]);
    // The headword itself: its own button stops it.
    document.getSelection()!.removeAllRanges();
    key("s", { mod: true, alt: true });
    expect(headword()!.classList.contains("tb-speaking")).toBe(true);
    expect(command(h)?.toolbar).toBe(false);
  });

  it("takes the toolbar button away when a later streaming render draws the headword", async () => {
    const h = mount();
    h.push(snapshot({ status: "running", props: { text: "### run" }, actions: ["speak"] }));
    expect(command(h)?.toolbar).toBeUndefined();
    h.push(snapshot({ status: "running", props: { text: "### run /rʌn/" }, actions: ["speak"] }));
    await tick(150);
    expect(command(h)?.toolbar).toBe(false);
  });

  it("labels both states of the headword button without adding to the heading's text", () => {
    const h = mount();
    h.push(snapshot({ props: { text: ENTRY }, actions: ["speak"], locale: "zh-Hans" }));
    const labels = (): (string | null)[] => [...headword()!.querySelectorAll("[data-label]")].map((face) => face.getAttribute("data-label"));
    // Both are always there, so the button is as wide as the longer one.
    expect(labels()).toEqual(["朗读", "停止"]);
    headword()!.click();
    expect(labels()).toEqual(["朗读", "停止"]);
    expect(headword()!.getAttribute("aria-label")).toBe("停止朗读");
    expect(root.querySelector("h3")!.textContent).toBe("run /rʌn/");
  });

  it("reads the selection, else the headword, else the speak prop, else the result, on ⌥⌘S", () => {
    const h = mount();
    const actions: ("copy" | "speak")[] = ["copy", "speak"];
    const press = (): void => {
      key("s", { mod: true, alt: true });
      expect(command(h)).toMatchObject({ label: "Stop reading", icon: "stop-speak" });
      key("s", { mod: true, alt: true });
      expect(command(h)).toMatchObject({ label: "Read aloud", icon: "speak", shortcut: { key: "s", mod: true, alt: true } });
    };
    h.push(snapshot({ props: { text: ENTRY, speak: "ran" }, actions }));
    const range = document.createRange();
    range.selectNodeContents(root.querySelector("li")!);
    document.getSelection()!.addRange(range);
    press();
    document.getSelection()!.removeAllRanges();
    press();
    h.push(snapshot({ props: { text: "A plain answer.", speak: " Some text " }, actions }));
    press();
    h.push(snapshot({ props: { text: "**One.**\n\nTwo." }, actions }));
    press();
    expect(spoken(h).map((p) => p.text).filter(Boolean)).toEqual(["verb to move fast", "run", "Some text", "One.\nTwo."]);
  });

  it("gives a heading its button when a later streaming render draws it, without another snapshot", async () => {
    const h = mount();
    const push = (text: string): void => h.push(snapshot({ status: "running", props: { text }, actions: ["speak"] }));
    push("### run");
    expect(headword()).toBeNull();
    push("### run /rʌn/");
    await tick(150);
    expect(root.querySelector("h3")!.textContent).toBe("run /rʌn/");
    headword()!.click();
    // The heading is drawn again while its word is read: the new button still says so.
    push("### run /rʌn/ (verb)");
    await tick(150);
    expect(root.querySelector("h3")!.textContent).toBe("run /rʌn/ (verb)");
    expect(root.querySelectorAll(".tb-speak-btn")).toHaveLength(1);
    expect(headword()!.classList.contains("tb-speaking")).toBe(true);
  });

  it("does not offer to read a result of only whitespace", () => {
    const h = mount();
    h.push(snapshot({ props: { text: " \n " }, actions: ["speak"] }));
    expect(command(h)?.enabled).toBe(false);
  });

  it("shows an icon of its own beside Cancel while it reads during a run", () => {
    const h = mount();
    h.push(snapshot({ status: "running", props: { text: "Some", speak: "ran" }, actions: ["speak"] }));
    h.command("speak");
    const icons = h.commands()!.commands.filter((c) => c.toolbar !== false && c.id !== "copy").map((c) => [c.id, c.icon]);
    expect(icons).toEqual([["cancel", "cancel"], ["speak", "stop-speak"]]);
  });

  it("can read the source before the answer arrives, and is disabled with nothing to read", () => {
    const h = mount();
    h.push(snapshot({ status: "running", props: { text: null, speak: "ran" }, actions: ["speak"] }));
    expect(command(h)?.enabled).toBeUndefined();
    h.command("speak");
    expect(spoken(h)).toEqual([{ text: "ran" }]);
    h.command("speak");
    h.push(snapshot({ status: "running", props: { text: null, speak: null }, actions: ["speak"] }));
    expect(command(h)?.enabled).toBe(false);
  });
});
