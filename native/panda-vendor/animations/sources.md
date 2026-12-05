# Animation sources

This directory contains six local animation snapshots. Every JSON is copied byte
for byte from its source; application code changes only playback speed and display
size. The paired Chinese words are separate UI text.

## Google Animated Noto Emoji

The five Noto animations are by Google and use **Creative Commons Attribution 4.0
International (CC BY 4.0)**. This applies to the animation artwork, independently
of any Lottie player or static emoji font license.

- Official collection and explicit animation license statement:
  <https://googlefonts.github.io/noto-emoji-files/?view=docs>
- License: <https://creativecommons.org/licenses/by/4.0/>
- Unmodified complete legal text: `CC-BY-4.0.txt`, retrieved from
  <https://creativecommons.org/licenses/by/4.0/legalcode.txt>.
- Attribution is retained in `NOTICE.txt`; redistribution must retain appropriate
  credit, the source and license links, and indicate changes if artwork is modified.

| Local file      | Official source                                                    | Original bytes | SHA-256                                                            |
| --------------- | ------------------------------------------------------------------ | -------------: | ------------------------------------------------------------------ |
| `rocket.json`   | <https://fonts.gstatic.com/s/e/notoemoji/latest/1f680/lottie.json> |         81,575 | `2b6daf24cee4de340073838a7d97d07c097f2d3919b676d0e4e5fed8a2f23453` |
| `coffee.json`   | <https://fonts.gstatic.com/s/e/notoemoji/latest/2615/lottie.json>  |         36,778 | `9514ec6c99f204705f85e0dfe709ee179c1334464d4a262fb58a03f2a0015781` |
| `seedling.json` | <https://fonts.gstatic.com/s/e/notoemoji/latest/1f331/lottie.json> |         53,145 | `7d5c259025d4e80f24ac8f529b6107f02e2faa6da578729c721b9e73c7f456ce` |
| `planet.json`   | <https://fonts.gstatic.com/s/e/notoemoji/latest/1fa90/lottie.json> |         48,934 | `cdfe772cf54d9012d294151f977e8b3bd0f06911eb79327b69c4dacbb36d44d8` |
| `books.json`    | <https://fonts.gstatic.com/s/e/notoemoji/latest/1f4da/lottie.json> |        127,896 | `56a1307cebcdaf2635d8422af4df5cdf0b144aaeacea61d1c7f08f512350e35a` |

These files were downloaded from Google's public CDN and verified as JSON on
2026-11-13 (Asia/Shanghai). The source URLs contain `latest` and may change later;
the local byte lengths and SHA-256 digests pin the actual bundled snapshots.
No upstream Git commit or immutable CDN version has been verified, so none is
claimed. The former public `googlefonts/noto-emoji-animation` GitHub repository
returned 404 when checked; the official collection page remains the licensing
source.

All five are 1024×1024, 60 fps, pure vector Lottie animations without external
images, fonts, audio or expressions. Their native `rest` markers are used for a
static frame when reduced motion is requested: rocket 39, coffee 0, seedling 243,
planet 0, books 70. Display playback speeds are configured separately in
`animation-catalog.ts` and do not alter these files.

## Existing NewTab motorcycle

`motorbike.json` is retained from
`apps/web/src/features/widgets/demos/assets/motorbike.json`, originally
`NewTab/src/asset/motorbike.json`. It is 305,784 bytes with SHA-256
`0cbcf5452fa434d64dd69edd8b268bcf509a406986938d018f58bd8e64f3ebd6`.

The NewTab repository carries the MIT License, Copyright (c) 2022
wisdompandamaster; its original license is retained at the repository root and
copied unchanged to `LICENSE-MIT.txt` for deployments of this directory. The
bundled animation does not identify its original animation creator, and this
provenance record does not invent one or relicense it as a Google asset.

The 800×800, 60 fps file includes three embedded PNG images and two nested
compositions; it requires no external resource. Its static presentation frame 30
is selected by NewTab, not an upstream `rest` marker.

## Integrity

`sources.json` records the machine-readable file lengths, SHA-256 hashes, original
sources and license references. The animation catalog tests verify these hashes,
frame bounds, the absence of external assets/fonts/expressions/effects, and selection
without consecutive repeats. Third-party JSON and the complete license text must
not be reformatted if their recorded hashes are to remain valid.
