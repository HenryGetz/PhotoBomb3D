import { execFileSync } from 'node:child_process';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { bakeWaterbombSheet, evaluateRoundTripFaces } from '../../src/baker/index.ts';
import { renderForwardCubeFaces, type RgbaBuffer } from '../../src/origami/index.ts';
import { extractCrossNetFaces } from '../../src/textures/index.ts';

describe('Dayton Dodge Cross UV Net Round-Trip Validation', () => {
  it('converts dayton-dodge-cube.jpg into a verified waterbomb sheet with >98% SSIM and zero orientation errors', () => {
    // Convert fixtures/inputs/dayton-dodge-cube.jpg to PNG bytes in memory via python3 PIL (no native node-jpeg dependency needed in test)
    const tmpPng = execFileSync(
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

    const png = PNG.sync.read(tmpPng);
    const net: RgbaBuffer = {
      width: png.width,
      height: png.height,
      data: new Uint8ClampedArray(png.data),
    };

    const faces = extractCrossNetFaces(net, { layout: '4x3', insetPct: 0.25 });
    expect(faces.front.width).toBe(500);

    const bake = bakeWaterbombSheet(
      { mode: 'cube', faces, blowholeFace: 'bottom' },
      { resolution: 1024, sheetSizeMm: 203.2, bleedMm: 2.5, supersample: 2 },
    );

    expect(bake.audit.overallFrontCoveragePct).toBeCloseTo(100, 4);
    expect(bake.audit.overallBackExposurePct).toBeCloseTo(0, 6);

    const folded = renderForwardCubeFaces(bake.sheet, 128);
    // Downsample ground-truth 500x500 faces to 128x128 cleanly via extractCrossNetFaces scale or simple box sample
    const smallFaces = extractCrossNetFaces(
      {
        width: 512,
        height: 384,
        data: (() => {
          const resizedPng = execFileSync(
            'python3',
            [
              '-c',
              `import sys, io
from PIL import Image
im = Image.open('fixtures/inputs/dayton-dodge-cube.jpg').convert('RGBA').resize((512, 384), Image.Resampling.BICUBIC)
buf = io.BytesIO()
im.save(buf, format='PNG')
sys.stdout.buffer.write(buf.getvalue())`,
            ],
            { maxBuffer: 8 * 1024 * 1024 },
          );
          return new Uint8ClampedArray(PNG.sync.read(resizedPng).data);
        })(),
      },
      { layout: '4x3', insetPct: 0.25 },
    );

    const metrics = evaluateRoundTripFaces(smallFaces, folded.faces);
    expect(metrics.allIdenticalOrientation).toBe(true);
    expect(metrics.minSsim).toBeGreaterThan(0.97);
    expect(metrics.meanSsim).toBeGreaterThan(0.98);
  });
});
