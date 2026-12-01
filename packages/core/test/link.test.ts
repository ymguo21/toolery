import { describe, expect, it } from "vitest";
import { TooleryError, type HttpStreamHandlers } from "@toolery/protocol";
import { NativeLink, checkNativeHost, checkSettings } from "../src/link.ts";
import { SETTINGS, callsOf, recorder } from "./helpers.ts";

function handlers(): HttpStreamHandlers & { events: string[] } {
  const events: string[] = [];
  return {
    events,
    onHead: (head) => events.push(`head ${head.status} ${JSON.stringify(head.headers)}`),
    onText: (chunk) => events.push(`text ${chunk}`),
    onEnd: () => events.push("end"),
    onFailure: (failure) => events.push(`fail ${failure.code} ${failure.message}`),
  };
}

describe("checkNativeHost", () => {
  it("names every missing member", () => {
    expect(() => checkNativeHost({ settings: () => "{}", now: 1 })).toThrow(/lacks: now, log, startTimer/);
    expect(() => checkNativeHost(null)).toThrow(/needs the native host/);
    expect(() => checkNativeHost(recorder().native)).not.toThrow();
  });
});

describe("checkSettings", () => {
  it("accepts complete settings and defaults toolParams", () => {
    const { toolParams: _drop, ...rest } = SETTINGS;
    expect(checkSettings(rest).toolParams).toEqual({});
  });
  it("lists every problem with not_configured", () => {
    try {
      checkSettings({ ai: {}, languages: { primary: "en" }, locale: "", theme: "blue", toolParams: [] });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(TooleryError);
      const info = (error as TooleryError).info;
      expect(info.code).toBe("not_configured");
      for (const part of ["ai needs", "languages needs", "locale must", "theme must", "toolParams must"]) expect(info.message).toContain(part);
    }
  });
  it("refuses a non-object", () => {
    expect(() => checkSettings("x")).toThrow(/not an object/);
  });
});

describe("NativeLink settings", () => {
  it("parses the host's JSON every time", () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    expect(link.settings().locale).toBe("en");
    rec.settings = { ...SETTINGS, locale: "zh-Hans" };
    expect(link.settings().locale).toBe("zh-Hans");
  });
  it("turns a throwing or garbled answer into not_configured", () => {
    const throwing = new NativeLink(recorder({ settings: () => { throw new Error("disk full"); } }).native);
    expect(() => throwing.settings()).toThrow(/could not provide settings: disk full/);
    const garbled = new NativeLink(recorder({ settings: () => "{" }).native);
    expect(() => garbled.settings()).toThrowError(expect.objectContaining({ info: expect.objectContaining({ code: "not_configured" }) }));
  });
});

describe("NativeLink timers", () => {
  it("maps numeric handles to string ids and fires once", () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    const fired: number[] = [];
    const a = link.timers.setTimeout(() => fired.push(1), 30);
    const b = link.timers.setTimeout(() => fired.push(2), -5);
    expect(callsOf(rec, "startTimer")).toEqual([
      ["t1", 30],
      ["t2", 0],
    ]);
    expect([a, b]).toEqual([1, 2]);
    link.timerFired("t1");
    link.timerFired("t1");
    link.timerFired("t77");
    expect(fired).toEqual([1]);
    link.timers.clearTimeout(b);
    expect(callsOf(rec, "cancelTimer")).toEqual([["t2"]]);
    link.timerFired("t2");
    expect(fired).toEqual([1]);
    link.timers.clearTimeout(b);
    expect(callsOf(rec, "cancelTimer")).toHaveLength(1);
  });
  it("survives a throwing callback and a non-finite delay", () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    link.timers.setTimeout(() => {
      throw new Error("bad");
    }, Number.NaN);
    expect(callsOf(rec, "startTimer")).toEqual([["t1", 0]]);
    expect(() => link.timerFired("t1")).not.toThrow();
    expect(rec.logs.some((l) => l.level === "error" && l.message.includes("bad"))).toBe(true);
  });
  it("falls back to Date.now when the host clock is unusable", () => {
    const link = new NativeLink(recorder({ now: () => Number.NaN }).native);
    expect(link.timers.now()).toBeGreaterThan(1_600_000_000_000);
  });
});

describe("NativeLink HTTP", () => {
  it("delivers a stream and forgets the id after the end", () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    const h = handlers();
    link.transport.send({ providerId: "p", url: "https://x.test/v1", method: "POST", body: "{}" }, h);
    const [id, json] = callsOf(rec, "httpSend")[0] as [string, string];
    expect(JSON.parse(json!)).toMatchObject({ providerId: "p", url: "https://x.test/v1" });
    link.httpHead(id!, 200.7, JSON.stringify({ "Content-Type": "text/event-stream", "X-Num": 3, "X-Obj": {} }));
    link.httpText(id!, "");
    link.httpText(id!, "data: 1");
    link.httpEnd(id!);
    link.httpText(id!, "late");
    link.httpFail(id!, "network", "late");
    expect(h.events).toEqual(['head 200 {"content-type":"text/event-stream","x-num":"3"}', "text data: 1", "end"]);
  });
  it("cancel tells the host once, and later answers are ignored", () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    const h = handlers();
    const cancel = link.transport.send({ providerId: "p", url: "https://x.test", method: "GET" }, h);
    const id = (callsOf(rec, "httpSend")[0] as string[])[0]!;
    cancel();
    cancel();
    expect(callsOf(rec, "httpCancel")).toEqual([[id]]);
    link.httpHead(id, 200, "{}");
    link.httpText(id, "x");
    link.httpEnd(id);
    expect(h.events).toEqual([]);
  });
  it("maps unknown failure codes to network and fills an empty message", () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    const h = handlers();
    link.transport.send({ providerId: "p", url: "https://x.test", method: "GET" }, h);
    link.httpFail("h1", "exploded", "");
    expect(h.events).toEqual(["fail network HTTP request failed (exploded)"]);
  });
  it("tolerates broken header JSON", () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    const h = handlers();
    link.transport.send({ providerId: "p", url: "https://x.test", method: "GET" }, h);
    link.httpHead("h1", Number.NaN, "{");
    expect(h.events).toEqual(["head 0 {}"]);
    expect(rec.logs.some((l) => l.level === "warn")).toBe(true);
  });
  it("lets a throwing httpSend surface to the gateway", () => {
    const link = new NativeLink(
      recorder({
        httpSend: () => {
          throw new Error("no network stack");
        },
      }).native,
    );
    expect(() => link.transport.send({ providerId: "p", url: "https://x.test", method: "GET" }, handlers())).toThrow(/no network stack/);
    expect(link.outstanding().requests).toBe(0);
  });
});

describe("NativeLink calls", () => {
  it("resolves readText with text and refuses non-text", async () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    const a = link.readText("folder", "prompts/a.md");
    const b = link.readText("folder", "prompts/b.md");
    expect(callsOf(rec, "readText")).toEqual([
      ["c1", "folder", "prompts/a.md"],
      ["c2", "folder", "prompts/b.md"],
    ]);
    link.resolveText("c1", "hello");
    link.resolveText("c1", "again");
    link.resolveCall("c2", "42");
    await expect(a).resolves.toBe("hello");
    await expect(b).rejects.toThrow(/without text/);
  });
  it("rejects with the host's ErrorInfo, or with plain text as the message", async () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    const a = link.readText("f", "x");
    const b = link.readText("f", "y");
    const c = link.readText("f", "z");
    link.rejectCall("c1", JSON.stringify({ code: "permission_denied", message: "leaves the folder", status: "x", detail: { a: 1 } }));
    link.rejectCall("c2", "plain words");
    link.rejectCall("c3", JSON.stringify({ code: "made-up" }));
    await expect(a).rejects.toMatchObject({ info: { code: "permission_denied", message: "leaves the folder", detail: { a: 1 } } });
    await expect(a).rejects.not.toHaveProperty("info.status");
    await expect(b).rejects.toMatchObject({ info: { code: "unknown", message: "plain words" } });
    await expect(c).rejects.toMatchObject({ info: { code: "unknown", message: 'readText("z") failed in the host' } });
  });
  it("parses JSON answers and checks image data", async () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    const image = { id: "i", mime: "image/png", width: 4, height: 3 };
    const good = link.images.getData(image, { maxEdge: 2 });
    const bad = link.images.getData(image);
    const garbled = link.images.getData(image);
    expect(callsOf(rec, "imageData")).toEqual([
      ["c1", JSON.stringify(image), '{"maxEdge":2}'],
      ["c2", JSON.stringify(image), "{}"],
      ["c3", JSON.stringify(image), "{}"],
    ]);
    link.resolveCall("c1", JSON.stringify({ base64: "AA==", mime: "image/png", width: 2, height: 1, extra: true }));
    link.resolveText("c2", JSON.stringify({ base64: "AA==" }));
    link.resolveCall("c3", "{");
    await expect(good).resolves.toEqual({ base64: "AA==", mime: "image/png", width: 2, height: 1 });
    await expect(bad).rejects.toThrow(/without base64/);
    await expect(garbled).rejects.toThrow(/not valid JSON/);
  });
  it("passes action payload and context as JSON, and an empty answer means null", async () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    const done = link.performAction("copy", { text: "x" }, { sessionId: "s", runId: "r", toolId: "m" });
    expect(callsOf(rec, "performAction")).toEqual([["c1", "copy", '{"text":"x"}', '{"sessionId":"s","runId":"r","toolId":"m"}']]);
    link.resolveCall("c1", "");
    await expect(done).resolves.toBeNull();
  });
  it("a host member that throws fails only that call", async () => {
    const link = new NativeLink(
      recorder({
        readText: () => {
          throw new Error("sandbox");
        },
      }).native,
    );
    await expect(link.readText("f", "x")).rejects.toThrow(/sandbox/);
    expect(link.outstanding().calls).toBe(0);
  });
  it("dispose rejects pending calls, cancels timers and fails open requests", async () => {
    const rec = recorder();
    const link = new NativeLink(rec.native);
    const pending = link.readText("f", "x");
    link.timers.setTimeout(() => {}, 10);
    const h = handlers();
    link.transport.send({ providerId: "p", url: "https://x.test", method: "GET" }, h);
    link.dispose();
    await expect(pending).rejects.toMatchObject({ info: { code: "cancelled" } });
    expect(callsOf(rec, "cancelTimer")).toEqual([["t1"]]);
    expect(callsOf(rec, "httpCancel")).toEqual([["h2"]]);
    expect(h.events).toEqual(["fail cancelled The core has been disposed"]);
    expect(link.outstanding()).toEqual({ calls: 0, timers: 0, requests: 0 });
    await expect(link.readText("f", "y")).rejects.toMatchObject({ info: { code: "cancelled" } });
    expect(() => link.transport.send({ providerId: "p", url: "https://x.test", method: "GET" }, handlers())).toThrow(/disposed/);
  });
});
