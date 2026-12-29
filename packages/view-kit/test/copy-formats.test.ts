import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COPIED_FEEDBACK_MS, CopyFormats } from "../src/page.ts";

describe("CopyFormats", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const FORMATS = [
    { id: "tsv", label: "Spreadsheet" },
    { id: "csv", label: "CSV" },
  ] as const;

  it.each([
    ["en", "Copied", "Could not copy"],
    ["zh-Hans", "已复制", "复制失败"],
  ])("shows a failure in the button's own width, and starts over after it (%s)", async (locale, copied, failed) => {
    let works = false;
    const formats = new CopyFormats<"tsv" | "csv">(() => Promise.resolve(works));
    formats.update(locale, FORMATS, { chosen: "tsv", enabled: true });
    const csv = formats.element.querySelector<HTMLButtonElement>('[data-copy-format="csv"]')!;
    // The faces lie on one another, so the widest gives the button its width: they must never change.
    const faces = (): (string | null)[] => [...csv.querySelectorAll(".tb-format-faces > *")].map((face) => face.getAttribute("data-label") ?? face.textContent);
    const state = () => ({ copied: csv.classList.contains("tb-copied"), failed: csv.classList.contains("tb-failed"), name: csv.getAttribute("aria-label"), tip: csv.title });
    const resting = { copied: false, failed: false, name: null, tip: "" };
    expect(faces()).toEqual(["CSV", copied, "✕"]);

    csv.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toEqual({ copied: false, failed: true, name: `CSV: ${failed}`, tip: failed });
    expect(faces()).toEqual(["CSV", copied, "✕"]);
    await vi.advanceTimersByTimeAsync(COPIED_FEEDBACK_MS);
    expect(state()).toEqual(resting);

    // A success right after a failure replaces it, for its own full time.
    csv.click();
    await vi.advanceTimersByTimeAsync(COPIED_FEEDBACK_MS / 2);
    works = true;
    csv.click();
    await vi.advanceTimersByTimeAsync(COPIED_FEEDBACK_MS / 2);
    expect(state()).toEqual({ copied: true, failed: false, name: `CSV: ${copied}`, tip: "" });
    expect(faces()).toEqual(["CSV", copied, "✕"]);
    await vi.advanceTimersByTimeAsync(COPIED_FEEDBACK_MS);
    expect(state()).toEqual(resting);
  });
});
