/**
 * Structural checks for messages coming from a view. A view is untrusted page
 * code, so nothing it sends is assumed to match the protocol types.
 */

import type { CommandShortcut, ImageRef, JsonObject, ViewCommand, ViewToolbar, ViewToRuntimeMessage } from "@toolery/protocol";
import { describeType, isJsonObject, isPlainObject } from "./json.ts";
import { ID_PATTERN } from "./validate.ts";

/**
 * A parsed message. `warnings` lists parts of an otherwise usable message
 * that were dropped or shortened (only "commands" messages produce them).
 */
export type ParsedViewMessage = { ok: true; message: ViewToRuntimeMessage; warnings: string[] } | { ok: false; reason: string };

export interface ParseViewMessageOptions {
  /**
   * Parameter names the tool declares. A "commands" message may only name
   * these in `params`; others are dropped with a warning. Without this list
   * every well-formed name is kept.
   */
  declaredParams?: readonly string[];
}

/** Commands beyond this many are dropped. A toolbar with more is not usable anyway. */
export const MAX_COMMANDS = 40;
/** Longest command id. */
export const MAX_COMMAND_ID_LENGTH = 64;
/** Labels longer than this are cut (with "…"), not dropped. */
export const MAX_LABEL_LENGTH = 80;
/** Longest icon name and group name; longer ones are dropped. */
export const MAX_NAME_LENGTH = 40;
/** Longest `shortcut.key`. `KeyboardEvent.key` values are short ("ArrowDown", "Escape"). */
export const MAX_SHORTCUT_KEY_LENGTH = 24;
/** Parameter controls beyond this many are dropped. */
export const MAX_TOOLBAR_PARAMS = 16;

/** Icon names: lower-case letters, digits and "-", like the names in COMMAND_ICONS. */
const ICON_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function cut(text: string, max: number): string {
  // Counts code points, so a surrogate pair is never split.
  const points = Array.from(text);
  return points.length <= max ? text : `${points.slice(0, max - 1).join("")}…`;
}

function parseShortcut(raw: unknown, where: string, warnings: string[]): CommandShortcut | undefined {
  if (raw === undefined) return undefined;
  const drop = (reason: string): undefined => {
    warnings.push(`${where}: shortcut dropped: ${reason}`);
    return undefined;
  };
  if (!isPlainObject(raw)) return drop(`it is ${describeType(raw)}, not an object`);
  if (typeof raw.key !== "string" || raw.key === "") return drop("key is not a non-empty string");
  if (Array.from(raw.key).length > MAX_SHORTCUT_KEY_LENGTH) return drop(`key is longer than ${MAX_SHORTCUT_KEY_LENGTH} characters`);
  const shortcut: CommandShortcut = { key: raw.key };
  for (const flag of ["mod", "shift", "alt"] as const) {
    const value = raw[flag];
    if (value === undefined) continue;
    if (typeof value !== "boolean") return drop(`${flag} is not a boolean`);
    if (value) shortcut[flag] = true;
  }
  return shortcut;
}

/**
 * Checks one command. Returns null when the command as a whole is unusable
 * (bad id or label); optional fields that are wrong are dropped one by one.
 * The result always has `enabled` and `primary` as booleans.
 */
function parseCommand(raw: unknown, index: number, warnings: string[]): ViewCommand | null {
  const where = `command ${index}`;
  if (!isPlainObject(raw)) {
    warnings.push(`${where} dropped: it is ${describeType(raw)}, not an object`);
    return null;
  }
  const { id, label } = raw;
  if (typeof id !== "string" || !ID_PATTERN.test(id) || id.length > MAX_COMMAND_ID_LENGTH) {
    warnings.push(
      `${where} dropped: id ${typeof id === "string" ? JSON.stringify(id) : describeType(id)} is not 1–${MAX_COMMAND_ID_LENGTH} lower-case letters, digits and "-"`,
    );
    return null;
  }
  const named = `command "${id}"`;
  if (typeof label !== "string" || label.trim() === "") {
    warnings.push(`${named} dropped: label is not a non-empty string`);
    return null;
  }
  const command: ViewCommand = { id, label: cut(label, MAX_LABEL_LENGTH), enabled: true, primary: false };
  if (command.label !== label) warnings.push(`${named}: label cut to ${MAX_LABEL_LENGTH} characters`);
  if (raw.icon !== undefined) {
    if (typeof raw.icon === "string" && ICON_PATTERN.test(raw.icon) && raw.icon.length <= MAX_NAME_LENGTH) command.icon = raw.icon;
    else warnings.push(`${named}: icon dropped: not a name of lower-case letters, digits and "-"`);
  }
  for (const flag of ["enabled", "primary"] as const) {
    const value = raw[flag];
    if (value === undefined) continue;
    if (typeof value === "boolean") command[flag] = value;
    else warnings.push(`${named}: ${flag} ignored: not a boolean`);
  }
  if (raw.toolbar !== undefined) {
    if (typeof raw.toolbar === "boolean") {
      if (!raw.toolbar) command.toolbar = false;
    } else warnings.push(`${named}: toolbar ignored: not a boolean`);
  }
  const shortcut = parseShortcut(raw.shortcut, named, warnings);
  if (shortcut) command.shortcut = shortcut;
  if (raw.group !== undefined) {
    if (typeof raw.group === "string" && raw.group !== "" && Array.from(raw.group).length <= MAX_NAME_LENGTH) command.group = raw.group;
    else warnings.push(`${named}: group dropped: not a non-empty string of at most ${MAX_NAME_LENGTH} characters`);
  }
  return command;
}

/**
 * Cleans the content of a "commands" message into a ViewToolbar. Only a
 * `commands` member that is not an array makes the message unusable (null);
 * everything else is repaired: bad commands are dropped, a repeated id keeps
 * its first command, only the first `primary` stays primary, unknown members
 * are left out, and `params` keeps each declared name once.
 */
export function parseToolbar(raw: { [key: string]: unknown }, options: ParseViewMessageOptions, warnings: string[]): ViewToolbar | null {
  if (!Array.isArray(raw.commands)) return null;
  const commands: ViewCommand[] = [];
  const seen = new Set<string>();
  let primary: string | null = null;
  raw.commands.forEach((item: unknown, index) => {
    const command = parseCommand(item, index, warnings);
    if (!command) return;
    if (seen.has(command.id)) {
      warnings.push(`command ${index} dropped: the id "${command.id}" is already used by an earlier command`);
      return;
    }
    if (commands.length >= MAX_COMMANDS) {
      warnings.push(`command "${command.id}" dropped: more than ${MAX_COMMANDS} commands`);
      return;
    }
    seen.add(command.id);
    if (command.primary) {
      if (primary === null) primary = command.id;
      else {
        warnings.push(`command "${command.id}": primary ignored: "${primary}" is already primary`);
        command.primary = false;
      }
    }
    commands.push(command);
  });

  const params: string[] = [];
  if (raw.params !== undefined && !Array.isArray(raw.params)) {
    warnings.push(`params ignored: it is ${describeType(raw.params)}, not an array`);
  } else if (Array.isArray(raw.params)) {
    const declared = options.declaredParams ? new Set(options.declaredParams) : null;
    for (const name of raw.params as unknown[]) {
      if (typeof name !== "string") {
        warnings.push(`params: ${describeType(name)} entry dropped`);
      } else if (declared ? !declared.has(name) : name === "") {
        warnings.push(`params: "${name}" dropped: the tool declares no such parameter`);
      } else if (params.includes(name)) {
        // Listed twice: the control is drawn once.
      } else if (params.length >= MAX_TOOLBAR_PARAMS) {
        warnings.push(`params: "${name}" dropped: more than ${MAX_TOOLBAR_PARAMS} parameters`);
      } else {
        params.push(name);
      }
    }
  }
  return { commands, params };
}

function isImageRef(value: unknown): value is ImageRef {
  return (
    isPlainObject(value) &&
    typeof value.id === "string" &&
    typeof value.mime === "string" &&
    typeof value.width === "number" &&
    typeof value.height === "number"
  );
}

function requestId(value: { [key: string]: unknown }): string | null {
  return typeof value.requestId === "string" && value.requestId !== "" ? value.requestId : null;
}

function payload(value: unknown): JsonObject | null {
  if (value === undefined) return {};
  return isJsonObject(value) ? value : null;
}

/**
 * Returns a well-formed copy of the message, or the reason it is not one. A
 * missing `payload` is read as `{}`. A "commands" message is repaired rather
 * than refused where possible (see `parseToolbar`); what was dropped is in
 * `warnings`.
 */
export function parseViewMessage(raw: unknown, options: ParseViewMessageOptions = {}): ParsedViewMessage {
  if (!isPlainObject(raw)) return { ok: false, reason: `message is ${describeType(raw)}, not an object` };
  const bad = (reason: string): ParsedViewMessage => ({ ok: false, reason: `"${String(raw.type)}" message: ${reason}` });
  const good = (message: ViewToRuntimeMessage, warnings: string[] = []): ParsedViewMessage => ({ ok: true, message, warnings });
  switch (raw.type) {
    case "ready":
      return good({ type: "ready" });
    case "cancel":
      return good({ type: "cancel" });
    case "commands": {
      const warnings: string[] = [];
      const toolbar = parseToolbar(raw, options, warnings);
      if (!toolbar) return bad("commands is not an array");
      return good({ type: "commands", commands: toolbar.commands, params: toolbar.params }, warnings);
    }
    case "emit": {
      const id = requestId(raw);
      if (id === null) return bad("missing requestId");
      if (typeof raw.event !== "string" || raw.event === "") return bad("missing event name");
      const data = payload(raw.payload);
      if (data === null) return bad("payload is not a JSON object");
      return good({ type: "emit", requestId: id, event: raw.event, payload: data });
    }
    case "action": {
      const id = requestId(raw);
      if (id === null) return bad("missing requestId");
      if (typeof raw.action !== "string") return bad("missing action name");
      const data = payload(raw.payload);
      if (data === null) return bad("payload is not a JSON object");
      // The action name is checked against the manifest later; unknown names are refused there.
      return good({ type: "action", requestId: id, action: raw.action as never, payload: data });
    }
    case "rerun": {
      if (raw.text !== undefined && typeof raw.text !== "string") return bad("text is not a string");
      if (raw.params !== undefined && !isJsonObject(raw.params)) return bad("params is not a JSON object");
      const message: ViewToRuntimeMessage = { type: "rerun" };
      if (typeof raw.text === "string") message.text = raw.text;
      if (raw.params !== undefined) message.params = raw.params as JsonObject;
      return good(message);
    }
    case "follow-up": {
      // Trimming and refusing an empty instruction is the runtime's business: it warns about it.
      if (typeof raw.instruction !== "string") return bad("instruction is not a string");
      return good({ type: "follow-up", instruction: raw.instruction });
    }
    case "resize": {
      if (typeof raw.height !== "number" || !Number.isFinite(raw.height) || raw.height < 0) return bad("height is not a non-negative number");
      return good({ type: "resize", height: raw.height });
    }
    case "image": {
      const id = requestId(raw);
      if (id === null) return bad("missing requestId");
      if (!isImageRef(raw.image)) return bad("image is not an ImageRef");
      if (raw.maxEdge !== undefined && (typeof raw.maxEdge !== "number" || !(raw.maxEdge > 0))) return bad("maxEdge is not a positive number");
      const message: ViewToRuntimeMessage = { type: "image", requestId: id, image: { ...raw.image } };
      if (typeof raw.maxEdge === "number") message.maxEdge = raw.maxEdge;
      return good(message);
    }
    default:
      return { ok: false, reason: `unknown message type ${JSON.stringify(raw.type) ?? describeType(raw.type)}` };
  }
}
