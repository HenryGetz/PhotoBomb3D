import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PLANET_PRESETS,
  getPlanetPresetMeta,
  loadPlanetPanorama,
  parsePlanetPresetId,
} from '../../src/presets/index.ts';
import { sampleTargetTextureAt3D } from '../../src/baker/index.ts';
import { CUBE_HALF_SIZE, type RgbaBuffer } from '../../src/origami/index.ts';

/** 40-column synthetic equirect map where each column has a unique RGB marker. */
function makeColumnPano(width = 40, height = 8): RgbaBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = x * 6;
      data[i + 1] = 255 - x * 6;
      // Top row (north pole = 50) vs. all other rows (south pole = 10).
      data[i + 2] = y === 0 ? 50 : 10;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('Pocket Planets equirectangular presets', () => {
  it('ships all four 2:1 planet assets with parseable preset IDs', () => {
    expect(PLANET_PRESETS.map((p) => p.id)).toEqual(['earth', 'moon', 'mars', 'jupiter']);
    for (const planet of PLANET_PRESETS) {
      const asset = path.resolve(process.cwd(), 'public', planet.assetPath);
      expect(fs.existsSync(asset)).toBe(true);
      expect(fs.statSync(asset).size).toBeGreaterThan(10_000);
      expect(parsePlanetPresetId(`planet_${planet.id}`)).toBe(planet.id);
      expect(getPlanetPresetMeta(planet.id).assetPath).toBe(planet.assetPath);
    }
    expect(parsePlanetPresetId('calibration')).toBeNull();
    expect(parsePlanetPresetId('planet_pluto')).toBeNull();
  });

  it('places each planet landmark on the seam-free +X wall with the South Pole at -Y (blowhole)', () => {
    const pano = makeColumnPano();
    const pX = { x: CUBE_HALF_SIZE, y: 0, z: 0 };
    const pSouth = { x: 0, y: -CUBE_HALF_SIZE, z: 0 };
    const expectedColumn: Record<string, number> = {
      earth: 20, // u = 0.5 (Africa/Europe)
      moon: 20, // u = 0.5 (near-side maria)
      mars: 20, // u = 0.5 (Tharsis / Valles Marineris)
      jupiter: 15, // u = 0.375 (Great Red Spot)
    };
    for (const planet of PLANET_PRESETS) {
      const source = {
        mode: 'equirectangular' as const,
        panorama: pano,
        rotation: planet.defaultRotation,
        samplingMode: 'pixel' as const,
      };
      const [r, g] = sampleTargetTextureAt3D(pX, source);
      const col = expectedColumn[planet.id]!;
      expect(r).toBe(col * 6);
      expect(g).toBe(255 - col * 6);

      // Default yaw-only rotations preserve +Y north and -Y south, so the blowhole stays at south pole.
      const [, , southB] = sampleTargetTextureAt3D(pSouth, source);
      const [, , northB] = sampleTargetTextureAt3D(
        { x: 0, y: CUBE_HALF_SIZE, z: 0 },
        source,
      );
      expect(southB).toBe(10);
      expect(northB).toBe(50);
    }
  });

  it('falls back deterministically to a 2:1 procedural map if the bundled asset fails to load', async () => {
    const planet = getPlanetPresetMeta('earth');
    const result = await loadPlanetPanorama(planet, async () => {
      throw new Error('offline');
    });
    expect(result.usedFallback).toBe(true);
    expect(result.buffer.width).toBe(1024);
    expect(result.buffer.height).toBe(512);
  });
});
