import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PNG } from 'pngjs';
import {
  bakeWaterbombSheet,
  generateCalibrationCubeFaces,
} from '../src/baker/index.ts';
import {
  computePrintLayout,
  generateWaterbombPdf,
} from '../src/export/index.ts';
import { extractCrossNetFaces } from '../src/textures/index.ts';
import type { RgbaBuffer } from '../src/origami/index.ts';

function rgbaToPngBytes(buf: RgbaBuffer): Uint8Array {
  const png = new PNG({ width: buf.width, height: buf.height });
  png.data = Buffer.from(buf.data);
  return new Uint8Array(PNG.sync.write(png));
}

async function main() {
  fs.mkdirSync('output', { recursive: true });
  const layout = computePrintLayout('letter', 6.35, true);

  // 1. Generate ready-to-print Calibration Cube PDF (US Letter, 300 DPI + Duplex Back Guide)
  const calFaces = generateCalibrationCubeFaces(256);
  const calPx = Math.round(layout.sheetIn * 300);
  const calBake = bakeWaterbombSheet(
    { mode: 'cube', faces: calFaces, blowholeFace: 'bottom' },
    { resolution: calPx, sheetSizeMm: layout.sheetMm, bleedMm: 2.5, supersample: 2 },
  );
  const { pdfBytes: calPdf } = await generateWaterbombPdf(rgbaToPngBytes(calBake.sheet), {
    paper: 'letter',
    dpi: 300,
    marginMm: 6.35,
    creaseStyle: 'full',
    creaseOpacity: 0.75,
    includeDuplexBackGuide: true,
    includeFooterInstructions: true,
    title: 'PhotoBomb3D Calibration Cube — Reference Verification Sheet',
  });
  fs.writeFileSync('output/photobomb3d-calibration-cube-letter.pdf', calPdf);
  console.log('Wrote output/photobomb3d-calibration-cube-letter.pdf');

  // 2. Generate ready-to-print Dayton Dodge Waterbomb PDF (US Letter, 300 DPI + Duplex Back Guide)
  const daytonPngBuf = execFileSync(
    'python3',
    [
      '-c',
      `import sys, io
from PIL import Image
im = Image.open('fixtures/inputs/dayton-dodge-cube.jpg').convert('RGBA')
buf = io.BytesIO()
im.save(buf, format='PNG')
sys.stdout.buffer.write(buf.getvalue())`,
    ],
    { maxBuffer: 32 * 1024 * 1024 },
  );
  const daytonPng = PNG.sync.read(daytonPngBuf);
  const daytonFaces = extractCrossNetFaces(
    {
      width: daytonPng.width,
      height: daytonPng.height,
      data: new Uint8ClampedArray(daytonPng.data),
    },
    { layout: '4x3', insetPct: 0.25 },
  );
  const daytonBake = bakeWaterbombSheet(
    { mode: 'cube', faces: daytonFaces, blowholeFace: 'bottom' },
    { resolution: calPx, sheetSizeMm: layout.sheetMm, bleedMm: 2.5, supersample: 2 },
  );
  const { pdfBytes: daytonPdf } = await generateWaterbombPdf(rgbaToPngBytes(daytonBake.sheet), {
    paper: 'letter',
    dpi: 300,
    marginMm: 6.35,
    creaseStyle: 'ticks',
    creaseOpacity: 0.75,
    includeDuplexBackGuide: true,
    includeFooterInstructions: true,
    title: 'Dayton Dodge Head — PhotoBomb3D Sheet',
  });
  fs.writeFileSync('output/dayton-dodge-photobomb3d-letter.pdf', daytonPdf);
  console.log('Wrote output/dayton-dodge-photobomb3d-letter.pdf');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
