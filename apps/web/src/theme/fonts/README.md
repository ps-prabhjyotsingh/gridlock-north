# Fonts

`fredoka-latin-600.woff2` is Fredoka (© 2016 The Fredoka Project Authors, SIL Open Font License 1.1, see `OFL.txt`), cut down for this game: one weight (600, named "Fredoka SemiBold" in the file), the Latin characters the interface uses, kerning kept. 15.6 KB. The copyright and licence stay in the font's own name table.

## Two departures from the design handoff

The handoff (`docs/design/handoff/01-tokens.md`) asks for a variable font, weights 400 to 600, in at most 24 KB, with a subset that includes ★ ▲ ▼ and arrows.

- **One weight.** The handoff's recipe comes out at 28 KB (23.6 KB without kerning), over its own limit. The design sets Fredoka at 600 everywhere, so this file ships that weight alone.
- **No symbols.** Fredoka has no glyphs for ★ ▲ ▼ ← → ↰ ⇇ ◔ ❚ ↶ ⋯: they are missing from the full font in Google Fonts, so no subset can include them. The interface draws them with the system font or as icons. The `unicode-range` in `styles.css` lists exactly what this file holds, so the browser never fetches it for anything else.

## Rebuilding it

With [fonttools](https://github.com/fonttools/fonttools) and `brotli` installed, from the variable font in Google Fonts (`ofl/fredoka/Fredoka[wdth,wght].ttf`):

```sh
fonttools varLib.instancer 'Fredoka[wdth,wght].ttf' wdth=100 wght=600 --update-name-table -o Fredoka-600.ttf
pyftsubset Fredoka-600.ttf \
  --unicodes='U+0020-007E,U+00A0-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2013-2014,U+2018-201D,U+2022,U+2026,U+2039-203A,U+20AC,U+2122,U+2212' \
  --layout-features='kern,liga' --no-hinting \
  --name-IDs='0,1,2,3,4,6,13,14,16,17' --name-languages='0x409' \
  --flavor=woff2 --output-file=fredoka-latin-600.woff2
```

The fallback face ("Fredoka Fallback", Arial resized to Fredoka's metrics) is generated into `../design-tokens.css` from the handoff's `typography.fredoka.fallbackMetrics`.
