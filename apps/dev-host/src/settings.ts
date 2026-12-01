/**
 * Settings of the development host, kept in `<data>/settings.json`.
 * The file never holds credentials; see credentials.ts.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { TooleryError, type AiConfig, type HostSettings, type ProviderConfig } from "@toolery/protocol";

/** HostSettings plus the switches that only exist in the development host. */
export interface DevSettings extends HostSettings {
  /** Use the scripted AI even when credentials are configured. */
  fakeAi: boolean;
  /**
   * Simulate a host with a native toolbar: panel channels report
   * `nativeToolbar: true` and the page draws the view's commands and
   * parameter controls outside the view's frame.
   */
  nativeToolbar: boolean;
}

export function defaultSettings(): DevSettings {
  return {
    ai: { providers: [] },
    languages: { primary: "zh-Hans", secondary: "en" },
    locale: "zh-Hans",
    theme: "light",
    toolParams: {},
    toolProviders: {},
    fakeAi: false,
    nativeToolbar: false,
  };
}

const KINDS = ["openai-compatible", "anthropic", "gemini"];

function isObject(value: unknown): value is { [key: string]: unknown } {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkProvider(value: unknown, path: string, problems: string[]): ProviderConfig | null {
  if (!isObject(value)) {
    problems.push(`${path} must be an object`);
    return null;
  }
  const { id, name, kind, baseUrl, model, headers } = value;
  if (typeof id !== "string" || !/^[A-Za-z0-9._-]+$/.test(id)) problems.push(`${path}.id must be letters, digits, ".", "_" or "-"`);
  if (name !== undefined && typeof name !== "string") problems.push(`${path}.name must be a string`);
  if (typeof kind !== "string" || !KINDS.includes(kind)) problems.push(`${path}.kind must be one of ${KINDS.join(", ")}`);
  if (typeof baseUrl !== "string" || baseUrl.trim() === "") problems.push(`${path}.baseUrl must be a non-empty string`);
  if (typeof model !== "string" || model.trim() === "") problems.push(`${path}.model must be a model name`);
  for (const key of ["temperature", "maxTokens"]) {
    if (value[key] !== undefined && typeof value[key] !== "number") problems.push(`${path}.${key} must be a number`);
  }
  if (headers !== undefined && (!isObject(headers) || Object.values(headers).some((h) => typeof h !== "string"))) {
    problems.push(`${path}.headers must map names to strings`);
  }
  if (isObject(headers)) {
    for (const name of Object.keys(headers)) {
      if (/^(authorization|x-api-key|x-goog-api-key|proxy-authorization|cookie)$/i.test(name)) {
        problems.push(`${path}.headers.${name}: credentials do not belong in settings; store them as a credential`);
      }
    }
  }
  return value as unknown as ProviderConfig;
}

/**
 * Checks a complete settings object. Returns the problems, empty when valid.
 * Unknown top-level keys are problems too, so typos do not go unnoticed.
 */
export function settingsProblems(value: unknown): string[] {
  const problems: string[] = [];
  if (!isObject(value)) return ["settings must be a JSON object"];
  const known = ["ai", "languages", "locale", "theme", "toolParams", "toolProviders", "fakeAi", "nativeToolbar"];
  for (const key of Object.keys(value)) if (!known.includes(key)) problems.push(`unknown setting "${key}"`);
  const ai = value.ai;
  if (!isObject(ai)) problems.push("ai must be an object");
  else {
    for (const key of Object.keys(ai)) if (key !== "providers") problems.push(`unknown setting "ai.${key}"`);
    if (!Array.isArray(ai.providers)) problems.push("ai.providers must be an array");
    else {
      const ids = new Set<string>();
      ai.providers.forEach((p, i) => {
        const provider = checkProvider(p, `ai.providers[${i}]`, problems);
        if (provider && typeof provider.id === "string") {
          if (ids.has(provider.id)) problems.push(`ai.providers[${i}].id "${provider.id}" is used twice`);
          ids.add(provider.id);
        }
      });
    }
  }
  const languages = value.languages;
  if (!isObject(languages) || typeof languages.primary !== "string" || typeof languages.secondary !== "string") {
    problems.push("languages must be { primary, secondary } with BCP 47 tags");
  }
  if (typeof value.locale !== "string" || value.locale === "") problems.push("locale must be a BCP 47 tag");
  if (value.theme !== "light" && value.theme !== "dark") problems.push('theme must be "light" or "dark"');
  if (!isObject(value.toolParams) || Object.values(value.toolParams).some((v) => !isObject(v))) {
    problems.push("toolParams must map tool ids to objects");
  }
  if (!isObject(value.toolProviders) || Object.values(value.toolProviders).some((v) => typeof v !== "string")) {
    problems.push("toolProviders must map tool ids to provider ids");
  }
  if (typeof value.fakeAi !== "boolean") problems.push("fakeAi must be true or false");
  if (typeof value.nativeToolbar !== "boolean") problems.push("nativeToolbar must be true or false");
  return problems;
}

export class SettingsStore {
  private current: DevSettings = defaultSettings();
  private readonly listeners = new Set<(settings: DevSettings) => void>();

  constructor(
    private readonly path: string,
    private readonly onProblem: (message: string) => void = () => {},
  ) {
    this.reload();
  }

  /** Re-reads the file; an invalid file is reported and replaced by defaults in memory (the file is left alone). */
  reload(): void {
    if (!existsSync(this.path)) {
      this.current = defaultSettings();
      return;
    }
    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8")) as unknown;
      const merged = { ...defaultSettings(), ...(isObject(parsed) ? parsed : {}) };
      const problems = settingsProblems(merged);
      if (problems.length > 0) throw new Error(problems.join("; "));
      this.current = merged as DevSettings;
    } catch (error) {
      this.onProblem(`settings.json is invalid, using defaults: ${error instanceof Error ? error.message : String(error)}`);
      this.current = defaultSettings();
    }
  }

  get(): DevSettings {
    return structuredClone(this.current);
  }

  /** The part the core sees. */
  host(): HostSettings {
    const { fakeAi: _fakeAi, nativeToolbar: _nativeToolbar, ...host } = this.get();
    return host;
  }

  ai(): AiConfig {
    return structuredClone(this.current.ai);
  }

  /**
   * Replaces the top-level keys given in `change`, validates the result and
   * saves it. Throws TooleryError "bad_request" listing every problem.
   */
  update(change: { [key: string]: unknown }): DevSettings {
    if (!isObject(change)) throw new TooleryError({ code: "bad_request", message: "settings must be a JSON object" });
    const next = { ...this.current, ...change };
    const problems = settingsProblems(next);
    if (problems.length > 0) {
      throw new TooleryError({ code: "bad_request", message: `Invalid settings: ${problems.join("; ")}`, detail: { problems } });
    }
    this.current = structuredClone(next) as DevSettings;
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, `${JSON.stringify(this.current, null, 2)}\n`);
    for (const listener of [...this.listeners]) listener(this.get());
    return this.get();
  }

  onChange(listener: (settings: DevSettings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
