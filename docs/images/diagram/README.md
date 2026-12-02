# The README diagram

`make-diagram.mjs` draws the diagram in the README and the repository's social preview. It writes three files into `docs/images/`:

- `how-it-works-light.svg` and `how-it-works-dark.svg`: the diagram, 1600×800. GitHub picks one by the reader's theme.
- `social-preview.png`: the 1280×640 card for Settings → General → Social preview on GitHub.

Every string is converted to outlines from the Inter fonts, so the SVGs contain no text and look the same everywhere.

## Rebuild

This folder is a small package of its own, separate from the npm workspaces. The fonts are not in the repository; take them from the [Inter 4.1 release](https://github.com/rsms/inter/releases/tag/v4.1) (SIL Open Font License):

```sh
cd docs/images/diagram
curl -LO https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip
unzip -j Inter-4.1.zip -d fonts \
  extras/ttf/Inter-Regular.ttf extras/ttf/Inter-Medium.ttf \
  extras/ttf/Inter-SemiBold.ttf extras/ttf/Inter-Bold.ttf \
  extras/ttf/InterDisplay-Bold.ttf
rm Inter-4.1.zip
npm install
npm run build
```

With these fonts, an unchanged script reproduces the committed files exactly.

## Where things are

In `make-diagram.mjs`:

- Colors and glass for each theme: `THEMES.light` and `THEMES.dark`.
- The four stages, their captions and glyphs: `buildHowItWorksSVG()`, `drawInputGlyph()`, `drawAIGlyph()`, `drawResultGlyph()`, `drawFollowUpGlyph()`.
- The tool cards: the `tools` array in `buildHowItWorksSVG()`, `drawFolderIcon()`, `drawFolderGlyph()`, `drawPlusFolderIcon()`.
- The social preview: `buildSocialPreviewSVG()`.
