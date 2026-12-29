import { describe, expect, it } from "vitest";
import { applyTheme } from "../src/theme.ts";
import { snapshot } from "../src/testing.ts";

describe("applyTheme", () => {
  it("marks the page with the palette, neutral when the snapshot names none", () => {
    const root = document.createElement("div");
    applyTheme(snapshot({}), root);
    expect(root.dataset.palette).toBe("neutral");
    applyTheme(snapshot({ palette: "paper", theme: "dark" }), root);
    expect(root.dataset).toMatchObject({ palette: "paper", theme: "dark" });
    applyTheme(snapshot({ palette: "slate" }), root);
    expect(root.dataset).toMatchObject({ palette: "slate", theme: "light" });
    applyTheme(snapshot({}), root);
    expect(root.dataset.palette).toBe("neutral");
  });

  it("leaves the palette alone when given only a theme", () => {
    const root = document.createElement("div");
    applyTheme("dark", root);
    expect(root.dataset.palette).toBeUndefined();
    expect(root.dataset.theme).toBe("dark");
  });
});
