import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "views", "diff-review", "index.html"), "utf8");

describe("index.html", () => {
  it("has a content security policy that forbids network access", () => {
    const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("font-src 'self'");
    // Formula styles are applied through the CSSOM (view-kit's setHtml), so inline styles stay forbidden.
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toMatch(/https?:/);
  });
  it("loads only local files", () => {
    expect(html).not.toMatch(/(src|href)="https?:/);
  });
});
