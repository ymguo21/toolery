/**
 * Hand-written structural validation of manifests.
 *
 * Every problem found is collected with its path (e.g. `steps[1].use`), and
 * one TooleryError lists them all: code "invalid_manifest",
 * `detail.issues` holds `{ path, message }` entries.
 * Unknown keys are errors, so typos ("whith") do not pass silently.
 */

import {
  API_VERSION,
  TooleryError,
  type ActionName,
  type IconColor,
  type Json,
  type ToolManifest,
  type ParamSpec,
} from "@toolery/protocol";
import { describeType, hasOwn, isJson, isPlainObject } from "./json.ts";
import { classifyString, walkStrings } from "./refs.ts";

/** Lower-case letters, digits and "-", starting with a letter or digit. Used for tool ids and step ids. */
export const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
/** Parameter and event names: a letter, then letters, digits, "_" or "-". */
export const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;
/** Step ids that would be ambiguous with reference roots. */
export const RESERVED_STEP_IDS: readonly string[] = ["input", "params", "steps", "event", "settings"];
export const KNOWN_ACTIONS: readonly ActionName[] = ["copy", "replace-selection", "insert-after-selection", "open-url", "close"];
export const ICON_COLORS: readonly IconColor[] = ["blue", "green", "purple", "orange", "red", "pink", "teal", "yellow", "gray"];
const CORE_REF = /^core\/[a-z0-9][a-z0-9-]*$/;

export interface ValidationIssue {
  path: string;
  message: string;
}

class Issues {
  readonly list: ValidationIssue[] = [];
  add(path: string, message: string): void {
    this.list.push({ path: path || "(root)", message });
  }
}

type Obj = { [key: string]: unknown };

function join(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

function checkKeys(value: Obj, path: string, allowed: readonly string[], issues: Issues): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) issues.add(join(path, key), `unknown key (allowed: ${allowed.join(", ")})`);
  }
}

function expectObject(value: unknown, path: string, issues: Issues): value is Obj {
  if (isPlainObject(value)) return true;
  issues.add(path, `expected an object, got ${describeType(value)}`);
  return false;
}

function expectString(value: unknown, path: string, issues: Issues, nonEmpty = true): value is string {
  if (typeof value !== "string") {
    issues.add(path, `expected a string, got ${describeType(value)}`);
    return false;
  }
  if (nonEmpty && value.trim() === "") {
    issues.add(path, "must not be empty");
    return false;
  }
  return true;
}

function checkLocalized(value: unknown, path: string, issues: Issues): void {
  if (typeof value === "string") {
    if (value.trim() === "") issues.add(path, "must not be empty");
    return;
  }
  if (!isPlainObject(value)) {
    issues.add(path, `expected a string or an object of locale → string, got ${describeType(value)}`);
    return;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) issues.add(path, "must have at least one locale");
  for (const [locale, text] of entries) {
    if (!/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(locale)) issues.add(join(path, locale), "not a BCP 47 language tag");
    if (typeof text !== "string") issues.add(join(path, locale), `expected a string, got ${describeType(text)}`);
  }
}

/**
 * Checks a relative path to a file inside the folder: must start with "./",
 * must not climb out with "..", no backslashes, no empty segments.
 */
export function checkRelativePath(value: string): string | null {
  if (!value.startsWith("./")) return 'must start with "./"';
  if (value.includes("\\")) return 'must use "/" as separator';
  let depth = 0;
  const segments = value.slice(2).split("/");
  for (const segment of segments) {
    if (segment === "" ) return "contains an empty path segment";
    if (segment === ".") continue;
    if (segment === "..") {
      depth -= 1;
      if (depth < 0) return 'must not leave the folder with ".."';
    } else depth += 1;
  }
  if (depth === 0) return "does not name a file";
  return null;
}

function checkBlockRef(value: unknown, path: string, issues: Issues): void {
  if (!expectString(value, path, issues)) return;
  if (value.startsWith("core/")) {
    if (!CORE_REF.test(value)) issues.add(path, `"${value}" is not a valid built-in name (core/<lower-case letters, digits, "-">)`);
    return;
  }
  if (value.startsWith("./")) {
    const problem = checkRelativePath(value);
    if (problem) issues.add(path, `"${value}" ${problem}`);
    return;
  }
  issues.add(path, `"${value}" must be "core/<name>" or a "./" path`);
}

/** Context of a `with` map: main steps and the view may not use `$event`. */
type WithContext = "main" | "handler" | "view";

function checkWith(value: unknown, path: string, context: WithContext, issues: Issues): void {
  if (!expectObject(value, path, issues)) return;
  for (const [key, item] of Object.entries(value)) {
    const itemPath = join(path, key);
    if (!isJson(item)) {
      issues.add(itemPath, "not a JSON value");
      continue;
    }
    walkStrings(item, itemPath, (text, stringPath) => {
      const kind = classifyString(text);
      if (kind.kind === "invalid") issues.add(stringPath, kind.reason);
      else if (kind.kind === "ref" && kind.ref.root === "event" && context !== "handler") {
        issues.add(stringPath, '"$event" is only available in steps under "on"');
      }
    });
  }
}

function checkStepSpec(value: unknown, path: string, context: WithContext, issues: Issues): string | null {
  if (!expectObject(value, path, issues)) return null;
  checkKeys(value, path, ["id", "use", "with"], issues);
  let id: string | null = null;
  if (expectString(value.id, join(path, "id"), issues)) {
    if (!ID_PATTERN.test(value.id)) issues.add(join(path, "id"), `"${value.id}" may contain only lower-case letters, digits and "-", starting with a letter or digit`);
    else if (RESERVED_STEP_IDS.includes(value.id)) issues.add(join(path, "id"), `"${value.id}" is reserved (${RESERVED_STEP_IDS.join(", ")})`);
    else id = value.id;
  }
  checkBlockRef(value.use, join(path, "use"), issues);
  if (value.with !== undefined) checkWith(value.with, join(path, "with"), context, issues);
  return id;
}

function checkStepList(value: unknown, path: string, context: WithContext, issues: Issues): void {
  if (!Array.isArray(value)) {
    issues.add(path, `expected an array of steps, got ${describeType(value)}`);
    return;
  }
  const seen = new Set<string>();
  value.forEach((item, index) => {
    const itemPath = `${path}[${index}]`;
    const id = checkStepSpec(item, itemPath, context, issues);
    if (id === null) return;
    if (seen.has(id)) issues.add(join(itemPath, "id"), `duplicate step id "${id}"`);
    seen.add(id);
  });
}

/** Why `value` is not acceptable for `spec`, or null if it is. Shared with parameter resolution. */
export function paramValueProblem(spec: ParamSpec, value: unknown): string | null {
  switch (spec.type) {
    case "string":
      return typeof value === "string" ? null : `expected a string, got ${describeType(value)}`;
    case "boolean":
      return typeof value === "boolean" ? null : `expected a boolean, got ${describeType(value)}`;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) return `expected a number, got ${describeType(value)}`;
      if (spec.min !== undefined && value < spec.min) return `${value} is below the minimum ${spec.min}`;
      if (spec.max !== undefined && value > spec.max) return `${value} is above the maximum ${spec.max}`;
      return null;
    case "enum":
      if (typeof value !== "string") return `expected a string, got ${describeType(value)}`;
      return spec.options.some((option) => option.value === value)
        ? null
        : `"${value}" is not one of ${spec.options.map((option) => `"${option.value}"`).join(", ")}`;
  }
}

function checkParamSpec(value: unknown, path: string, issues: Issues): void {
  if (!expectObject(value, path, issues)) return;
  const type = value.type;
  const common = ["type", "label", "default"];
  if (value.label !== undefined) checkLocalized(value.label, join(path, "label"), issues);
  switch (type) {
    case "string":
      checkKeys(value, path, [...common, "multiline"], issues);
      if (value.multiline !== undefined && typeof value.multiline !== "boolean") issues.add(join(path, "multiline"), "expected a boolean");
      break;
    case "boolean":
      checkKeys(value, path, common, issues);
      break;
    case "number":
      checkKeys(value, path, [...common, "min", "max"], issues);
      for (const bound of ["min", "max"] as const) {
        const b = value[bound];
        if (b !== undefined && (typeof b !== "number" || !Number.isFinite(b))) issues.add(join(path, bound), "expected a number");
      }
      if (typeof value.min === "number" && typeof value.max === "number" && value.min > value.max) issues.add(path, "min is greater than max");
      break;
    case "enum": {
      checkKeys(value, path, [...common, "options"], issues);
      const options = value.options;
      if (!Array.isArray(options) || options.length === 0) {
        issues.add(join(path, "options"), "expected a non-empty array");
        break;
      }
      const seen = new Set<string>();
      options.forEach((option, index) => {
        const optionPath = `${join(path, "options")}[${index}]`;
        if (!expectObject(option, optionPath, issues)) return;
        checkKeys(option, optionPath, ["value", "label"], issues);
        if (expectString(option.value, join(optionPath, "value"), issues, false)) {
          if (seen.has(option.value)) issues.add(join(optionPath, "value"), `duplicate option "${option.value}"`);
          seen.add(option.value);
        }
        if (option.label !== undefined) checkLocalized(option.label, join(optionPath, "label"), issues);
      });
      break;
    }
    default:
      issues.add(join(path, "type"), `expected "string", "boolean", "number" or "enum", got ${JSON.stringify(type) ?? describeType(type)}`);
      return;
  }
  if (!hasOwn(value, "default")) {
    issues.add(join(path, "default"), "missing");
    return;
  }
  // Only check the default against a spec whose own shape is sound enough.
  const problem = safeParamProblem(value, value.default);
  if (problem) issues.add(join(path, "default"), problem);
}

function safeParamProblem(spec: Obj, value: unknown): string | null {
  try {
    return paramValueProblem(spec as unknown as ParamSpec, value);
  } catch {
    return null;
  }
}

function checkActions(value: unknown, path: string, issues: Issues): void {
  if (!Array.isArray(value)) {
    issues.add(path, `expected an array, got ${describeType(value)}`);
    return;
  }
  value.forEach((action, index) => {
    if (typeof action !== "string" || !(KNOWN_ACTIONS as readonly string[]).includes(action)) {
      issues.add(`${path}[${index}]`, `unknown action ${JSON.stringify(action) ?? describeType(action)} (known: ${KNOWN_ACTIONS.join(", ")})`);
    }
  });
}

/** `followUp.step` must name a step of the main list; handler steps never run on a finished result. */
function checkFollowUp(value: unknown, steps: unknown, issues: Issues): void {
  if (!expectObject(value, "followUp", issues)) return;
  checkKeys(value, "followUp", ["step", "mode", "placeholder"], issues);
  if (expectString(value.step, "followUp.step", issues)) {
    const ids = Array.isArray(steps) ? steps.map((step: unknown) => (isPlainObject(step) ? step.id : undefined)) : [];
    if (!ids.includes(value.step)) issues.add("followUp.step", `"${value.step}" is not the id of a step in "steps"`);
  }
  if (value.mode !== "revise" && value.mode !== "thread") {
    issues.add("followUp.mode", `expected "revise" or "thread", got ${JSON.stringify(value.mode) ?? describeType(value.mode)}`);
  }
  if (value.placeholder !== undefined) checkLocalized(value.placeholder, "followUp.placeholder", issues);
}

function fail(subject: string, issues: Issues): never {
  const shown = issues.list.slice(0, 20).map((issue) => `${issue.path}: ${issue.message}`);
  if (issues.list.length > shown.length) shown.push(`… and ${issues.list.length - shown.length} more`);
  throw new TooleryError({
    code: "invalid_manifest",
    message: `${subject} is invalid: ${shown.join("; ")}`,
    detail: { issues: issues.list.map((issue) => ({ path: issue.path, message: issue.message })) as Json },
  });
}

/**
 * Validates a parsed `tool.json` and returns it typed. `source` names the
 * file in the error message. Throws TooleryError "invalid_manifest".
 */
export function validateManifest(value: unknown, source = "tool manifest"): ToolManifest {
  const issues = new Issues();
  if (!expectObject(value, "", issues)) fail(source, issues);
  checkKeys(value, "", ["api", "id", "name", "version", "description", "icon", "input", "panel", "params", "steps", "view", "on", "actions", "followUp"], issues);
  if (value.api !== API_VERSION) issues.add("api", `must be ${API_VERSION}, got ${JSON.stringify(value.api) ?? describeType(value.api)}`);
  if (expectString(value.id, "id", issues) && !ID_PATTERN.test(value.id)) {
    issues.add("id", `"${value.id}" may contain only lower-case letters, digits and "-", starting with a letter or digit`);
  }
  checkLocalized(value.name, "name", issues);
  expectString(value.version, "version", issues);
  if (value.description !== undefined) checkLocalized(value.description, "description", issues);
  if (value.icon !== undefined && expectObject(value.icon, "icon", issues)) {
    checkKeys(value.icon, "icon", ["symbol", "color"], issues);
    expectString(value.icon.symbol, "icon.symbol", issues);
    const color = value.icon.color;
    if (color !== undefined && !(ICON_COLORS as readonly unknown[]).includes(color)) {
      issues.add("icon.color", `expected one of ${ICON_COLORS.join(", ")}, got ${JSON.stringify(color) ?? describeType(color)}`);
    }
  }
  if (!Array.isArray(value.input) || value.input.length === 0) {
    issues.add("input", 'expected a non-empty array of "text" / "image"');
  } else {
    const seen = new Set<unknown>();
    value.input.forEach((kind, index) => {
      if (kind !== "text" && kind !== "image") issues.add(`input[${index}]`, `expected "text" or "image", got ${JSON.stringify(kind) ?? describeType(kind)}`);
      else if (seen.has(kind)) issues.add(`input[${index}]`, `duplicate "${kind}"`);
      seen.add(kind);
    });
  }
  if (value.panel !== undefined && value.panel !== "hotkey" && value.panel !== "screenshot") {
    issues.add("panel", `expected "hotkey" or "screenshot", got ${JSON.stringify(value.panel) ?? describeType(value.panel)}`);
  }
  if (value.params !== undefined && expectObject(value.params, "params", issues)) {
    for (const [name, spec] of Object.entries(value.params)) {
      if (!NAME_PATTERN.test(name)) issues.add(join("params", name), "parameter names start with a letter and contain letters, digits, \"_\" or \"-\"");
      checkParamSpec(spec, join("params", name), issues);
    }
  }
  checkStepList(value.steps, "steps", "main", issues);
  if (expectObject(value.view, "view", issues)) {
    checkKeys(value.view, "view", ["use", "with"], issues);
    checkBlockRef(value.view.use, "view.use", issues);
    if (value.view.with !== undefined) checkWith(value.view.with, "view.with", "view", issues);
  }
  if (value.on !== undefined && expectObject(value.on, "on", issues)) {
    for (const [event, steps] of Object.entries(value.on)) {
      if (!NAME_PATTERN.test(event)) issues.add(join("on", event), "event names start with a letter and contain letters, digits, \"_\" or \"-\"");
      checkStepList(steps, join("on", event), "handler", issues);
    }
  }
  if (value.actions !== undefined) checkActions(value.actions, "actions", issues);
  if (value.followUp !== undefined) checkFollowUp(value.followUp, value.steps, issues);
  if (issues.list.length > 0) fail(source, issues);
  return value as unknown as ToolManifest;
}
