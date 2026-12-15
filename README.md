# PhotoBomb3D

Kinematics-first origami UV synthesis and verified 3D fold-to-inflate simulator for converting any custom cube net, 6-face artwork, or 360° panorama into a print-ready **origami waterbomb (inflatable cube)** sheet (`s = L / 4`).

## Quick Start: Convert a 4×3 Cube Net to a Waterbomb JPEG (Python CLI)

Requires Python 3 with `numpy` and `pillow`:

```bash
python3 scripts/waterbomb_cli.py fixtures/inputs/dayton-dodge-cube.jpg \
  -o output/dayton-dodge-waterbomb.jpg \
  --resolution 2400 \
  --creases none \
  --bleed-mm 2.5 \
  --verify-net output/dayton-dodge-verify-6faces.png \
  --verify-3d output/dayton-dodge-verify-3d.png
```

CLI options:
- `--mode auto|4x3|3x4|equirectangular`
- `--resolution 2400` (square pixel resolution; e.g. `2400` = 300 DPI @ 8 in)
- `--creases none|ticks|subtle|full`
- `--blowhole bottom|top|front|back|left|right` (default `bottom`)
- `--bleed-mm 2.5` (seam and pocket edge bleed dilation width)
- `--verify-net <path>` & `--verify-3d <path>` (forward-folds the output JPEG back to `t = 5` and renders 6-face net + dual-view 3D cube preview)

## Web Application & Print Export

```bash
npm install
npm run dev        # Start local dev server
npm run build      # Typecheck + production bundle
npm run test       # Run Vitest math, reference PDF, calibration, and export tests
npm run test:e2e   # Run Playwright headless WebGL verification tests
```

## Architecture

- `src/origami/` — Exact `[0, 1]²` 116-triangle zero-stretch crease graph (`FOLD 1.1`), multi-stage forward kinematics (`t ∈ [0, 5]`), exterior visibility & back-side exposure audit, and analytical forward cube renderer.
- `src/baker/` — Forward-model-driven inverse UV baker with Catmull-Rom bicubic supersampling, Euclidean seam/pocket bleed dilation, Calibration Cube generator, and SSIM/orientation/edge-continuity metrics.
- `src/textures/` — 4×3 / 3×4 Cross UV Net extractor and 6-face affine crop/rotate/flip transforms.
- `src/export/` — Client-side US Letter / A4 PDF exporter (`pdf-lib`) with physical scale `s = L / 4`, crease guide taxonomy, optional margin folding instructions, and optional horizontally mirrored Page 2 Duplex Back-Side Fold Guide.
- `src/viewer/` — Interactive Three.js WebGL simulator with synchronized Side-by-Side Diff, Diff Heatmap, X-Ray / Exploded Layers inspector, and 2D Flat-Sheet UV inspector.
