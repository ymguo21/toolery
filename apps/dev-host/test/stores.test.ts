import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CredentialStore, envVarFor } from "../src/credentials.ts";
import { imageSize, MemoryImageStore } from "../src/images.ts";
import { LogBook, redact } from "../src/log.ts";
import { defaultSettings, SettingsStore, settingsProblems } from "../src/settings.ts";
import { devPaths } from "../src/paths.ts";
import { PNG_BYTES } from "./helpers.ts";

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "dev-host-stores-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("devPaths", () => {
  it("keeps data in .local and the author's tools in my-tools, unless told otherwise", () => {
    expect(devPaths({ repoRoot: "/repo" })).toEqual({ repoRoot: "/repo", dataDir: "/repo/.local", toolsDir: "/repo/my-tools" });
    const env = { TOOLERY_DATA_DIR: "/data", TOOLERY_TOOLS_DIR: "work/tools" };
    expect(devPaths({ repoRoot: "/repo", env })).toEqual({ repoRoot: "/repo", dataDir: "/data", toolsDir: "/repo/work/tools" });
    expect(devPaths({ repoRoot: "/repo", env, toolsDir: "/elsewhere" }).toolsDir).toBe("/elsewhere");
  });
});

describe("credentials", () => {
  it("prefers the environment, stores the file with mode 0600, and reports only where keys come from", () => {
    const store = new CredentialStore(join(dir, "credentials.json"), { [envVarFor("my-proxy")]: "env-key-1234" });
    expect(envVarFor("my-proxy")).toBe("TOOLERY_KEY_MY_PROXY");
    store.set("openai", "  file-key-5678 ");
    store.set("my-proxy", "file-key-0000");
    expect(store.get("openai")).toBe("file-key-5678");
    expect(store.get("my-proxy")).toBe("env-key-1234");
    expect(store.status(["openai", "my-proxy", "gemini"])).toEqual({ openai: "file", "my-proxy": "env", gemini: null });
    expect(statSync(join(dir, "credentials.json")).mode & 0o777).toBe(0o600);
    expect(store.secrets().sort()).toEqual(["env-key-1234", "file-key-0000", "file-key-5678"]);
    store.set("openai", null);
    expect(store.has("openai")).toBe(false);
  });

  it("treats a malformed file as empty and says so", () => {
    writeFileSync(join(dir, "credentials.json"), "[1,2");
    const problems: string[] = [];
    const store = new CredentialStore(join(dir, "credentials.json"), {}, (m) => problems.push(m));
    expect(store.secrets()).toEqual([]);
    expect(problems[0]).toContain("unreadable");
  });
});

describe("settings", () => {
  it("validates every part and refuses keys in provider headers", () => {
    expect(settingsProblems(defaultSettings())).toEqual([]);
    const problems = settingsProblems({
      ...defaultSettings(),
      theme: "blue",
      extra: 1,
      ai: { providers: [{ id: "a b", kind: "x", baseUrl: "", model: "m", headers: { Authorization: "Bearer k" } }, { id: "a b", kind: "gemini", baseUrl: "u", model: 3 }] },
      toolProviders: { translate: 1 },
    });
    expect(problems.join("\n")).toMatch(/theme/);
    expect(problems.join("\n")).toMatch(/unknown setting "extra"/);
    expect(problems.join("\n")).toMatch(/credentials do not belong in settings/);
    expect(problems.join("\n")).toMatch(/used twice/);
    expect(problems.join("\n")).toMatch(/providers\[1\]\.model/);
    expect(problems.join("\n")).toMatch(/toolProviders/);
  });

  it("saves changes, keeps defaults for an invalid file and never writes keys", () => {
    const path = join(dir, "settings.json");
    writeFileSync(path, '{"theme": 5}');
    const problems: string[] = [];
    const store = new SettingsStore(path, (m) => problems.push(m));
    expect(store.get()).toEqual(defaultSettings());
    expect(problems).toHaveLength(1);
    expect(() => store.update({ locale: "" })).toThrow(/locale/);
    store.update({ theme: "dark", fakeAi: true });
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ theme: "dark", fakeAi: true });
    expect(store.host()).not.toHaveProperty("fakeAi");
  });

  it("keeps the simulated native toolbar switch out of the core's settings", () => {
    const path = join(dir, "settings.json");
    // A file from before the switch existed gets the default.
    writeFileSync(path, JSON.stringify({ theme: "dark" }));
    const store = new SettingsStore(path);
    expect(store.get().nativeToolbar).toBe(false);
    expect(() => store.update({ nativeToolbar: "yes" })).toThrow(/nativeToolbar must be true or false/);
    store.update({ nativeToolbar: true });
    expect(store.get().nativeToolbar).toBe(true);
    expect(store.host()).not.toHaveProperty("nativeToolbar");
  });
});

describe("images", () => {
  it("reads sizes from PNG, GIF and JPEG headers", () => {
    expect(imageSize(PNG_BYTES)).toEqual({ width: 2, height: 1 });
    const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x20, 0x00]);
    expect(imageSize(gif)).toEqual({ width: 16, height: 32 });
    // SOI, an APP0 segment of length 4, then SOF0 with height 0x0102 and width 0x0304.
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x02, 0x03, 0x04, 0x03]);
    expect(imageSize(jpeg)).toEqual({ width: 0x0304, height: 0x0102 });
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("returns the bytes unchanged and refuses unknown images", async () => {
    const store = new MemoryImageStore(2);
    const ref = store.put(PNG_BYTES, "image/png");
    const data = await store.getData(ref, { maxEdge: 1, format: "jpeg" });
    expect(data).toEqual({ base64: Buffer.from(PNG_BYTES).toString("base64"), mime: "image/png", width: 2, height: 1 });
    expect(() => store.put(PNG_BYTES, "text/html")).toThrow(/Unsupported/);
    expect(() => store.put(new Uint8Array(), "image/png")).toThrow(/empty/);
    store.put(PNG_BYTES, "image/png");
    store.put(PNG_BYTES, "image/png");
    await expect(store.getData(ref)).rejects.toMatchObject({ info: { code: "bad_request" } });
  });
});

describe("log", () => {
  it("redacts secrets in messages and data, including ones added later", () => {
    const secrets: string[] = [];
    const book = new LogBook({ secrets: () => secrets });
    secrets.push("topsecret-key");
    book.add("info", "sending topsecret-key", { header: "Bearer topsecret-key", nested: ["topsecret-key"] });
    expect(JSON.stringify(book.entries())).not.toContain("topsecret-key");
    expect(redact("abc", ["abc"])).toBe("abc");
  });
});
