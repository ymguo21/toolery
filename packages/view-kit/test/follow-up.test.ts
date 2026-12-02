import { afterEach, describe, expect, it } from "vitest";
import type { FollowUpState } from "@toolery/protocol";
import { FollowUpThread } from "../src/follow-up.ts";
import { markdownAnswers } from "../src/markdown-parts.ts";
import { harness, snapshot, tick } from "../src/testing.ts";
import { startMarkdownView } from "../views/markdown/app.ts";

const conversation = (change: Partial<FollowUpState> = {}): FollowUpState => ({
  placeholder: "Ask, or describe a change",
  available: true,
  turns: [],
  pending: null,
  undoable: 0,
  ...change,
});

let root: HTMLElement;
let stop: (() => void) | null = null;

afterEach(() => {
  stop?.();
  stop = null;
  root?.remove();
});

function mountThread(markdown = true) {
  root = document.createElement("div");
  document.body.appendChild(root);
  const h = harness();
  const component = new FollowUpThread(markdown ? { renderAnswer: markdownAnswers(h.view) } : {});
  root.append(component.element);
  stop = () => component.destroy();
  return { h, component, push: (followUp?: FollowUpState, locale = "en") => component.update(snapshot({ followUp, locale })) };
}

const questions = (): string[] => [...root.querySelectorAll(".tb-thread-question")].map((n) => n.textContent ?? "");
const answers = (): string[] => [...root.querySelectorAll<HTMLElement>(".tb-thread-answer")].map((n) => (n.hidden ? "(hidden)" : (n.textContent ?? "").trim()));
const statuses = (): string[] => [...root.querySelectorAll<HTMLElement>(".tb-thread-status")].map((n) => (n.hidden ? "" : (n.textContent ?? "")));

describe("FollowUpThread", () => {
  it("is hidden without a follow-up or without messages", () => {
    const { component, push } = mountThread();
    push(undefined);
    expect(component.element.hidden).toBe(true);
    push(conversation());
    expect(component.element.hidden).toBe(true);
    expect(questions()).toEqual([]);
  });

  it("draws answers as Markdown and revisions as one line, undone ones dimmed, in order", () => {
    const { component, push } = mountThread();
    push(
      conversation({
        turns: [
          { kind: "answer", instruction: "Why?\nReally?", text: "Because of **grammar**." },
          { kind: "revision", instruction: "more formal", note: "Made it formal.", undone: true },
          { kind: "revision", instruction: "shorter", note: null },
        ],
      }),
    );
    expect(component.element.hidden).toBe(false);
    expect(component.element.getAttribute("aria-label")).toBe("Follow-up conversation");
    expect(questions()).toEqual(["Why?\nReally?", "more formal", "shorter"]);
    expect(answers()).toEqual(["Because of grammar.", "(hidden)", "(hidden)"]);
    expect(root.querySelector(".tb-thread-answer strong")?.textContent).toBe("grammar");
    expect(statuses()).toEqual(["", "UndoneMade it formal.", "Result updated"]);
    const turns = [...root.querySelectorAll<HTMLElement>(".tb-thread-turn")];
    expect(turns.map((turn) => [turn.dataset.kind, turn.classList.contains("tb-thread-undone")])).toEqual([
      ["answer", false],
      ["revision", true],
      ["revision", false],
    ]);
  });

  it("shows the pending message before its kind is known, then as an answer streaming, and keeps the element when it completes", async () => {
    const { push } = mountThread();
    push(conversation({ pending: { instruction: "Why?", status: "running", kind: null } }));
    expect(questions()).toEqual(["Why?"]);
    expect(answers()).toEqual(["(hidden)"]);
    expect(statuses()).toEqual(["Working…"]);
    expect(root.querySelector(".tb-thread-status .tb-spinner")).not.toBeNull();
    push(conversation({ pending: { instruction: "Why?", status: "running", kind: "answer", text: "Because **gram" } }));
    await tick(40);
    expect(statuses()).toEqual([""]);
    expect(root.querySelector(".tb-thread-answer strong")?.textContent).toBe("gram");
    const element = root.querySelector(".tb-thread-turn");
    push(conversation({ turns: [{ kind: "answer", instruction: "Why?", text: "Because **grammar**." }] }));
    await tick(40);
    expect(root.querySelector(".tb-thread-turn")).toBe(element);
    expect(root.querySelectorAll(".tb-thread-turn")).toHaveLength(1);
    expect(answers()).toEqual(["Because grammar."]);
  });

  it("shows a revision in progress as Revising…, then as Result updated with its note", () => {
    const { push } = mountThread();
    push(conversation({ pending: { instruction: "shorter", status: "running", kind: "revision" } }), "zh-Hans");
    expect(statuses()).toEqual(["正在修改…"]);
    expect(answers()).toEqual(["(hidden)"]);
    push(conversation({ turns: [{ kind: "revision", instruction: "shorter", note: "短了一些。" }] }), "zh-Hans");
    expect(statuses()).toEqual(["结果已更新短了一些。"]);
    expect(root.querySelector(".tb-thread-note")?.textContent).toBe("短了一些。");
  });

  it("shows why a message failed or that it was stopped, in the interface language", () => {
    const { push } = mountThread();
    const turns = [{ kind: "answer" as const, instruction: "Q1", text: "A1" }];
    push(conversation({ turns, pending: { instruction: "Q2", status: "error", kind: "answer", text: "Par", error: { code: "network", message: "offline" } } }));
    expect(questions()).toEqual(["Q1", "Q2"]);
    expect(answers()).toEqual(["A1", "Par"]);
    expect(statuses()).toEqual(["", "Could not reach the AI service. Check the network connection."]);
    expect(root.querySelector(".tb-thread-error")).not.toBeNull();
    push(conversation({ turns, pending: { instruction: "Q2", status: "error", kind: "revision", error: { code: "cancelled", message: "Cancelled" } } }), "zh-Hans");
    expect(statuses()).toEqual(["", "已停止。"]);
    expect(root.querySelector(".tb-thread-error")).toBeNull();
    push(conversation({ turns, pending: { instruction: "Q3", status: "running", kind: "answer" } }), "zh-Hans");
    expect(questions()).toEqual(["Q1", "Q3"]);
    expect(statuses()).toEqual(["", "正在回答…"]);
  });

  it("draws answers as plain text without a Markdown renderer", () => {
    const { push } = mountThread(false);
    push(conversation({ turns: [{ kind: "answer", instruction: "Why?", text: "Line **one**\nline two" }] }));
    const answer = root.querySelector<HTMLElement>(".tb-thread-answer .tb-content")!;
    expect(answer.textContent).toBe("Line **one**\nline two");
    expect(answer.classList.contains("tb-thread-plain")).toBe(true);
    expect(answer.querySelector("strong")).toBeNull();
  });

  it("follows the conversation to the bottom while an answer streams, until the user scrolls up", () => {
    // A page taller than its window, as in a panel already at its full height.
    const page = document.scrollingElement as HTMLElement;
    let top = 0;
    let height = 1000;
    Object.defineProperty(page, "scrollHeight", { configurable: true, get: () => height });
    Object.defineProperty(page, "clientHeight", { configurable: true, get: () => 400 });
    Object.defineProperty(page, "scrollTop", { configurable: true, get: () => top, set: (value: number) => (top = Math.min(value, height - 400)) });
    const scroll = (to: number): void => {
      top = to;
      window.dispatchEvent(new Event("scroll"));
    };
    try {
      const { push } = mountThread();
      const turns = [{ kind: "answer" as const, instruction: "Q1", text: "A1" }];
      push(conversation({ turns }));
      expect(top).toBe(0);
      push(conversation({ turns, pending: { instruction: "Q2", status: "running", kind: null } }));
      expect(top).toBe(600);
      // The answer streams in and the page grows: still at the bottom.
      height = 1300;
      push(conversation({ turns, pending: { instruction: "Q2", status: "running", kind: "answer", text: "Partial" } }));
      expect(top).toBe(900);
      // The user scrolls up to read: the page stays where they put it.
      scroll(200);
      height = 1500;
      push(conversation({ turns, pending: { instruction: "Q2", status: "running", kind: "answer", text: "Partial answer" } }));
      expect(top).toBe(200);
      // Back at the bottom, it follows again.
      scroll(1100);
      height = 1700;
      push(conversation({ turns: [...turns, { kind: "answer", instruction: "Q2", text: "Done" }] }));
      expect(top).toBe(1300);
    } finally {
      for (const name of ["scrollHeight", "clientHeight", "scrollTop"]) delete (page as unknown as Record<string, unknown>)[name];
    }
  });

  it("empties when the conversation is cleared", () => {
    const { component, push } = mountThread();
    push(conversation({ turns: [{ kind: "answer", instruction: "Q1", text: "A1" }], pending: { instruction: "Q2", status: "running", kind: null } }));
    push(conversation());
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
    h.push(snapshot({ props: { text: "The **result**." }, followUp: conversation({ turns: [{ kind: "answer", instruction: "Why?", text: "Because." }] }) }));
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

  it("shows a revision as a new run with the new text, and an undo as the old run with the old text", async () => {
    const h = mountMarkdown();
    h.push(snapshot({ props: { text: "Version one." }, followUp: conversation() }));
    const pending = { instruction: "shorter", status: "running" as const, kind: "revision" as const };
    h.push(snapshot({ runId: "run-2", status: "running", props: { text: null }, followUp: conversation({ pending }) }));
    expect(root.querySelector<HTMLElement>(".tb-status")?.hidden).toBe(false);
    expect(root.querySelector(".tb-thread")?.textContent).toContain("Revising…");
    const turns = [{ kind: "revision" as const, instruction: "shorter", note: null }];
    h.push(snapshot({ runId: "run-2", props: { text: "V1." }, followUp: conversation({ turns, undoable: 1 }) }));
    await tick(40);
    expect(root.querySelector(".tb-markdown-card .tb-content")?.textContent?.trim()).toBe("V1.");
    h.command("copy");
    expect(h.actions("copy")[0]!.payload).toEqual({ text: "V1." });
    h.push(snapshot({ runId: "run-1", props: { text: "Version one." }, followUp: conversation({ turns: [{ ...turns[0]!, undone: true }] }) }));
    await tick(40);
    expect(root.querySelector(".tb-markdown-card .tb-content")?.textContent?.trim()).toBe("Version one.");
    expect(root.querySelector(".tb-thread-undone")).not.toBeNull();
  });
});

describe("view-bridge", () => {
  it("sends a follow-up as the view's message", () => {
    const h = harness();
    h.view.followUp("Why?");
    expect(h.sent.at(-1)).toEqual({ type: "follow-up", instruction: "Why?" });
  });
});
