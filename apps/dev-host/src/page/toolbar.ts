/**
 * The simulated native toolbar: drawn by the page outside the view's frame,
 * from the toolbar the view declared, the way the macOS app draws its native
 * one. A development tool; it only has to show the protocol working.
 */

import type { Json, ParamSpec, ViewToolbar } from "@toolery/protocol";
import { tr } from "./strings.ts";
import { ICON_GLYPHS, commandForKey, groupCommands, paramControls, shortcutText } from "./toolbar-model.ts";

export interface NativeToolbarInput {
  toolbar: ViewToolbar | null;
  /** The tool's declared parameters. */
  specs: { [name: string]: ParamSpec };
  /** Current parameter values of the run. */
  values: { [name: string]: Json };
  localize: (text: unknown) => string;
  onCommand(id: string): void;
  onParam(name: string, value: Json): void;
}

export const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/** Redraws the toolbar into `container`. */
export function renderNativeToolbar(container: HTMLElement, input: NativeToolbarInput): void {
  const { toolbar } = input;
  if (!toolbar) {
    container.replaceChildren(node("span", "hint", tr("toolbarNone")));
    return;
  }
  const children: HTMLElement[] = [];
  for (const group of groupCommands(toolbar.commands)) {
    const box = node("span", "tb-group");
    if (children.length > 0) children.push(node("span", "tb-separator"));
    if (group.name !== undefined) box.append(node("span", "tb-group-name", group.name));
    for (const command of group.commands) {
      const button = node("button", command.primary ? "tb-command primary" : "tb-command");
      button.type = "button";
      button.dataset.command = command.id;
      button.disabled = command.enabled === false;
      const glyph = command.icon ? ICON_GLYPHS[command.icon] : undefined;
      if (glyph) button.append(node("span", "tb-icon", glyph));
      button.append(node("span", "", command.label));
      if (command.shortcut) button.append(node("kbd", "", shortcutText(command.shortcut, IS_MAC)));
      button.title = [
        `id: ${command.id}`,
        `icon: ${command.icon ?? "—"}${command.icon && !glyph ? ` (${tr("toolbarUnknownIcon")})` : ""}`,
        `group: ${command.group ?? "—"}`,
        command.primary ? "primary" : "",
        command.enabled === false ? tr("toolbarDisabled") : "",
      ]
        .filter(Boolean)
        .join("\n");
      button.addEventListener("click", () => input.onCommand(command.id));
      box.append(button);
    }
    children.push(box);
  }
  const controls = paramControls(toolbar.params, input.specs, input.values, input.localize);
  if (controls.length > 0) {
    if (children.length > 0) children.push(node("span", "tb-separator"));
    const box = node("span", "tb-group tb-params");
    for (const control of controls) {
      const label = node("label", "tb-param");
      label.append(node("span", "", control.label));
      switch (control.kind) {
        case "select": {
          const select = node("select", "");
          for (const option of control.options) select.append(new Option(option.label, option.value, false, option.value === control.value));
          select.value = control.value;
          select.addEventListener("change", () => input.onParam(control.name, select.value));
          label.append(select);
          break;
        }
        case "toggle": {
          const box = node("input", "");
          box.type = "checkbox";
          box.checked = control.value;
          box.addEventListener("change", () => input.onParam(control.name, box.checked));
          label.prepend(box);
          break;
        }
        case "number": {
          const field = node("input", "");
          field.type = "number";
          field.value = String(control.value);
          if (control.min !== undefined) field.min = String(control.min);
          if (control.max !== undefined) field.max = String(control.max);
          field.addEventListener("change", () => {
            const value = Number(field.value);
            if (field.value !== "" && Number.isFinite(value)) input.onParam(control.name, value);
          });
          label.append(field);
          break;
        }
        case "text": {
          const field = node("input", "");
          field.value = control.value;
          field.addEventListener("change", () => input.onParam(control.name, field.value));
          label.append(field);
          break;
        }
      }
      box.append(label);
    }
    children.push(box);
  }
  if (children.length === 0) children.push(node("span", "hint", tr("toolbarEmpty")));
  container.replaceChildren(...children);
}

/**
 * Handles a key press inside the toolbar the way a native toolbar handles
 * shortcuts while focus is in the panel but not in the page. Returns the id
 * of the command to send, if the press is one of them.
 */
export function toolbarShortcut(toolbar: ViewToolbar | null, event: KeyboardEvent): string | undefined {
  if (!toolbar || event.isComposing) return undefined;
  // Typing in a parameter field is not a shortcut, unless a modifier is held.
  const target = event.target as HTMLElement | null;
  const typing = target !== null && (target.tagName === "INPUT" || target.tagName === "SELECT") && !event.metaKey && !event.ctrlKey;
  if (typing) return undefined;
  return commandForKey(toolbar.commands, event, IS_MAC)?.id;
}
