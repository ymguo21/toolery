import { afterEach, describe, expect, it } from "vitest";
import type { FollowUpState } from "@toolery/protocol";
import { FollowUpThread } from "../src/follow-up.ts";
import { harness, snapshot, tick } from "../src/testing.ts";
import { startMarkdownView } from "../views/markdown/app.ts";

const thread = (change: Partial<FollowUpState> = {}): FollowUpState => ({
  mode: "thread",
  placeholder: "Ask about it",
  available: true,
  turns: [],
  pending: null,
  ...change,
});

let root: HTMLElement;
let stop: (() => void) | null = null;

afterEach(() => {
  stop?.();
  stop = null;
  root?.remove();
});

function mountThread() {
  root = document.createElement("div");
  document.body.appendChild(root);
  const h = harness();
  const component = new FollowUpThread(h.view);
  root.append(component.element);
  stop = () => component.destroy();
  return { h, component, push: (followUp?: FollowUpState, locale = "en") => component.update(snapshot({ followUp, locale })) };
}

const questions = (): string[] => [...root.querySelectorAll(".tb-thread-question")].map((n) => n.textContent ?? "");
const answers = (): string[] => [...root.querySelectorAll<HTMLElement>(".tb-thread-answer")].map((n) => (n.hidden ? "(hidden)" : (n.textContent ?? "").trim()));
const statuses = (): string[] => [...root.querySelectorAll<HTMLElement>(".tb-thread-status")].map((n) => (n.hidden ? "" : (n.textContent ?? "")));

describe("FollowUpThread", () => {
  it("is hidden without a thread follow-up, without turns, and for revise", () => {
    const { component, push } = mountThread();
    push(undefined);
    expect(component.element.hidden).toBe(true);
    push(thread());
    expect(component.element.hidden).toBe(true);
    push({ ...thread({ turns: [{ instruction: "x", output: { text: "y" } }] }), mode: "revise" });
    expect(component.element.hidden).toBe(true);
    expect(questions()).toEqual([]);
  });

  it("draws each question and each answer as Markdown, in order", () => {
    const { component, push } = mountThread();
    push(
      thread({
        turns: [
          { instruction: "Why?\nReally?", output: { text: "Because of **grammar**." } },
          { instruction: "And then?", output: { text: "- one\n- two" } },
        ],
      }),
    );
    expect(component.element.hidden).toBe(false);
    expect(component.element.getAttribute("aria-label")).toBe("Follow-up questions");
    expect(questions()).toEqual(["Why?\nReally?", "And then?"]);
    expect(root.querySelector(".tb-thread-answer strong")?.textContent).toBe("grammar");
    expect(root.querySelectorAll(".tb-thread-answer li")).toHaveLength(2);
    expect(statuses()).toEqual(["", ""]);
  });

  it("streams the pending answer, then keeps the same element as a completed turn", async () => {
    const { push } = mountThread();
    push(thread({ pending: { instruction: "Why?", status: "running" } }));
    expect(questions()).toEqual(["Why?"]);
    expect(answers()).toEqual(["(hidden)"]);
    expect(statuses()).toEqual(["Answering…"]);
    expect(root.querySelector(".tb-thread-status .tb-spinner")).not.toBeNull();
    push(thread({ pending: { instruction: "Why?", status: "running", output: { text: "Because **gram" } } }));
    await tick(40);
    expect(statuses()).toEqual([""]);
    expect(root.querySelector(".tb-thread-answer strong")?.textContent).toBe("gram");
    const element = root.querySelector(".tb-thread-turn");
    push(thread({ turns: [{ instruction: "Why?", output: { text: "Because **grammar**." } }] }));
    await tick(40);
    expect(root.querySelector(".tb-thread-turn")).toBe(element);
    expect(root.querySelectorAll(".tb-thread-turn")).toHaveLength(1);
    expect(answers()).toEqual(["Because grammar."]);
  });

  it("shows why an answer failed or that it was stopped, in the interface language", () => {
    const { push } = mountThread();
    const turns = [{ instruction: "Q1", output: { text: "A1" } }];
    push(thread({ turns, pending: { instruction: "Q2", status: "error", error: { code: "network", message: "offline" }, output: { text: "Par" } } }));
    expect(questions()).toEqual(["Q1", "Q2"]);
    expect(answers()).toEqual(["A1", "Par"]);
    expect(statuses()).toEqual(["", "Could not reach the AI service. Check the network connection."]);
    expect(root.querySelector(".tb-thread-error")).not.toBeNull();
    push(thread({ turns, pending: { instruction: "Q2", status: "error", error: { code: "cancelled", message: "Cancelled" } } }), "zh-Hans");
    expect(statuses()).toEqual(["", "已停止。"]);
    expect(root.querySelector(".tb-thread-error")).toBeNull();
    push(thread({ turns, pending: { instruction: "Q3", status: "running" } }), "zh-Hans");
    expect(questions()).toEqual(["Q1", "Q3"]);
    expect(statuses()).toEqual(["", "正在回答…"]);
  });

  it("scrolls a new question into view when it appears, not on every streamed part", () => {
    const scrolled: Element[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this);
    };
    try {
      const { push } = mountThread();
      push(thread({ turns: [{ instruction: "Q1", output: { text: "A1" } }] }));
      expect(scrolled).toHaveLength(0);
      push(thread({ turns: [{ instruction: "Q1", output: { text: "A1" } }], pending: { instruction: "Q2", status: "running" } }));
      expect(scrolled).toHaveLength(1);
      expect(scrolled[0]?.querySelector(".tb-thread-question")?.textContent).toBe("Q2");
      push(thread({ turns: [{ instruction: "Q1", output: { text: "A1" } }], pending: { instruction: "Q2", status: "running", output: { text: "Par" } } }));
      push(thread({ turns: [{ instruction: "Q1", output: { text: "A1" } }], pending: { instruction: "Q2", status: "running", output: { text: "Partial" } } }));
      push(thread({ turns: [{ instruction: "Q1", output: { text: "A1" } }, { instruction: "Q2", output: { text: "Done" } }] }));
      expect(scrolled).toHaveLength(1);
      push(thread({ turns: [{ instruction: "Q1", output: { text: "A1" } }, { instruction: "Q2", output: { text: "Done" } }], pending: { instruction: "Q3", status: "running" } }));
      expect(scrolled).toHaveLength(2);
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("empties when the conversation is cleared", () => {
    const { component, push } = mountThread();
    push(thread({ turns: [{ instruction: "Q1", output: { text: "A1" } }], pending: { instruction: "Q2", status: "running" } }));
    push(thread());
    expect(component.element.hidden).toBe(true);
    expect(component.element.children).toHaveLength(0);
  });
});

describe("core/markdown with a follow-up", () => {
  function mountMarkdown() {
    root = document.createElement("div");
    document.body.appendChild(root);
    const h = harness();
    stop = startMarkdownView(root, h.view);
    return h;
  }

  it("keeps the result on top and the conversation below it; copy still copies the result", () => {
    const h = mountMarkdown();
    h.push(snapshot({ props: { text: "The **result**." }, followUp: thread({ turns: [{ instruction: "Why?", output: { text: "Because." } }] }) }));
    const view = root.querySelector(".tb-markdown-view")!;
    const children = [...view.children];
    const card = root.querySelector(".tb-markdown-card")!;
    const section = root.querySelector(".tb-thread")!;
    expect(children.indexOf(card)).toBeLessThan(children.indexOf(section));
    expect(card.querySelector("strong")?.textContent).toBe("result");
    expect(section.textContent).toContain("Because.");
    expect(root.querySelector("textarea, input")).toBeNull();
    h.command("copy");
    expect(h.actions("copy")[0]!.payload).toEqual({ text: "The **result**." });
  });

  it("in revise mode draws only the new version, which arrives as a new run", async () => {
    const h = mountMarkdown();
    const revise = { ...thread(), mode: "revise" as const };
    h.push(snapshot({ props: { text: "Version one." }, followUp: revise }));
    h.push(snapshot({ runId: "run-2", status: "running", props: { text: null }, followUp: { ...revise, pending: { instruction: "shorter", status: "running" } } }));
    expect(root.querySelector<HTMLElement>(".tb-status")?.hidden).toBe(false);
    h.push(snapshot({ runId: "run-2", props: { text: "V1." }, followUp: { ...revise, turns: [{ instruction: "shorter", output: { text: "V1." } }] } }));
    await tick(40);
    expect(root.querySelector(".tb-content")?.textContent?.trim()).toBe("V1.");
    expect(root.querySelector<HTMLElement>(".tb-thread")?.hidden).toBe(true);
    h.command("copy");
    expect(h.actions("copy")[0]!.payload).toEqual({ text: "V1." });
  });
});

describe("view-bridge", () => {
  it("sends a follow-up as the view's message", () => {
    const h = harness();
    h.view.followUp("Why?");
    expect(h.sent.at(-1)).toEqual({ type: "follow-up", instruction: "Why?" });
  });
});
