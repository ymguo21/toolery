"""The print: all text and icons of the console, seen straight from above, on a transparent sheet."""
from pathlib import Path

import resvg_py

from design import BRAND, GROUPS, H, KEYS, SCREEN, SCREENS, STAGES, THEMES, TOOLS, W

FONTS = Path(__file__).resolve().parent / "fonts"
PIXELS = 6 * W
# The camera looks down at an angle, which flattens the letters. They are printed this much taller.
TALL = 1.09

# Line icons in a 64 x 64 box around (0, 0).
ICONS = {
    "input": '<path d="M-30 -16V-22a8 8 0 0 1 8 -8h6M16 -30h6a8 8 0 0 1 8 8v6M30 16v6a8 8 0 0 1 -8 8h-6M-16 30h-6a8 8 0 0 1 -8 -8v-6"/><path d="M-14 -10H14M-14 1H14M-14 12H3"/>',
    "ai": '<rect x="-21" y="-21" width="42" height="42" rx="8"/><rect x="-9" y="-9" width="18" height="18" rx="3"/><path d="M-11 -21v-10M0 -21v-10M11 -21v-10M-11 21v10M0 21v10M11 21v10M-21 -11h-10M-21 0h-10M-21 11h-10M21 -11h10M21 0h10M21 11h10"/>',
    "result": '<rect x="-36" y="-29" width="72" height="58" rx="9"/><path d="M-36 -12H36M-22 2H22M-22 14H8"/>',
    "follow-up": '<rect x="-42" y="-20" width="84" height="40" rx="9"/><path d="M-27 -7l7 7l-7 7M-7 0H20"/>',
    "translate": '<path d="M-20 -24h40a8 8 0 0 1 8 8v26a8 8 0 0 1 -8 8h-22l-11 10v-10h-7a8 8 0 0 1 -8 -8v-26a8 8 0 0 1 8 -8z"/><path d="M-9 9L0 -14L9 9M-6 2H6"/>',
    "grammar": '<path d="M6 -19H27M6 -5H27M-27 9H27M-27 23H12"/><path d="M-27 -12l7 8l14 -17"/>',
    "explain": '<path d="M-8 12c0 -8 -10 -11 -10 -23a18 18 0 0 1 36 0c0 12 -10 15 -10 23z"/><path d="M-7 21H7M-4 29H4"/>',
    "table": '<rect x="-28" y="-22" width="56" height="44" rx="7"/><path d="M-28 -8H28M-28 7H28M-9 -22V22M10 -22V22"/>',
    "add": '<path d="M0 -19V19M-19 0H19"/>',
}


def rasterize(svg, width):
    """An SVG as PNG bytes, `width` pixels wide, with the fonts of fonts/ only."""
    return bytes(resvg_py.svg_to_bytes(svg_string=svg, width=width, font_dirs=[str(FONTS)], skip_system_fonts=True))


def icon(name, x, y, color, width):
    k = 37 / 64
    return f'<g transform="translate({x:.2f} {y:.2f}) scale({k:.4f} {k * TALL:.4f})" {stroke(color, width)}>{ICONS[name]}</g>'


def text(words, x, y, size, color, weight, family="Inter", anchor="middle", spacing=0, opacity=1):
    # Stretched around the middle of the small letters, so that lines keep their distance.
    return (f'<text transform="translate(0 {(y - size * 0.3) * (1 - TALL):.3f}) scale(1 {TALL})" x="{x:.2f}" y="{y:.2f}" font-family="{family}" font-size="{size}" '
            f'font-weight="{weight}" fill="{color}" fill-opacity="{opacity}" text-anchor="{anchor}" letter-spacing="{spacing}">{words}</text>')


def stroke(color, width, opacity=1):
    return f'fill="none" stroke="{color}" stroke-opacity="{opacity}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"'


def pipeline(colors):
    """On the screen: the stages, the arrows between them and the way back from the last to the one before."""
    items = []
    columns = [SCREEN["x"] + SCREEN["w"] * (i + 0.5) / len(STAGES) for i in range(len(STAGES))]
    y = SCREEN["y"] + 40
    for x, (name, title, caption) in zip(columns, STAGES):
        items.append(icon(name, x, y, colors["icon"], 3.5))
        items.append(text(title, x, y + 47, 20.5, colors["title"], 600, "Inter Display", spacing=0.1))
        items.append(text(caption, x, y + 69, 14.5, colors["caption"], 400))
    for a, b in zip(columns, columns[1:]):
        tip = b - 58
        items.append(f'<path d="M{a + 58:.1f} {y}H{tip:.1f}M{tip - 6.2:.1f} {y - 5}L{tip:.1f} {y}L{tip - 6.2:.1f} {y + 5}" {stroke(colors["arrow"], 1.7)}/>')
    to, start = columns[-2:]
    top, bottom, r = y + 82, y + 106, 11
    items.append(f'<path d="M{start:.1f} {top}V{bottom - r}a{r} {r} 0 0 1 {-r} {r}H{to + r:.1f}a{r} {r} 0 0 1 {-r} {-r}V{top}'
                 f'M{to - 5.2:.1f} {top + 6.4}L{to:.1f} {top}L{to + 5.2:.1f} {top + 6.4}" {stroke(colors["loop"], 2.1)}/>')
    return items


def body_print(color):
    """On the body: the name above the screen and the lines above the keys."""
    name, rest = BRAND
    x = SCREEN["x"] + 4
    items = [text(f'{name} <tspan font-weight="500" fill-opacity="0.7">{rest}</tspan>', x, 43.5, 18.5, color, 600, "Inter Display", "start", 0.1, 0.92)]
    y = KEYS[0]["y"] - 19
    for word, width, first, last in GROUPS:
        x, end = KEYS[first]["x"] + 4, KEYS[last]["x"] + KEYS[last]["w"] - 4
        items.append(text(word, x, y, 14.6, color, 500, anchor="start", spacing=0.1, opacity=0.9))
        items.append(f'<path d="M{x + width + 10:.1f} {y - 4.8}H{end:.1f}v5" {stroke(color, 1.1, 0.5)}/>')
    return items


def key_print(color):
    items = []
    for key, (name, lines) in zip(KEYS, TOOLS):
        x, y = key["x"] + key["w"] / 2, key["y"] + key["h"] / 2
        ink = "#ffffff" if key is KEYS[-1] else color
        if name:
            items.append(icon(name, x, y - 19, ink, 3.6))
        else:
            # Leaning by 12 degrees; the shift by tan(12°) keeps it in the middle.
            items.append(f'<text x="{x:.2f}" y="{y - 11:.2f}" font-family="Inter" font-size="24" font-weight="500" fill="{ink}" text-anchor="middle" '
                         f'transform="translate({0.2126 * (y - 11):.2f} {(y - 18) * (1 - TALL):.3f}) scale(1 {TALL}) skewX(-12)">f(x)</text>')
        for i, line in enumerate(lines):
            items.append(text(line, x, y + (26 if len(lines) == 1 else 19 + 17 * i), 14.5, ink, 600))
    return items


def draw_print(theme, screen):
    """The print for a theme and a screen, as PNG bytes."""
    t = THEMES[theme]
    items = pipeline(SCREENS[screen]) + body_print(t["body_print"]) + key_print(t["key_print"])
    return rasterize(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">{"".join(items)}</svg>', PIXELS)
