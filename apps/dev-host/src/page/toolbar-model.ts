/**
 * The simulated native toolbar without the DOM: grouping, icon stand-ins,
 * shortcut text and matching, and the controls for parameters. Kept free of
 * DOM types so the tests can run it under Node.
 */

import type { CommandShortcut, Json, ParamSpec, ViewCommand } from "@toolery/protocol";

/**
 * Text stand-ins for the icon names of the protocol. The macOS app maps the
 * same names to SF Symbols; a name not listed here is drawn as the label alone.
 */
export const ICON_GLYPHS: { readonly [icon: string]: string } = {
  copy: "❐",
  replace: "⇄",
  insert: "⤵",
  accept: "✓",
  reject: "✗",
  "accept-all": "✓✓",
  "reject-all": "✗✗",
  undo: "↶",
  redo: "↷",
  previous: "↑",
  next: "↓",
  explain: "?",
  "explain-all": "??",
  retry: "⟳",
  cancel: "■",
  close: "✕",
  edit: "✎",
  swap: "⇅",
  speak: "♪",
  "stop-speak": "♪✕",
};

export interface CommandGroup {
  /** The `group` of its commands; undefined for commands without one. */
  name: string | undefined;
  commands: ViewCommand[];
}

/**
 * Groups as the protocol describes them: commands with the same group are
 * drawn together in list order, groups in the order they first appear.
 * Commands without a group form one group of their own.
 */
export function groupCommands(commands: readonly ViewCommand[]): CommandGroup[] {
  const groups = new Map<string | undefined, CommandGroup>();
  for (const command of commands) {
    let group = groups.get(command.group);
    if (!group) {
      group = { name: command.group, commands: [] };
      groups.set(command.group, group);
    }
    group.commands.push(command);
  }
  return [...groups.values()];
}

function keyName(key: string): string {
  const names: { [key: string]: string } = { Enter: "↩", Escape: "Esc", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Backspace: "⌫", Delete: "⌦", " ": "Space" };
  return names[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** "⌘⇧C" on a Mac, "Ctrl+Shift+C" elsewhere. */
export function shortcutText(shortcut: CommandShortcut, mac: boolean): string {
  if (mac) return `${shortcut.alt ? "⌥" : ""}${shortcut.shift ? "⇧" : ""}${shortcut.mod ? "⌘" : ""}${keyName(shortcut.key)}`;
  return [shortcut.mod ? "Ctrl" : "", shortcut.alt ? "Alt" : "", shortcut.shift ? "Shift" : "", keyName(shortcut.key)].filter(Boolean).join("+");
}

/** The parts of a KeyboardEvent that matter for shortcuts. */
export interface KeyPress {
  key: string;
  /** The physical key, e.g. "KeyS". */
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * True when the key press is the shortcut: same key (letters without regard
 * to case), and exactly the modifiers it asks for. "mod" is Command on a Mac
 * and Control elsewhere. With Option a letter also matches by its physical
 * key, because Option changes the character on a Mac (⌥S types "ß").
 */
export function matchesShortcut(press: KeyPress, shortcut: CommandShortcut, mac: boolean): boolean {
  const same = press.key.length === 1 && shortcut.key.length === 1 ? press.key.toLowerCase() === shortcut.key.toLowerCase() : press.key === shortcut.key;
  const physical = shortcut.alt === true && /^[a-z]$/i.test(shortcut.key) && press.code === `Key${shortcut.key.toUpperCase()}`;
  const mod = mac ? press.metaKey : press.ctrlKey;
  const other = mac ? press.ctrlKey : press.metaKey;
  return (same || physical) && mod === (shortcut.mod === true) && !other && press.shiftKey === (shortcut.shift === true) && press.altKey === (shortcut.alt === true);
}

/** The first enabled command whose shortcut the key press is, if any. */
export function commandForKey(commands: readonly ViewCommand[], press: KeyPress, mac: boolean): ViewCommand | undefined {
  return commands.find((c) => c.enabled !== false && c.shortcut !== undefined && matchesShortcut(press, c.shortcut, mac));
}

export type ParamControl =
  | { kind: "select"; name: string; label: string; value: string; options: { value: string; label: string }[] }
  | { kind: "toggle"; name: string; label: string; value: boolean }
  | { kind: "number"; name: string; label: string; value: number; min?: number; max?: number }
  | { kind: "text"; name: string; label: string; value: string; multiline: boolean };

/**
 * Controls for the parameters the view named, in its order. A name the
 * tool does not declare is skipped (the runtime already drops those). The
 * value is the run's current one when it has the right type, else the default.
 */
export function paramControls(
  names: readonly string[],
  specs: { readonly [name: string]: ParamSpec },
  values: { readonly [name: string]: Json },
  localize: (text: unknown) => string,
): ParamControl[] {
  const controls: ParamControl[] = [];
  for (const name of names) {
    if (!Object.prototype.hasOwnProperty.call(specs, name)) continue;
    const spec = specs[name]!;
    const current = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : undefined;
    const label = spec.label === undefined ? name : localize(spec.label) || name;
    switch (spec.type) {
      case "enum": {
        const options = spec.options.map((o) => ({ value: o.value, label: o.label === undefined ? o.value : localize(o.label) || o.value }));
        const value = typeof current === "string" && options.some((o) => o.value === current) ? current : spec.default;
        controls.push({ kind: "select", name, label, value, options });
        break;
      }
      case "boolean":
        controls.push({ kind: "toggle", name, label, value: typeof current === "boolean" ? current : spec.default });
        break;
      case "number": {
        const control: ParamControl = { kind: "number", name, label, value: typeof current === "number" ? current : spec.default };
        if (spec.min !== undefined) control.min = spec.min;
        if (spec.max !== undefined) control.max = spec.max;
        controls.push(control);
        break;
      }
      case "string":
        controls.push({ kind: "text", name, label, value: typeof current === "string" ? current : spec.default, multiline: spec.multiline === true });
        break;
    }
  }
  return controls;
}
