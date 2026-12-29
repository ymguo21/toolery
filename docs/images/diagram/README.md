# The how-it-works picture

`make-diagram.py` draws the picture at the top of the README and the repository's social preview. It writes three files into `docs/images/`:

- `how-it-works-light.webp` and `how-it-works-dark.webp`: the console, 1676×900 on a transparent background, twice the width the README gives it. GitHub picks one by the reader's theme.
- `social-preview.png`: the 1280×640 card for Settings → General → Social preview on GitHub.

The console is a 3D scene, rendered by Blender. Its text and icons are a flat print, laid on the scene as a texture. The soft shadow, and the name and the line on the card, are added to the render afterwards.

## Draw them

You need [uv](https://docs.astral.sh/uv/). On the first run it downloads Python 3.13 and the packages named at the top of the script; Blender is one of them, a few hundred MB, so there is nothing else to install. On Linux without a desktop, Blender also needs some graphics libraries. On Debian or Ubuntu:

```sh
sudo apt install libgl1 libsm6 libxfixes3 libxi6 libxkbcommon0 libxrender1
```

The fonts are not in the repository; take them from the [Inter 4.1 release](https://github.com/rsms/inter/releases/tag/v4.1) (SIL Open Font License):

```sh
cd docs/images/diagram
curl -LO https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip
unzip -j Inter-4.1.zip -d fonts \
  extras/ttf/Inter-Regular.ttf extras/ttf/Inter-Medium.ttf extras/ttf/Inter-SemiBold.ttf \
  extras/ttf/InterDisplay-Medium.ttf extras/ttf/InterDisplay-SemiBold.ttf
rm Inter-4.1.zip
```

Then, in this folder:

```sh
uv run make-diagram.py                          # all three
uv run make-diagram.py light                    # only one: light, dark or social
uv run make-diagram.py social --screen light    # with the light screen instead of the dark one, or the other way round
uv run make-diagram.py dark --out /tmp/try      # into another folder
```

A picture takes two to three minutes on three threads of a 4-core machine without a graphics card, all three about seven. The script uses all processor threads but one (`--threads` changes that); put `nice` in front to keep working meanwhile.

On the Linux machine they were drawn on, an unchanged script reproduces the committed files exactly. Another machine may give slightly different pixels.

## Where to change things

Everything you are likely to change is in `design.py`:

- **Words:** `STAGES`, `TOOLS`, `GROUPS` (the lines above the keys), `BRAND`, and `CARD_TITLE` and `CARD_LINES` for the card. The number of keys follows `TOOLS`; the last one is blue. With more or fewer keys, `GROUPS` needs its key numbers changed too.
- **Colours and light:** `THEMES` for the console, `SCREENS` for its screen, `CARD` for the card's backdrop and text.
- **Camera:** `FIGURE_VIEW` and `CARD_VIEW`, with the size of the picture and `samples`, the render quality. Fewer samples and a smaller `scale` make quick trials.
- **Which screen a picture has:** `PICTURES`.

The rest:

- `labels.py`: the print, with the icons (`ICONS`) and where each text stands.
- `console.py`: the shapes, materials and lamps of the scene.
- `make-diagram.py`: the command, the shadow, the card's text and the files.

The alt texts in `README.md` and `README.zh-CN.md` say what the picture says. Change them together.
