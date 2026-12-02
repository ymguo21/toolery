import { afterEach, describe, expect, it } from "vitest";
import { autoGrow } from "../src/ui.ts";

describe("autoGrow", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("follows the text's height, and leaves the stylesheet's height without layout", () => {
    const area = document.createElement("textarea");
    document.body.append(area);
    const fit = autoGrow(area);
    expect(area.classList.contains("tb-autogrow")).toBe(true);
    let scroll = 64;
    Object.defineProperty(area, "scrollHeight", { get: () => scroll });
    area.value = "one\ntwo\nthree";
    area.dispatchEvent(new Event("input"));
    expect(area.style.height).toBe("64px");
    scroll = 0;
    fit();
    expect(area.style.height).toBe("");
  });

  it("does nothing while the textarea is not in the page", () => {
    const area = document.createElement("textarea");
    const fit = autoGrow(area);
    area.style.height = "10px";
    fit();
    expect(area.style.height).toBe("10px");
  });
});
