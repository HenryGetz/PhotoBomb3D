<div align="center">

<img src="public/photo-bomb-3d.svg" alt="PhotoBomb3D origami cube icon" width="88" height="88" />

# PhotoBomb3D

**Turn any photo into an origami waterbomb.**

[Live Demo](https://henrygetz.github.io/PhotoBomb3D/)

<img src="docs/demo.png" alt="PhotoBomb3D studio showing the Earth globe cube" width="880" />

</div>

PhotoBomb3D wraps a cube texture, Minecraft block, player head, or 360° planet map onto a traditional origami waterbomb crease pattern. Preview the fold in 3D, print one page, and fold it into a real cube.

## What you can make

- **Minecraft blocks & heads** — browse the block catalog or look up any Java username.
- **Your own artwork** — drop in a 4×3 cross net, six face images, or a 2:1 equirectangular panorama.
- **Pocket Planets** — Earth, Moon, Mars, and Jupiter, plus any custom 360° map.
- **Face Cubes** — try Trump Face Cube or copy the AI prompt to make a face cube from any portrait.
- **Print-ready PDFs** — US Letter or A4, crisp top-aligned artwork, crop marks, and optional fold guides.

The printable sheet is generated from a simulated waterbomb model.

<div align="center">
  <img src="docs/print-sheet.png" alt="Clean 2D print sheet preview" width="420" />
  <img src="docs/minecraft-modal.png" alt="Minecraft Blocks & Heads picker" width="420" />
</div>

<div align="center">
  <img src="docs/mobile.png" alt="PhotoBomb3D on mobile" width="240" />
</div>

## Try it locally

```bash
npm install
npm run dev
```

Built with Three.js, fully client-side, and responsive on mobile. No account, server, or upload required.

## Development

```bash
npm run build       # Typecheck + production bundle
npm test            # Unit and round-trip geometry tests
npm run test:e2e    # Headless browser verification
```
