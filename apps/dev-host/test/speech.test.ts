import { describe, expect, it } from "vitest";
import { speak, speakForPanel, stopSpeaking, type SpeechScope } from "../src/page/speech.ts";

function browser(): { calls: unknown[]; scope: SpeechScope } {
  const calls: unknown[] = [];
  class Utterance {
    lang = "";
    constructor(readonly text: string) {}
  }
  const speechSynthesis = {
    cancel: () => void calls.push("cancel"),
    speak: (utterance: { lang: string }) => void calls.push({ ...utterance }),
  };
  return { calls, scope: { speechSynthesis, SpeechSynthesisUtterance: Utterance } };
}

describe("the page's speak action", () => {
  it("cancels what is being read before it reads, with the language when there is one", () => {
    const { calls, scope } = browser();
    speak("Hello", "en-GB", scope);
    speak("你好", undefined, scope);
    expect(calls).toEqual(["cancel", { text: "Hello", lang: "en-GB" }, "cancel", { text: "你好", lang: "" }]);
  });

  it("only stops on empty text and when a panel closes", () => {
    const { calls, scope } = browser();
    speak(" \n", "en", scope);
    stopSpeaking(scope);
    expect(calls).toEqual(["cancel", "cancel"]);
  });

  it("neither reads nor stops for a panel that is no longer the open one", () => {
    const { calls, scope } = browser();
    speakForPanel("p-old", "p-new", "late", "en", scope);
    speakForPanel("p-old", "p-new", "", undefined, scope);
    speakForPanel("p-old", null, "late", undefined, scope);
    speakForPanel(null, null, "late", undefined, scope);
    expect(calls).toEqual([]);
    speakForPanel("p-new", "p-new", "Hello", "en", scope);
    expect(calls).toEqual(["cancel", { text: "Hello", lang: "en" }]);
  });

  it("does nothing in a browser without speech synthesis", () => {
    expect(() => speak("Hello", "en", {})).not.toThrow();
    expect(() => stopSpeaking({})).not.toThrow();
  });
});
