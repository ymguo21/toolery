import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkNoNetwork } from "@toolery/cli";
import { buildCoreViews, VIEWS } from "../../scripts/build.ts";

let outdir: string;

beforeAll(async () => {
  outdir = mkdtempSync(join(tmpdir(), "view-kit-build-"));
  await buildCoreViews(outdir);
}, 120_000);

afterAll(() => rmSync(outdir, { recursive: true, force: true }));

describe("the build of the core views", () => {
  it("produces the core views", () => {
    for (const view of VIEWS) {
      for (const file of ["index.html", "main.js", "style.css", "THIRD_PARTY_LICENSES.txt"]) {
        expect(existsSync(join(outdir, view, file)), `${view}/${file}`).toBe(true);
      }
      const fonts = readdirSync(join(outdir, view, "fonts"));
      expect(fonts.length).toBeGreaterThanOrEqual(19);
      expect(fonts.every((f) => f.endsWith(".woff2"))).toBe(true);
    }
  });

  it("contains no network addresses", () => {
    expect(checkNoNetwork(outdir)).toEqual([]);
  });

  it("refers to fonts with relative paths that exist", () => {
    for (const view of VIEWS) {
      const css = readFileSync(join(outdir, view, "style.css"), "utf8");
      const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)/g)].map((m) => m[1]!);
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) {
        if (url.startsWith("data:")) continue;
        expect(url.startsWith("./fonts/") || url.startsWith("fonts/"), url).toBe(true);
        expect(existsSync(join(outdir, view, url)), url).toBe(true);
      }
    }
  });

  it("ships a Content Security Policy that forbids every network request", () => {
    for (const view of VIEWS) {
      const html = readFileSync(join(outdir, view, "index.html"), "utf8");
      const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? "";
      for (const directive of ["default-src 'none'", "connect-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self' data:", "form-action 'none'", "frame-src 'none'"]) {
        expect(csp, view).toContain(directive);
      }
      expect(csp).not.toContain("unsafe-inline");
      expect(csp).not.toContain("unsafe-eval");
      expect(html).not.toMatch(/<script>(?!\s*<\/script>)/); // no inline scripts
    }
  });

  it("needs no eval, so the CSP can omit 'unsafe-eval'", () => {
    for (const view of VIEWS) {
      const js = readFileSync(join(outdir, view, "main.js"), "utf8");
      expect(js).not.toMatch(/\bnew Function\b|[^.\w]eval\(/);
    }
  });
});
