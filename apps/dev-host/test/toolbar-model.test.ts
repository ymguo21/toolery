import { describe, expect, it } from "vitest";
import { COMMAND_ICONS, type ParamSpec, type ViewCommand } from "@toolery/protocol";
import { ICON_GLYPHS, commandForKey, groupCommands, matchesShortcut, paramControls, shortcutText, type KeyPress } from "../src/page/toolbar-model.ts";

const press = (key: string, mods: Partial<Omit<KeyPress, "key">> = {}): KeyPress => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

describe("simulated toolbar model", () => {
  it("has a stand-in for every icon name of the protocol", () => {
    for (const icon of COMMAND_ICONS) expect(ICON_GLYPHS[icon]).toBeTruthy();
  });

  it("groups commands by group, in order of first appearance", () => {
    const commands: ViewCommand[] = [
      { id: "a", label: "A", group: "nav" },
      { id: "b", label: "B" },
      { id: "c", label: "C", group: "edit" },
      { id: "d", label: "D", group: "nav" },
      { id: "e", label: "E" },
    ];
    expect(groupCommands(commands).map((g) => [g.name, g.commands.map((c) => c.id)])).toEqual([
      ["nav", ["a", "d"]],
      [undefined, ["b", "e"]],
      ["edit", ["c"]],
    ]);
    expect(groupCommands([])).toEqual([]);
  });

  it("writes shortcuts the platform's way", () => {
    expect(shortcutText({ key: "c", mod: true, shift: true }, true)).toBe("⇧⌘C");
    expect(shortcutText({ key: "c", mod: true, shift: true }, false)).toBe("Ctrl+Shift+C");
    expect(shortcutText({ key: "Enter", mod: true }, true)).toBe("⌘↩");
    expect(shortcutText({ key: "Escape" }, false)).toBe("Esc");
    expect(shortcutText({ key: "F5", alt: true }, false)).toBe("Alt+F5");
  });

  it("matches shortcuts with exactly the asked modifiers, letters without regard to case", () => {
    const copy = { key: "c", mod: true, shift: true };
    expect(matchesShortcut(press("C", { metaKey: true, shiftKey: true }), copy, true)).toBe(true);
    expect(matchesShortcut(press("c", { ctrlKey: true, shiftKey: true }), copy, false)).toBe(true);
    expect(matchesShortcut(press("c", { ctrlKey: true, shiftKey: true }), copy, true)).toBe(false);
    expect(matchesShortcut(press("c", { metaKey: true }), copy, true)).toBe(false);
    expect(matchesShortcut(press("c", { metaKey: true, shiftKey: true, altKey: true }), copy, true)).toBe(false);
    expect(matchesShortcut(press("Enter"), { key: "Enter" }, true)).toBe(true);
    expect(matchesShortcut(press("enter"), { key: "Enter" }, true)).toBe(false);
  });

  it("matches a letter with Option by its physical key, because Option changes the character on a Mac", () => {
    const speak = { key: "s", mod: true, alt: true };
    expect(matchesShortcut(press("ß", { code: "KeyS", metaKey: true, altKey: true }), speak, true)).toBe(true);
    expect(matchesShortcut(press("s", { ctrlKey: true, altKey: true }), speak, false)).toBe(true);
    expect(matchesShortcut(press("∂", { code: "KeyD", metaKey: true, altKey: true }), speak, true)).toBe(false);
    expect(matchesShortcut(press("ß", { code: "KeyS", metaKey: true }), { key: "s", mod: true }, true)).toBe(false);
  });

  it("finds the first enabled command for a key press", () => {
    const commands: ViewCommand[] = [
      { id: "off", label: "Off", enabled: false, shortcut: { key: "j" } },
      { id: "next", label: "Next", shortcut: { key: "j" } },
      { id: "plain", label: "Plain" },
    ];
    expect(commandForKey(commands, press("j"), true)?.id).toBe("next");
    expect(commandForKey(commands, press("k"), true)).toBeUndefined();
    expect(commandForKey([commands[0]!], press("j"), true)).toBeUndefined();
  });

  it("builds controls for the named parameters with localized labels", () => {
    const specs: { [name: string]: ParamSpec } = {
      target: { type: "enum", label: { en: "Target", "zh-Hans": "目标" }, default: "auto", options: [{ value: "auto", label: { en: "Automatic" } }, { value: "fr" }] },
      join: { type: "boolean", default: true },
      size: { type: "number", label: "Size", default: 3, min: 1, max: 9 },
      note: { type: "string", default: "", multiline: true },
    };
    const localize = (text: unknown): string => (typeof text === "string" ? text : ((text as { en?: string }).en ?? ""));
    const controls = paramControls(["note", "target", "missing", "join", "size"], specs, { target: "fr", join: "yes", size: 5 }, localize);
    expect(controls).toEqual([
      { kind: "text", name: "note", label: "note", value: "", multiline: true },
      {
        kind: "select",
        name: "target",
        label: "Target",
        value: "fr",
        options: [
          { value: "auto", label: "Automatic" },
          { value: "fr", label: "fr" },
        ],
      },
      // A value of the wrong type falls back to the default.
      { kind: "toggle", name: "join", label: "join", value: true },
      { kind: "number", name: "size", label: "Size", value: 5, min: 1, max: 9 },
    ]);
    // An enum value that is not an option falls back to the default.
    expect(paramControls(["target"], specs, { target: "xx" }, localize)[0]).toMatchObject({ value: "auto" });
  });
});
