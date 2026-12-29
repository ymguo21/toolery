import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { headwordOf, SpeechControl, speakText } from "../src/page.ts";
import { speechDuration } from "../src/speech.ts";
import { harness, key, snapshot } from "../src/testing.ts";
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
      ["你好 nǐ hǎo", "你好"],
      ["苹果（píngguǒ）", "苹果"],
      ["行 /háng/, /xíng/", "行"],
      ["绿色 lǜsè", "绿色"],
    ];
    for (const [heading, word] of cases) expect(headwordOf(heading), heading).toBe(word);
  });

  it("leaves other headings alone", () => {
    for (const heading of ["", "Summary", "Files in /etc/", "The /usr/bin/env line", "Input/output", "/rʌn/", "苹果 Apple", "要点", "数组 [1, 2]", "See [docs]"]) {
      expect(headwordOf(heading), heading).toBeNull();
    }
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
    expect(root.querySelector('button[data-command="speak"] .tb-cmd-label')?.textContent).toBe("Stop reading");
    // A snapshot that changes nothing keeps the one button and its state.
    h.push(snapshot({ props: { text: ENTRY, speak: "ran" }, actions: ["copy", "speak"], locale: "zh-Hans" }));
    expect(root.querySelectorAll(".tb-speak-btn")).toHaveLength(1);
    expect(headword()!.title).toBe("停止朗读");
    headword()!.click();
    expect(headword()!.classList.contains("tb-speaking")).toBe(false);
    expect(command(h)?.label).toBe("朗读");
    expect(spoken(h)).toEqual([{ text: "run" }, { text: "" }]);
  });

  it("reads the selection, else the headword, else the speak prop, else the result, on ⌥⌘S", () => {
    const h = mount();
    const actions: ("copy" | "speak")[] = ["copy", "speak"];
    const press = (): void => {
      key("s", { mod: true, alt: true });
      expect(command(h)).toMatchObject({ label: "Stop reading", icon: "cancel" });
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
