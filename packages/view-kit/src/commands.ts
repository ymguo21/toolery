/**
 * One command list per view, for both kinds of host.
 *
 * A view describes its commands once (a function from the snapshot to a
 * list). The command bar then:
 *   - declares them to the host with `setCommands` (the host may draw them natively);
 *   - runs a command when the host says the user invoked it (`onCommand`);
 *   - handles the declared shortcuts while the page has keyboard focus;
 *   - draws a default toolbar in the page when the host has no native toolbar
 *     (`snapshot.nativeToolbar` false or absent), including controls for the
 *     tool parameters the view names, and draws nothing when it has one.
 *
 * Disabled commands never run, whether from the host, a shortcut or a click.
 */

import type { CommandShortcut, ParamSpec, TooleryView, ViewCommand, ViewSnapshot } from "@toolery/protocol";
import { COPIED_FEEDBACK_MS } from "./constants.ts";
import { localize, t } from "./i18n.ts";

/** A command as a view declares it: the protocol fields plus what the page needs. */
export interface CommandSpec extends ViewCommand {
  /** Carries the command out. Never called while `enabled` is false. */
  run(): void;
  /**
   * More shortcuts the page handles itself (e.g. J as well as ↓). They are not
   * declared to the host and not shown; only `shortcut` is.
   */
  aliases?: CommandShortcut[];
  /**
   * False when the page already shows a control for this command in its
   * content (e.g. a retry button in the error panel), so the default toolbar
   * leaves it out. It is still declared to the host. Default true.
   */
  inPageToolbar?: boolean;
}

export interface CommandBarOptions {
  /** Where the default toolbar goes. It is emptied and hidden while the host draws a native toolbar. */
  container: HTMLElement;
  /** The view's commands for a snapshot, in display order. Called on every `refresh`. */
  commands: (snapshot: ViewSnapshot) => CommandSpec[];
  /** Names of tool parameters to offer as toolbar controls. Names the tool does not declare are dropped. */
  params?: (snapshot: ViewSnapshot) => string[];
  /** Label of an enum option that has none in the manifest; default: the value itself. */
  optionLabel?: (param: string, value: string, locale: string) => string | null;
  /** Where shortcuts are listened for. Default: `document`. */
  keyTarget?: Document | HTMLElement;
  /** Treat Command as the shortcut modifier (and show ⌘ symbols). Default: guessed from the platform. */
  mac?: boolean;
}

export interface CommandBar {
  /**
   * Rebuilds the command list from the latest snapshot, declares it (only
   * sent when it changed) and redraws the default toolbar. Call it after
   * every render and whenever local state that a command depends on changes.
   */
  refresh(): void;
  /**
   * Shows `label` in place of the command's label for `ms` milliseconds, in
   * the default toolbar and through the host's toolbar (the command is
   * re-declared with the new label, then with the old one). Used for "Copied".
   */
  flash(id: string, label: string, ms?: number): void;
  /** Runs the command `id` if it exists and is enabled. Returns whether it ran. */
  invoke(id: string): boolean;
  /** Removes listeners and timers and empties the container. */
  destroy(): void;
}

const PLATFORM = (globalThis as { navigator?: { platform?: string } }).navigator?.platform;
/** Whether the page runs on a Mac. Guessed from `navigator.platform`; assumes a Mac when it is unknown. */
export const IS_MAC = /Mac|iPhone|iPad/.test(PLATFORM ?? "Mac");

const KEY_SYMBOLS: { [key: string]: [mac: string, other: string] } = {
  Enter: ["↩", "Enter"],
  Escape: ["⎋", "Esc"],
  Backspace: ["⌫", "Backspace"],
  Delete: ["⌦", "Delete"],
  Tab: ["⇥", "Tab"],
  ArrowUp: ["↑", "↑"],
  ArrowDown: ["↓", "↓"],
  ArrowLeft: ["←", "←"],
  ArrowRight: ["→", "→"],
  " ": ["Space", "Space"],
};

/**
 * Human-readable shortcut: "⇧⌘C" on macOS (modifiers in the system's order
 * ⌥⇧⌘), "Ctrl+Shift+C" elsewhere. Letters are shown in upper case.
 */
export function formatShortcut(shortcut: CommandShortcut, mac: boolean = IS_MAC): string {
  const symbols = KEY_SYMBOLS[shortcut.key];
  const key = symbols ? symbols[mac ? 0 : 1] : shortcut.key.length === 1 ? shortcut.key.toUpperCase() : shortcut.key;
  if (mac) return `${shortcut.alt ? "⌥" : ""}${shortcut.shift ? "⇧" : ""}${shortcut.mod ? "⌘" : ""}${key}`;
  return [shortcut.mod ? "Ctrl" : "", shortcut.alt ? "Alt" : "", shortcut.shift ? "Shift" : "", key].filter(Boolean).join("+");
}

/** The `aria-keyshortcuts` form of a shortcut, e.g. "Meta+Shift+C". */
export function ariaShortcut(shortcut: CommandShortcut, mac: boolean = IS_MAC): string {
  const key = shortcut.key === " " ? "Space" : shortcut.key.length === 1 ? shortcut.key.toUpperCase() : shortcut.key;
  return [shortcut.mod ? (mac ? "Meta" : "Control") : "", shortcut.alt ? "Alt" : "", shortcut.shift ? "Shift" : "", key].filter(Boolean).join("+");
}

const isLetter = (key: string): boolean => key.length === 1 && key.toLowerCase() !== key.toUpperCase();

/**
 * Whether a key event matches a shortcut. Letters compare without regard to
 * case. `mod` is Command on macOS and Control elsewhere; a shortcut without
 * `mod` does not match while Command or Control is held, so ⌘A never
 * triggers "A". Shift must match for letters and named keys; for other
 * single characters ("?", ".") it is part of typing the character and is
 * ignored unless the shortcut sets `shift` explicitly. With `alt`, letters
 * also match by physical key, because Option changes the character on macOS.
 */
export function matchesShortcut(shortcut: CommandShortcut, event: KeyboardEvent, mac: boolean = IS_MAC): boolean {
  const modPressed = mac ? event.metaKey : event.ctrlKey;
  if (shortcut.mod) {
    if (!modPressed) return false;
  } else if (event.metaKey || event.ctrlKey) {
    return false;
  }
  if (Boolean(shortcut.alt) !== event.altKey) return false;
  const named = shortcut.key.length > 1;
  if ((named || isLetter(shortcut.key) || shortcut.shift !== undefined) && Boolean(shortcut.shift) !== event.shiftKey) return false;
  if (named) return event.key.toLowerCase() === shortcut.key.toLowerCase();
  if (event.key.toLowerCase() === shortcut.key.toLowerCase()) return true;
  return Boolean(shortcut.alt) && isLetter(shortcut.key) && event.code === `Key${shortcut.key.toUpperCase()}`;
}

/** Text fields, where typing must not trigger shortcuts that have no modifier. */
function isEditable(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.tagName !== "string") return false;
  if (element.isContentEditable) return true;
  const tag = element.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  const type = ((element as HTMLInputElement).type || "text").toLowerCase();
  return !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image"].includes(type);
}

/** Controls that Enter or Space activate natively. */
function isActivatable(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.tagName !== "string") return false;
  return ["BUTTON", "A", "SUMMARY", "INPUT"].includes(element.tagName);
}

/**
 * The standard editing shortcuts (⌘Z, ⇧⌘Z, ⌘X, ⌘C, ⌘V, ⌘A, with the same
 * meaning in every Mac app), which a text field keeps for itself.
 */
export function isEditingShortcut(shortcut: CommandShortcut): boolean {
  if (!shortcut.mod || shortcut.alt) return false;
  const key = shortcut.key.toLowerCase();
  if (key === "z") return true;
  return !shortcut.shift && (key === "x" || key === "c" || key === "v" || key === "a");
}

/** Whether the page has selected text (outside a text field) that ⌘C should copy. */
function hasTextSelection(target: EventTarget | null): boolean {
  const doc = (target as Node | null)?.ownerDocument ?? (target as Document | null);
  const selection = (doc && typeof (doc as Document).getSelection === "function" ? (doc as Document).getSelection() : null) ?? null;
  return selection !== null && !selection.isCollapsed && selection.toString() !== "";
}

/**
 * Whether a shortcut may fire for this event target: in a text field only
 * shortcuts with ⌘/Ctrl, and Escape, fire, and not the standard editing
 * ones; ⌘C leaves selected text to the system's copy; on a button, a link or
 * a summary a plain Enter or Space keeps its native meaning.
 */
function allowedFor(shortcut: CommandShortcut, target: EventTarget | null): boolean {
  if (isEditable(target)) return shortcut.mod ? !isEditingShortcut(shortcut) : shortcut.key === "Escape";
  if (shortcut.mod) {
    const copy = !shortcut.shift && !shortcut.alt && shortcut.key.toLowerCase() === "c";
    return !(copy && hasTextSelection(target));
  }
  if (isActivatable(target) && !shortcut.alt && (shortcut.key === "Enter" || shortcut.key === " ")) return false;
  return true;
}

/** The protocol part of a command spec, with the label override applied and defaults left out. */
function toViewCommand(spec: CommandSpec, label: string | undefined): ViewCommand {
  const command: ViewCommand = { id: spec.id, label: label ?? spec.label };
  if (spec.icon !== undefined) command.icon = spec.icon;
  if (spec.enabled === false) command.enabled = false;
  if (spec.primary) command.primary = true;
  if (spec.shortcut) {
    const shortcut: CommandShortcut = { key: spec.shortcut.key };
    if (spec.shortcut.mod) shortcut.mod = true;
    if (spec.shortcut.shift) shortcut.shift = true;
    if (spec.shortcut.alt) shortcut.alt = true;
    command.shortcut = shortcut;
  }
  if (spec.group !== undefined) command.group = spec.group;
  if (spec.toolbar === false) command.toolbar = false;
  return command;
}

/** Creates the command bar of a view. Call `refresh()` once the first snapshot has been rendered. */
export function createCommandBar(view: TooleryView, options: CommandBarOptions): CommandBar {
  const mac = options.mac ?? IS_MAC;
  const container = options.container;
  const keyTarget = options.keyTarget ?? (globalThis as { document?: Document }).document;
  container.classList.add("tb-commandbar");
  container.setAttribute("role", "toolbar");
  container.hidden = true;

  let specs = new Map<string, CommandSpec>();
  let ordered: CommandSpec[] = [];
  const overrides = new Map<string, { label: string; timer: ReturnType<typeof setTimeout> }>();
  let drawnKey: string | null = null;
  let destroyed = false;

  const run = (id: string): boolean => {
    const spec = specs.get(id);
    if (!spec || spec.enabled === false) return false;
    spec.run();
    return true;
  };

  const stopCommands = view.onCommand((id) => {
    run(id);
  });

  const onKey = (event: Event): void => {
    const e = event as KeyboardEvent;
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    for (const spec of ordered) {
      if (spec.enabled === false) continue;
      const shortcuts = spec.shortcut ? [spec.shortcut, ...(spec.aliases ?? [])] : (spec.aliases ?? []);
      for (const shortcut of shortcuts) {
        if (!matchesShortcut(shortcut, e, mac) || !allowedFor(shortcut, e.target)) continue;
        e.preventDefault();
        spec.run();
        return;
      }
    }
  };
  keyTarget?.addEventListener("keydown", onKey);

  // ── the default toolbar ──

  const doc = container.ownerDocument;

  const paramControl = (name: string, spec: ParamSpec, snapshot: ViewSnapshot): HTMLElement => {
    const locale = snapshot.locale;
    const label = localize(spec.label, locale) || name;
    const wrapper = doc.createElement("label");
    wrapper.className = `tb-param tb-param-${spec.type}`;
    const caption = doc.createElement("span");
    caption.className = "tb-param-label";
    caption.textContent = label;
    let control: HTMLSelectElement | HTMLInputElement;
    if (spec.type === "enum") {
      const select = doc.createElement("select");
      for (const option of spec.options) {
        const element = doc.createElement("option");
        element.value = option.value;
        element.textContent = localize(option.label, locale) || options.optionLabel?.(name, option.value, locale) || option.value;
        select.append(element);
      }
      select.addEventListener("change", () => view.rerun({ params: { [name]: select.value } }));
      control = select;
    } else if (spec.type === "boolean") {
      const input = doc.createElement("input");
      input.type = "checkbox";
      input.addEventListener("change", () => view.rerun({ params: { [name]: input.checked } }));
      control = input;
    } else if (spec.type === "number") {
      const input = doc.createElement("input");
      input.type = "number";
      input.step = "any";
      if (spec.min !== undefined) input.min = String(spec.min);
      if (spec.max !== undefined) input.max = String(spec.max);
      input.addEventListener("change", () => {
        let value = Number(input.value);
        const current = currentValue(name, spec, view.snapshot);
        if (input.value.trim() === "" || !Number.isFinite(value)) {
          input.value = String(current);
          return;
        }
        if (spec.min !== undefined) value = Math.max(spec.min, value);
        if (spec.max !== undefined) value = Math.min(spec.max, value);
        input.value = String(value);
        if (value !== current) view.rerun({ params: { [name]: value } });
      });
      control = input;
    } else {
      const input = doc.createElement("input");
      input.type = "text";
      input.spellcheck = false;
      input.addEventListener("change", () => {
        if (input.value !== currentValue(name, spec, view.snapshot)) view.rerun({ params: { [name]: input.value } });
      });
      control = input;
    }
    control.dataset.param = name;
    // Checkboxes read best with the caption after the box, the others with the caption first.
    if (spec.type === "boolean") wrapper.append(control, caption);
    else wrapper.append(caption, control);
    return wrapper;
  };

  const syncParamValues = (snapshot: ViewSnapshot, names: string[]): void => {
    for (const name of names) {
      const spec = snapshot.tool.params[name]!;
      const control = Array.from(container.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-param]")).find(
        (element) => element.dataset.param === name,
      );
      if (!control) continue;
      const value = currentValue(name, spec, snapshot);
      if (control instanceof HTMLInputElement && control.type === "checkbox") control.checked = value === true;
      else if (doc.activeElement !== control || control.tagName === "SELECT") control.value = String(value);
    }
  };

  const commandButton = (command: ViewCommand): HTMLButtonElement => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = command.primary ? "tb-cmd tb-primary" : "tb-cmd";
    button.dataset.command = command.id;
    if (command.icon) button.dataset.icon = command.icon;
    button.disabled = command.enabled === false;
    const label = doc.createElement("span");
    label.className = "tb-cmd-label";
    label.textContent = command.label;
    button.append(label);
    if (command.shortcut) {
      const hint = formatShortcut(command.shortcut, mac);
      const kbd = doc.createElement("kbd");
      kbd.className = "tb-cmd-key";
      kbd.textContent = hint;
      button.append(kbd);
      button.title = `${command.label} (${hint})`;
      button.setAttribute("aria-keyshortcuts", ariaShortcut(command.shortcut, mac));
    } else {
      button.title = command.label;
    }
    button.addEventListener("click", (event) => {
      event.preventDefault();
      run(command.id);
    });
    return button;
  };

  const draw = (snapshot: ViewSnapshot, declared: ViewCommand[], params: string[]): void => {
    if (snapshot.nativeToolbar) {
      if (drawnKey !== "native") {
        container.replaceChildren();
        container.hidden = true;
        drawnKey = "native";
      }
      return;
    }
    const visible = declared.filter((command) => command.toolbar !== false && specs.get(command.id)?.inPageToolbar !== false);
    const key = JSON.stringify([visible, params.map((name) => [name, snapshot.tool.params[name]]), snapshot.locale, mac]);
    if (key !== drawnKey) {
      const focused = doc.activeElement as HTMLElement | null;
      const focusKey = focused && container.contains(focused) ? (focused.dataset.command ?? focused.dataset.param ?? null) : null;
      const children: HTMLElement[] = [];
      if (params.length) {
        const group = doc.createElement("div");
        group.className = "tb-cmd-group tb-cmd-params";
        for (const name of params) group.append(paramControl(name, snapshot.tool.params[name]!, snapshot));
        children.push(group);
      }
      const groups = new Map<string, HTMLElement>();
      for (const command of visible) {
        const name = command.group ?? "";
        let group = groups.get(name);
        if (!group) {
          group = doc.createElement("div");
          group.className = "tb-cmd-group";
          if (name) group.dataset.group = name;
          groups.set(name, group);
          children.push(group);
        }
        group.append(commandButton(command));
      }
      container.replaceChildren(...children);
      container.setAttribute("aria-label", t(snapshot.locale, "toolbar"));
      container.hidden = children.length === 0;
      drawnKey = key;
      if (focusKey) {
        const again = Array.from(container.querySelectorAll<HTMLElement>("[data-command],[data-param]")).find(
          (element) => (element.dataset.command ?? element.dataset.param) === focusKey,
        );
        again?.focus();
      }
    }
    syncParamValues(snapshot, params);
  };

  const refresh = (): void => {
    if (destroyed) return;
    const snapshot = view.snapshot;
    if (!snapshot) return;
    const list = options.commands(snapshot);
    const next = new Map<string, CommandSpec>();
    for (const spec of list) if (!next.has(spec.id)) next.set(spec.id, spec);
    specs = next;
    ordered = [...next.values()];
    for (const id of [...overrides.keys()]) {
      if (!next.has(id)) {
        clearTimeout(overrides.get(id)!.timer);
        overrides.delete(id);
      }
    }
    const declared = ordered.map((spec) => toViewCommand(spec, overrides.get(spec.id)?.label));
    const declaredParams = [...new Set(options.params?.(snapshot) ?? [])].filter((name) =>
      Object.prototype.hasOwnProperty.call(snapshot.tool.params, name),
    );
    view.setCommands(declared, { params: declaredParams });
    draw(snapshot, declared, declaredParams);
  };

  return {
    refresh,
    flash(id, label, ms = COPIED_FEEDBACK_MS) {
      if (destroyed) return;
      const previous = overrides.get(id);
      if (previous) clearTimeout(previous.timer);
      const timer = setTimeout(() => {
        if (overrides.get(id)?.timer !== timer) return;
        overrides.delete(id);
        refresh();
      }, ms);
      overrides.set(id, { label, timer });
      refresh();
    },
    invoke: run,
    destroy() {
      destroyed = true;
      stopCommands();
      keyTarget?.removeEventListener("keydown", onKey);
      for (const entry of overrides.values()) clearTimeout(entry.timer);
      overrides.clear();
      container.replaceChildren();
      container.hidden = true;
    },
  };
}

/** The current value of a parameter: from the run's params, else the declared default. */
function currentValue(name: string, spec: ParamSpec, snapshot: ViewSnapshot | null): string | number | boolean {
  const value = snapshot?.state.params[name];
  if (spec.type === "boolean") return typeof value === "boolean" ? value : spec.default;
  if (spec.type === "number") return typeof value === "number" && Number.isFinite(value) ? value : spec.default;
  if (spec.type === "enum") return typeof value === "string" && spec.options.some((option) => option.value === value) ? value : spec.default;
  return typeof value === "string" ? value : spec.default;
}
