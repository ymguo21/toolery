import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAKE_TRANSLATION } from "../src/fake-ai.ts";
import { DevServer, VIEW_CSP, type PageEvent } from "../src/server.ts";
import { EventReader, makeHost, PNG_BYTES, REPO_ROOT, type TestHost } from "./helpers.ts";

const KEY = "sk-server-test-9876543210";

function rawGet(port: number, path: string, headers: { [name: string]: string }): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

describe("dev server", () => {
  let t: TestHost;
  let server: DevServer;
  let base: string;
  let reader: EventReader | undefined;

  beforeEach(async () => {
    t = makeHost({}, { ai: { providers: [{ id: "openai", kind: "openai-compatible", baseUrl: "https://api.example.com/v1", model: "m" }] }, fakeAi: true });
    server = new DevServer(t.host, { actionTimeoutMs: 2000 });
    base = await server.listen(0);
  });

  afterEach(async () => {
    reader?.close();
    reader = undefined;
    await server.close();
    t.cleanup();
  });

  const post = (path: string, body: unknown, headers: { [name: string]: string } = {}) =>
    fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  it("listens on the loopback address only", () => {
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  });

  it("serves view pages with the Content-Security-Policy header of the macOS app", async () => {
    const swift = readFileSync(join(REPO_ROOT, "apps/macos/Sources/AppShell/ViewFiles.swift"), "utf8");
    const declared = /static let contentSecurityPolicy = \[([\s\S]*?)\]\.joined/.exec(swift)![1]!;
    expect(VIEW_CSP).toBe([...declared.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join("; "));
    const page = await fetch(`${base}folders/bundled%3Atranslate/view/index.html`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toBe(VIEW_CSP);
    const script = await fetch(`${base}folders/bundled%3Atranslate/view/main.js`);
    expect(script.headers.get("content-security-policy")).toBeNull();
  });

  it("serves the page, its script and the tool list", async () => {
    const page = await fetch(base);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(await page.text()).toContain('<iframe id="frame" sandbox="allow-scripts"');
    const script = await fetch(`${base}page.js`);
    expect(script.status).toBe(200);
    expect(await script.text()).toContain("toolery-view");

    const { tools, problems } = (await (await fetch(`${base}api/tools`)).json()) as {
      tools: { id: string; viewUrl: string; view: string }[];
      problems: unknown[];
    };
    expect(tools.map((m) => m.id)).toEqual(["explain", "formula-latex", "grammar-review", "table-extract", "translate"]);
    expect(problems).toEqual([]);
    expect(tools.map((m) => m.view)).toEqual(["core/markdown", "./view/index.html", "core/diff-review", "./view/index.html", "./view/index.html"]);
  });

  it("serves every view the tools use: core views and the tools' own, from their built folders", async () => {
    const { tools } = (await (await fetch(`${base}api/tools`)).json()) as { tools: { viewUrl: string | null; viewProblem: string | null }[] };
    for (const tool of tools) {
      expect(tool.viewProblem).toBeNull();
      const response = await fetch(`${base}${tool.viewUrl!.slice(1)}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      const html = await response.text();
      expect(html).toContain("<!doctype html>");
      const script = /src="\.?\/?(main\.js)"/.exec(html)![1]!;
      const js = await fetch(`${base}${tool.viewUrl!.slice(1).replace(/index\.html$/, script)}`);
      expect(js.status).toBe(200);
      expect(js.headers.get("content-type")).toContain("javascript");
    }
  });

  it("refuses foreign Host headers, cross-origin writes and paths that leave a folder", async () => {
    const port = Number(new URL(base).port);
    expect(await rawGet(port, "/api/state", { host: `evil.example:${port}` })).toBe(403);
    expect(await rawGet(port, "/api/state", { host: `localhost:${port}` })).toBe(200);
    expect((await post("api/settings", { theme: "dark" }, { origin: "http://evil.example" })).status).toBe(403);
    expect((await post("api/settings", { theme: "dark" }, { origin: "null" })).status).toBe(403);
    expect(t.host.settings.get().theme).toBe("light");
    expect(await rawGet(port, "/views/core/markdown/..%2F..%2F..%2F..%2Fpackage.json", { host: `127.0.0.1:${port}` })).toBeGreaterThanOrEqual(403);
    expect(await rawGet(port, "/folders/bundled%3Atranslate/..%2F..%2Fpackage.json", { host: `127.0.0.1:${port}` })).toBe(403);
    expect(await rawGet(port, "/folders/bundled%3Atranslate/tool.json", { host: `127.0.0.1:${port}` })).toBe(200);
    // The built folder holds no sources.
    expect(await rawGet(port, "/folders/bundled%3Atranslate/steps/build-prompt.ts", { host: `127.0.0.1:${port}` })).toBe(404);
  });

  it("stores a credential without ever sending it back", async () => {
    const saved = await post("api/credentials", { providerId: "openai", key: KEY });
    expect(saved.status).toBe(200);
    const savedText = await saved.text();
    expect(savedText).not.toContain(KEY);
    expect(JSON.parse(savedText).credentials).toEqual({ openai: "file" });
    t.host.log("warn", `oops ${KEY}`);
    // A bad settings request whose body includes the key.
    const rejected = await post("api/settings", { ai: { providers: [{ id: "openai", kind: KEY, baseUrl: "x", model: "m" }] } });
    expect(rejected.status).toBe(400);
    const bodies = [savedText, await rejected.text()];
    for (const path of ["api/state", "api/tools"]) bodies.push(await (await fetch(`${base}${path}`)).text());
    for (const body of bodies) expect(body).not.toContain(KEY);
    expect(bodies.join("")).toContain("[redacted]");
  });

  it("runs a tool end to end: view messages, snapshots, actions and close", async () => {
    reader = new EventReader(base);
    await reader.waitFor((events) => events.some((e) => e.type === "hello"));

    const run = (await (await post("api/run", { toolId: "translate", input: { kind: "text", text: "Good morning, everyone." } })).json()) as {
      panelId: string;
      viewUrl: string;
    };
    expect(run.viewUrl).toBe("/folders/bundled%3Atranslate/view/index.html");
    // The view loads and says it is ready.
    expect((await post(`api/panels/${run.panelId}/message`, { message: { type: "ready" } })).status).toBe(200);
    const done = await reader.waitFor((events) =>
      events.find(
        (e): e is Extract<PageEvent, { type: "view" }> =>
          e.type === "view" && e.message.type === "snapshot" && e.message.snapshot.state.status === "done",
      ),
    );
    if (done.message.type !== "snapshot") throw new Error("unreachable");
    expect(done.message.snapshot.props.translation).toBe(FAKE_TRANSLATION);
    expect(reader.events.some((e) => e.type === "pipeline" && e.state.status === "done")).toBe(true);
    expect(reader.events.some((e) => e.type === "ai")).toBe(true);

    // The view asks to copy; the page performs it and answers.
    await post(`api/panels/${run.panelId}/message`, { message: { type: "action", requestId: "v1", action: "copy", payload: { text: "hello" } } });
    const action = await reader.waitFor((events) => events.find((e): e is Extract<PageEvent, { type: "action" }> => e.type === "action"));
    expect(action).toMatchObject({ action: "copy", payload: { text: "hello" }, panelId: run.panelId });
    await post(`api/actions/${action.id}`, { ok: true, value: null });
    await reader.waitFor((events) => events.some((e) => e.type === "view" && e.message.type === "result" && e.message.requestId === "v1" && e.message.ok));

    // A failed action reaches the view as an error.
    await post(`api/panels/${run.panelId}/message`, { message: { type: "action", requestId: "v2", action: "replace-selection", payload: { text: "x" } } });
    const second = await reader.waitFor((events) => events.filter((e): e is Extract<PageEvent, { type: "action" }> => e.type === "action")[1]);
    await post(`api/actions/${second.id}`, { ok: false, error: { code: "unsupported_input", message: "selection changed" } });
    const failed = await reader.waitFor((events) =>
      events.find((e) => e.type === "view" && e.message.type === "result" && e.message.requestId === "v2"),
    );
    expect(failed).toMatchObject({ message: { ok: false, error: { code: "unsupported_input" } } });

    // Switching the theme re-sends the snapshot with the new theme.
    await post("api/settings", { theme: "dark" });
    await reader.waitFor((events) => events.some((e) => e.type === "view" && e.message.type === "snapshot" && e.message.snapshot.theme === "dark"));

    // The view closes the panel.
    await post(`api/panels/${run.panelId}/message`, { message: { type: "action", requestId: "v3", action: "close", payload: {} } });
    await reader.waitFor((events) => events.some((e) => e.type === "panel-closed" && e.panelId === run.panelId));
  });

  it("answers a malformed view request instead of leaving it pending", async () => {
    reader = new EventReader(base);
    const run = (await (await post("api/run", { toolId: "translate", input: { kind: "text", text: "Hi there." } })).json()) as { panelId: string };
    await post(`api/panels/${run.panelId}/message`, { message: { type: "ready" } });
    await post(`api/panels/${run.panelId}/message`, { message: { type: "emit", requestId: "bad1", event: 42 } });
    const result = await reader.waitFor((events) => events.find((e) => e.type === "view" && e.message.type === "result" && e.message.requestId === "bad1"));
    expect(result).toMatchObject({ message: { ok: false, error: { code: "bad_request" } } });
  });

  it("takes an uploaded image as screenshot input", async () => {
    const upload = await fetch(`${base}api/images?width=2&height=1`, { method: "POST", headers: { "content-type": "image/png" }, body: PNG_BYTES });
    const ref = (await upload.json()) as { id: string; width: number };
    expect(ref.width).toBe(2);
    const started = await post("api/run", { toolId: "formula-latex", input: { kind: "image", imageId: ref.id } });
    expect(started.status).toBe(200);
    expect(((await started.json()) as { viewUrl: string }).viewUrl).toBe("/folders/bundled%3Aformula-latex/view/index.html");
    const refused = await fetch(`${base}api/images`, { method: "POST", headers: { "content-type": "text/plain" }, body: "hello" });
    expect(refused.status).toBe(400);
  });

  it("turns a pasted OcrResult into text input with its lines", async () => {
    const ocr = {
      text: "first line\nsecond line",
      lines: [
        { text: "first line", box: { x: 0, y: 0, width: 1, height: 0.1 }, confidence: 1 },
        { text: "second line", box: { x: 0, y: 0.12, width: 0.9, height: 0.1 }, confidence: 1 },
      ],
    };
    const started = await post("api/run", { toolId: "translate", input: { kind: "text", ocr } });
    expect(started.status).toBe(200);
    const broken = await post("api/run", { toolId: "translate", input: { kind: "text", ocr: { text: "x", lines: [{ text: "x" }] } } });
    expect(broken.status).toBe(400);
    expect(((await broken.json()) as { error: { message: string } }).error.message).toContain("OCR line 0");
  });

  it("shows manifest problems instead of failing", async () => {
    t.write("tools/broken/tool.json", "{ nope");
    const response = await fetch(`${base}api/tools`);
    expect(response.status).toBe(200);
    const { problems } = (await response.json()) as { problems: { file: string }[] };
    expect(problems[0]!.file).toContain("broken/tool.json");
    const run = await post("api/run", { toolId: "nope", input: { kind: "text", text: "x" } });
    expect(run.status).toBe(400);
  });
});
