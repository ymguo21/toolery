/**
 * The command protocol through the development host: a minimal fake view on
 * the channel declares commands, the host receives them, the host invokes a
 * command and changes a parameter. Does not depend on what the tools' views
 * declare.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RuntimeToViewMessage, ViewSnapshot, ViewToolbar } from "@toolery/protocol";
import type { HostEvent } from "../src/host.ts";
import { DevServer, type PageEvent } from "../src/server.ts";
import { RecordingChannel } from "../src/testing.ts";
import { EventReader, makeHost, textInput, type TestHost } from "./helpers.ts";

const COMMANDS = [
  { id: "copy", label: "Copy", icon: "copy", shortcut: { key: "c", mod: true, shift: true }, group: "result" },
  { id: "replace", label: "Replace", icon: "replace", primary: true, group: "result" },
  { id: "close", label: "Close", icon: "close" },
];

describe("commands through DevHost", () => {
  let t: TestHost;
  beforeEach(() => {
    t = makeHost({}, { fakeAi: true });
  });
  afterEach(() => t.cleanup());

  it("view declares → host receives → host invokes → view receives", async () => {
    const toolbars: Extract<HostEvent, { type: "toolbar" }>[] = [];
    t.host.on((event) => {
      if (event.type === "toolbar") toolbars.push(event);
    });
    const view = new RecordingChannel();
    // Declared before ready, as a view that sets up its commands first would.
    view.send({ type: "commands", commands: COMMANDS, params: ["target", "nope"] });
    view.ready();
    const { run } = await t.host.start("translate", textInput("Good morning."), { view });
    expect(toolbars).toHaveLength(1);
    expect(toolbars[0]).toMatchObject({ toolId: "translate", runId: run.runId, toolbar: { params: ["target"] } });
    expect(toolbars[0]!.toolbar.commands.map((c) => c.id)).toEqual(["copy", "replace", "close"]);
    expect(t.host.logs.entries().some((e) => e.message.includes("declared commands: copy, replace, close"))).toBe(true);

    run.command("copy");
    expect(view.messages.filter((m) => m.type === "command")).toEqual([{ type: "command", id: "copy" }]);

    // Disabled now: the host's click goes nowhere.
    view.send({ type: "commands", commands: COMMANDS.map((c) => (c.id === "copy" ? { ...c, enabled: false } : c)), params: ["target"] });
    expect(toolbars).toHaveLength(2);
    run.command("copy");
    expect(view.messages.filter((m) => m.type === "command")).toHaveLength(1);
    expect(t.host.logs.entries().some((e) => e.level === "warn" && e.message.includes("disabled"))).toBe(true);
    await run.done;
  });

  it("host changes a parameter → the pipeline runs again with it, keeping the toolbar", async () => {
    const view = new RecordingChannel().ready();
    const { run } = await t.host.start("translate", textInput("Good morning."), { view });
    view.send({ type: "commands", commands: COMMANDS, params: ["target"] });
    await run.done;
    const next = run.rerun({ params: { target: "zh-Hans" } });
    expect(next).not.toBe(run);
    const final = await next.done;
    expect(final.status).toBe("done");
    expect(final.params.target).toBe("zh-Hans");
    expect(view.lastSnapshot()?.state.runId).toBe(next.runId);
    expect(view.lastSnapshot()?.state.params.target).toBe("zh-Hans");
    expect(next.toolbar?.commands.map((c) => c.id)).toEqual(["copy", "replace", "close"]);
    next.command("replace");
    expect(view.messages.at(-1)).toEqual({ type: "command", id: "replace" });
  });

  it("reports the channel's nativeToolbar in snapshots", async () => {
    const view = new RecordingChannel();
    view.nativeToolbar = true;
    view.ready();
    const { run } = await t.host.start("translate", textInput("Hi."), { view });
    await run.done;
    expect(view.snapshots().every((s) => s.nativeToolbar === true)).toBe(true);
  });
});

describe("commands through DevServer", () => {
  let t: TestHost;
  let server: DevServer;
  let base: string;
  let reader: EventReader;

  beforeEach(async () => {
    t = makeHost({}, { fakeAi: true });
    server = new DevServer(t.host, { actionTimeoutMs: 2000 });
    base = await server.listen(0);
    reader = new EventReader(base);
    await reader.waitFor((events) => events.some((e) => e.type === "hello"));
  });

  afterEach(async () => {
    reader.close();
    await server.close();
    t.cleanup();
  });

  const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const viewMessages = (panelId: string): RuntimeToViewMessage[] =>
    reader.events.flatMap((e) => (e.type === "view" && e.panelId === panelId ? [e.message] : []));

  const snapshots = (panelId: string): ViewSnapshot[] => viewMessages(panelId).flatMap((m) => (m.type === "snapshot" ? [m.snapshot] : []));

  async function open(): Promise<string> {
    const started = (await (await post("api/run", { toolId: "translate", input: { kind: "text", text: "Good morning." } })).json()) as { panelId: string };
    await post(`api/panels/${started.panelId}/message`, { message: { type: "commands", commands: COMMANDS, params: ["target", "removeLineBreaks", "bogus"] } });
    await post(`api/panels/${started.panelId}/message`, { message: { type: "ready" } });
    await reader.waitFor(() => snapshots(started.panelId).some((s) => s.state.status === "done"));
    return started.panelId;
  }

  it("sends the declared toolbar to the page, and the page's command to the view", async () => {
    const panelId = await open();
    const toolbarEvent = await reader.waitFor((events) => events.find((e): e is Extract<PageEvent, { type: "toolbar" }> => e.type === "toolbar"));
    expect(toolbarEvent.panelId).toBe(panelId);
    const toolbar: ViewToolbar = toolbarEvent.toolbar;
    expect(toolbar.params).toEqual(["target", "removeLineBreaks"]);
    expect(toolbar.commands[0]).toEqual({ id: "copy", label: "Copy", icon: "copy", enabled: true, primary: false, shortcut: { key: "c", mod: true, shift: true }, group: "result" });

    expect((await post(`api/panels/${panelId}/command`, { id: "copy" })).status).toBe(200);
    await reader.waitFor(() => viewMessages(panelId).some((m) => m.type === "command" && m.id === "copy"));

    // Unknown ids are accepted by the endpoint and dropped by the runtime with a warning.
    expect((await post(`api/panels/${panelId}/command`, { id: "explode" })).status).toBe(200);
    await reader.waitFor((events) => events.some((e) => e.type === "log" && JSON.stringify(e.entry).includes('Ignoring command \\"explode\\"')));
    expect(viewMessages(panelId).filter((m) => m.type === "command")).toHaveLength(1);

    expect((await post(`api/panels/${panelId}/command`, {})).status).toBe(400);
    await post(`api/panels/${panelId}/close`, {});
    expect((await post(`api/panels/${panelId}/command`, { id: "copy" })).status).toBe(404);
  });

  it("reruns with a parameter the page's control changed", async () => {
    const panelId = await open();
    const response = await post(`api/panels/${panelId}/rerun`, { params: { target: "zh-Hans" } });
    expect(response.status).toBe(200);
    const { runId } = (await response.json()) as { runId: string };
    await reader.waitFor(() => snapshots(panelId).some((s) => s.state.runId === runId && s.state.status === "done"));
    expect(snapshots(panelId).at(-1)!.state.params.target).toBe("zh-Hans");
    // The end of the new run is reported to the debug column too.
    await reader.waitFor((events) => events.some((e) => e.type === "pipeline" && e.state.runId === runId && e.state.status === "done"));
    // The toolbar belongs to the view page, so it is not declared again after the rerun.
    expect(reader.events.filter((e) => e.type === "toolbar")).toHaveLength(1);
    await post(`api/panels/${panelId}/command`, { id: "replace" });
    await reader.waitFor(() => viewMessages(panelId).some((m) => m.type === "command" && m.id === "replace"));

    const bad = await post(`api/panels/${panelId}/rerun`, { params: "fr" });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe("bad_request");
  });

  it("switches the simulated native toolbar while the panel is open", async () => {
    const panelId = await open();
    expect(snapshots(panelId).every((s) => s.nativeToolbar === false)).toBe(true);
    const state = (await (await fetch(`${base}api/state`)).json()) as { settings: { nativeToolbar: boolean } };
    expect(state.settings.nativeToolbar).toBe(false);

    await post("api/settings", { nativeToolbar: true });
    await reader.waitFor(() => snapshots(panelId).at(-1)?.nativeToolbar === true);
    // Snapshots the runtime makes from now on read the channel, which says true too.
    const response = await post(`api/panels/${panelId}/rerun`, { params: { removeLineBreaks: false } });
    const { runId } = (await response.json()) as { runId: string };
    await reader.waitFor(() => snapshots(panelId).some((s) => s.state.runId === runId && s.state.status === "done"));
    expect(snapshots(panelId).filter((s) => s.state.runId === runId).every((s) => s.nativeToolbar === true)).toBe(true);

    await post("api/settings", { nativeToolbar: false });
    await reader.waitFor(() => snapshots(panelId).at(-1)?.nativeToolbar === false);
    // The core never sees the switch as a setting.
    expect(t.host.settings.host()).not.toHaveProperty("nativeToolbar");

    // A panel opened while the switch is on starts with it.
    await post("api/settings", { nativeToolbar: true });
    const second = await open();
    expect(snapshots(second).every((s) => s.nativeToolbar === true)).toBe(true);
  });

  it("serves a page with the switch and the toolbar slot outside the frame", async () => {
    const html = await (await fetch(base)).text();
    expect(html).toContain('id="native-toolbar-toggle"');
    expect(html.indexOf('id="native-toolbar"')).toBeLessThan(html.indexOf('<iframe id="frame"'));
  });
});
