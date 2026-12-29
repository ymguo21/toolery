# /// script
# requires-python = "==3.13.*"
# dependencies = ["bpy==5.3.1", "numpy==2.6.0", "pillow==13.0.0", "resvg-py==0.6.0"]
# ///
"""Draws the README's how-it-works picture, light and dark, and the repository's social preview.

    uv run make-diagram.py                        all three, into docs/images
    uv run make-diagram.py social --screen light  one of them, here with the light screen

README.md in this folder says what it needs. design.py has the words, colours and camera.
"""
import argparse
import os
import tempfile
import time
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image

import console
from design import CARD, CARD_LINES, CARD_TITLE, PICTURES, SCREENS, THEMES
from labels import FONTS, draw_print, rasterize


def rgb(color):
    return tuple(int(color[i:i + 2], 16) for i in (1, 3, 5))


def smooth(v):
    v = np.clip(v, 0, 1)
    return v * v * (3 - 2 * v)


def shadow_layer(shadow, size, color, floor, power, strength, fade=1.0):
    """The rendered shadow, softened, in one colour. What is fainter than `floor` goes."""
    a = np.asarray(shadow.resize(size, Image.BICUBIC).getchannel("A"), dtype=np.float32) / 255
    a = np.clip(np.clip((a - floor) / (1 - floor), 0, 1) ** power * strength, 0, 1) * fade
    layer = Image.new("RGBA", size, color)
    layer.putalpha(Image.fromarray((a * 255).round().astype("uint8")))
    return layer


def finish_figure(picture, shadow, view, theme):
    """The console with its shadow on a transparent background, for the README."""
    w, h = picture.size
    y, x = np.mgrid[0:h, 0:w] / view["scale"]
    right, bottom = w / view["scale"] - x, h / view["scale"] - y
    # The shadow ends before the picture does.
    fade = smooth(x / 30) * smooth(right / 30) * smooth(y / 14) * smooth(bottom / 46)
    t = THEMES[theme]
    result = shadow_layer(shadow, picture.size, t["shadow"], 0.05, 1.25, t["shadow_strength"], fade)
    result.alpha_composite(picture)
    return result


def finish_card(picture, shadow, view):
    """The console on a backdrop, with the name and the line beside it."""
    w, h = picture.size
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    # Brightest at the lower left, behind the name, and darker towards the far corners. The noise prevents bands.
    t = smooth(np.hypot((x / w - 0.30) / 0.95, (y / h - 0.95) / 1.05))
    noise = np.random.default_rng(1).uniform(-0.5, 0.5, (h, w, 1))
    backdrop = np.stack([a + (b - a) * t for a, b in zip(rgb(CARD["near"]), rgb(CARD["far"]))], -1) + noise
    result = Image.fromarray(np.clip(backdrop.round(), 0, 255).astype("uint8")).convert("RGBA")
    result.alpha_composite(shadow_layer(shadow, picture.size, CARD["shadow"], 0.04, 1.2, CARD["shadow_strength"]))
    result.alpha_composite(picture)
    lines = "".join(f'<text x="74" y="{537 + 48 * i}">{line}</text>' for i, line in enumerate(CARD_LINES))
    width, height = view["frame"]
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}">
<text x="69" y="474" font-family="Inter Display" font-weight="600" font-size="100" letter-spacing="-2.2" fill="{CARD["title"]}">{CARD_TITLE}</text>
<g font-family="Inter" font-size="36" letter-spacing="-0.45" fill="{CARD["lines"]}">{lines}</g></svg>'''
    result.alpha_composite(Image.open(BytesIO(rasterize(svg, w))).convert("RGBA"))
    return result.convert("RGB").resize(view["frame"], Image.LANCZOS)


def draw(name, screen, folder, threads):
    picture = PICTURES[name]
    theme, view, out = picture["theme"], picture["view"], folder / picture["file"]
    screen = screen or picture["screen"]
    start = time.time()
    with tempfile.TemporaryDirectory() as work:
        sheet, object_file, shadow_file = (Path(work) / f for f in ("print.png", "console.png", "shadow.png"))
        sheet.write_bytes(draw_print(theme, screen))
        console.render(theme, screen, view, sheet, object_file, shadow_file, threads)
        rendered, shadow = Image.open(object_file).convert("RGBA"), Image.open(shadow_file).convert("RGBA")
    if name == "social":
        finish_card(rendered, shadow, view).save(out, optimize=True)
    else:
        finish_figure(rendered, shadow, view, theme).save(out, quality=90, alpha_quality=100, method=6)
    print(f"{out}: {screen} screen, {out.stat().st_size // 1024} KB, {time.time() - start:.0f} s")


def main():
    parser = argparse.ArgumentParser(description="Draws the README's how-it-works picture and the social preview.")
    parser.add_argument("pictures", nargs="*", metavar="picture", help=f"{', '.join(PICTURES)} (default: all)")
    parser.add_argument("--screen", choices=SCREENS, help="the console's screen, instead of the one design.py gives each picture")
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parent.parent, help="folder to write to (default: docs/images)")
    parser.add_argument("--threads", type=int, default=max(1, (os.cpu_count() or 2) - 1), help="processor threads (default: all but one)")
    args = parser.parse_args()
    unknown = [p for p in args.pictures if p not in PICTURES]
    if unknown:
        parser.error(f"no picture named {', '.join(unknown)}; there are {', '.join(PICTURES)}")
    if not any(FONTS.glob("*.ttf")):
        parser.error(f"no fonts in {FONTS}; README.md says how to get them")
    args.out.mkdir(parents=True, exist_ok=True)
    for name in args.pictures or PICTURES:
        draw(name, args.screen, args.out, args.threads)


if __name__ == "__main__":
    main()
