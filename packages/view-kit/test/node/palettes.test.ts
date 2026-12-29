// The palettes in styles/tokens.css: the app's Zones.swift has the same
// colours, and text stays readable on every surface.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PALETTES, type Palette } from "@toolery/protocol";
import { describe, expect, it } from "vitest";

const packageDir = join(import.meta.dirname, "../..");
const css = readFileSync(join(packageDir, "styles/tokens.css"), "utf8");
const swift = readFileSync(join(packageDir, "../../apps/macos/Sources/AppContracts/Zones.swift"), "utf8");

/** Red, green and blue from 0 to 255, and alpha. */
type Color = [number, number, number, number];
type Theme = "light" | "dark";
const THEMES: Theme[] = ["light", "dark"];

/** The CSS token of each colour in Zones.swift. The other names there have no token of their own. */
const TOKENS = {
  frame: "frame",
  canvas: "canvas",
  well: "well",
  log: "log",
  line: "line",
  hairline: "hairline",
  text: "fg",
  secondaryText: "muted",
  faintText: "faint",
  hover: "hover",
  selected: "surface-strong",
  pressed: "control-pressed",
  field: "field-bg",
  fieldEdge: "border",
  accent: "accent",
  accentText: "accent-text",
  primaryButton: "primary",
  primaryButtonHover: "primary-hover",
  primaryButtonPressed: "primary-pressed",
  focusRing: "ring",
  green: "green",
  red: "red",
  amber: "amber",
  amberSoft: "amber-soft",
};

function parseColor(text: string): Color {
  const hex = /^#([0-9a-f]{6})$/.exec(text)?.[1];
  if (hex) return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4), 16), 1];
  const rgba = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(text);
  if (!rgba) throw new Error(`not a plain colour: ${text}`);
  return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
}

/** The tokens of one palette as written: its own block over the neutral one. */
function tokens(palette: Palette): Map<string, string> {
  const selectors = palette === "neutral" ? [":root {"] : [":root {", `:root[data-palette="${palette}"] {`];
  const start = css.indexOf("palette: neutral");
  const result = new Map<string, string>();
  for (const selector of selectors) {
    const from = css.indexOf(`\n${selector}\n`, start);
    if (from < 0) throw new Error(`no block ${selector}`);
    const block = css.slice(from, css.indexOf("\n}\n", from));
    for (const [, name, value] of block.matchAll(/--tb-([\w-]+):\s*([^;]+);/g)) result.set(name!, value!.replace(/\s+/g, " "));
  }
  return result;
}

/** A token's value, or undefined when it is mixed from another colour. */
function cssColor(palette: Palette, name: string, theme: Theme): Color | undefined {
  const value = tokens(palette).get(name);
  if (value === undefined) throw new Error(`no token ${name}`);
  if (value.includes("color-mix") || value.startsWith("var(")) return undefined;
  const pair = /^light-dark\((#\w+|rgba\([^)]*\)), (#\w+|rgba\([^)]*\))\)$/.exec(value);
  return parseColor(pair ? pair[theme === "light" ? 1 : 2]! : value);
}

function swiftColor(palette: Palette, name: string, theme: Theme): Color {
  const from = swift.indexOf(`static let ${palette} = Values(`);
  const pair = new RegExp(`\\b${name}: Pair\\(0x(\\w{6}), ([\\d.]+), 0x(\\w{6}), ([\\d.]+)\\)`).exec(swift.slice(from));
  if (from < 0 || !pair) throw new Error(`no ${palette} ${name} in Zones.swift`);
  const [hex, alpha] = theme === "light" ? [pair[1], pair[2]] : [pair[3], pair[4]];
  return [...(parseColor(`#${hex!.toLowerCase()}`).slice(0, 3) as [number, number, number]), Number(alpha)];
}

/** `color` as it looks on an opaque `ground`. */
const over = (color: Color, ground: Color): Color =>
  [0, 1, 2].map((i) => color[i]! * color[3] + ground[i]! * (1 - color[3])).concat(1) as Color;

function luminance(color: Color): number {
  const [r, g, b] = color.slice(0, 3).map((value) => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(color: Color, ground: Color): number {
  const [a, b] = [luminance(over(color, ground)), luminance(ground)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe("Increase Contrast", () => {
  it("strengthens the same colours by the same amount in tokens.css and in Zones.swift", () => {
    const block = css.slice(css.indexOf("@media (prefers-contrast: more)"));
    for (const name of ["line", "hairline", "secondaryText", "faintText", "fieldEdge"] as const) {
      const alpha = Number(new RegExp(`dynamic\\(\\\\.${name}, strong: ([\\d.]+)\\)`).exec(swift)?.[1]);
      const value = new RegExp(`--tb-${TOKENS[name]}: ([^;]+);`).exec(block)?.[1];
      expect(value, name).toBe(alpha === 1 ? "var(--tb-fg)" : `color-mix(in srgb, var(--tb-fg) ${Math.round(alpha * 100)}%, transparent)`);
    }
  });
});

describe.each([...PALETTES])("the %s palette", (palette) => {
  it.each(THEMES)("has the same colours in tokens.css and in Zones.swift (%s)", (theme) => {
    for (const [name, token] of Object.entries(TOKENS)) {
      const expected = cssColor(palette, token, theme);
      // The neutral palette mixes its tints from the system accent, in both places.
      if (expected === undefined) expect(palette, token).toBe("neutral");
      else expect(swiftColor(palette, name, theme), `${name}, --tb-${token}`).toEqual(expected);
    }
  });

  it.each(THEMES)("keeps the canvas the lightest zone (%s)", (theme) => {
    const canvas = luminance(cssColor(palette, "canvas", theme)!);
    for (const zone of ["frame", "well", "log"]) expect(luminance(cssColor(palette, zone, theme)!), zone).toBeLessThan(canvas);
  });

  it.each(THEMES)("keeps text readable on every zone (%s)", (theme) => {
    for (const zone of ["frame", "canvas", "well", "log"]) {
      const ground = cssColor(palette, zone, theme)!;
      expect(contrast(swiftColor(palette, "text", theme), ground), `text on ${zone}`).toBeGreaterThan(10);
      for (const name of ["secondaryText", "accentText", "green", "red", "amber"]) {
        expect(contrast(swiftColor(palette, name, theme), ground), `${name} on ${zone}`).toBeGreaterThanOrEqual(name === "secondaryText" ? 4.5 : 4);
      }
    }
  });
});
