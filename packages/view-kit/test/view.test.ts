import { describe, expect, it, vi } from "vitest";
import { createMarkdownView } from "../src/index.ts";

function blocks(element: HTMLElement): Element[] {
  return Array.from(element.children).filter((child) => child.classList.contains("tb-block"));
}

describe("createMarkdownView", () => {
  it("keeps finished blocks when text grows at the end", () => {
    const element = document.createElement("div");
    const view = createMarkdownView(element);
    view.update("# Title\n\nFirst $x^2$ paragraph.\n\nSecond", { streaming: true });
    const [title, first, second] = blocks(element);
    expect(blocks(element)).toHaveLength(3);

    view.update("# Title\n\nFirst $x^2$ paragraph.\n\nSecond grows\n\n| a |", { streaming: true });
    const after = blocks(element);
    expect(after[0]).toBe(title);
    expect(after[1]).toBe(first);
    expect(after[2]).not.toBe(second);
    expect(after[2]!.textContent?.trim()).toBe("Second grows");
    expect(after).toHaveLength(3); // the half table header is held back

    view.update("# Title\n\nFirst $x^2$ paragraph.\n\nSecond grows\n\nThird.", { streaming: false });
    const final = blocks(element);
    expect(final[0]).toBe(title);
    expect(final[1]).toBe(first);
    expect(final).toHaveLength(4);
    expect(element.classList.contains("tb-streaming")).toBe(false);
  });

  it("keeps a text selection inside a stable block", () => {
    const element = document.createElement("div");
    document.body.appendChild(element);
    const view = createMarkdownView(element);
    view.update("Stable paragraph here.\n\nTail", { streaming: true });
    const text = blocks(element)[0]!.querySelector("p")!.firstChild!;
    const selection = document.getSelection()!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 6);
    selection.removeAllRanges();
    selection.addRange(range);
    view.update("Stable paragraph here.\n\nTail grows longer", { streaming: true });
    expect(selection.toString()).toBe("Stable");
    view.destroy();
    element.remove();
  });

  it("rebuilds from the first changed block when earlier text changes", () => {
    const element = document.createElement("div");
    const view = createMarkdownView(element);
    view.update("A\n\nB\n\nC");
    const [a] = blocks(element);
    view.update("A\n\nB changed\n\nC");
    const after = blocks(element);
    expect(after[0]).toBe(a);
    expect(after.map((b) => b.textContent?.trim())).toEqual(["A", "B changed", "C"]);
  });

  it("applies formula styles through the CSSOM", () => {
    const element = document.createElement("div");
    createMarkdownView(element).update("$\\frac{1}{2}$");
    expect(element.querySelector("[data-tb-style]")).toBeNull();
    expect(element.querySelector<HTMLElement>(".tb-math .vlist")?.style.height).toMatch(/em$/);
  });

  it("routes link clicks to onOpenUrl and never navigates", () => {
    const element = document.createElement("div");
    const opened: string[] = [];
    createMarkdownView(element, { onOpenUrl: (url) => opened.push(url) }).update(
      "[ok](https://example.com) ![img](https://example.com/a.png) [mail](mailto:a@example.com)",
    );
    for (const link of Array.from(element.querySelectorAll("a"))) {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true });
      link.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(opened).toEqual(["https://example.com", "https://example.com/a.png", "mailto:a@example.com"]);
  });

  it("adds copy buttons to finished code blocks only", () => {
    const element = document.createElement("div");
    const copied: string[] = [];
    const view = createMarkdownView(element, { onCopyCode: (code) => copied.push(code), copyCodeLabel: "复制" });
    view.update("```js\nlet a = 1;\n```\n\n```py\nx = ", { streaming: true });
    const buttons = element.querySelectorAll<HTMLButtonElement>(".tb-code-copy");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.textContent).toBe("复制");
    buttons[0]!.click();
    expect(copied).toEqual(["let a = 1;"]);
  });

  it("coalesces streaming updates into one render per frame", () => {
    const frames: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    try {
      const element = document.createElement("div");
      const view = createMarkdownView(element, { coalesce: true });
      view.update("one", { streaming: true }); // first update renders at once
      expect(element.textContent?.trim()).toBe("one");
      view.update("one two", { streaming: true });
      view.update("one two three", { streaming: true });
      expect(element.textContent?.trim()).toBe("one");
      expect(frames).toHaveLength(1);
      frames.shift()!();
      expect(element.textContent?.trim()).toBe("one two three");
      view.update("one two three four", { streaming: true });
      view.update("final", { streaming: false }); // finishing renders at once
      expect(element.textContent?.trim()).toBe("final");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("destroy removes content and listeners", () => {
    const element = document.createElement("div");
    const opened: string[] = [];
    const view = createMarkdownView(element, { onOpenUrl: (url) => opened.push(url) });
    view.update("[a](https://example.com)");
    const link = element.querySelector("a")!;
    view.destroy();
    expect(element.querySelector(".tb-block")).toBeNull();
    element.appendChild(link);
    link.click();
    expect(opened).toEqual([]);
  });
});
