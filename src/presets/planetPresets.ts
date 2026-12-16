import type { EquirectangularRotation } from '../baker/samplers.ts';
import type { RgbaBuffer } from '../origami/index.ts';

export type PlanetId = 'earth' | 'moon' | 'mars' | 'jupiter';

export interface PlanetPresetMeta {
  readonly id: PlanetId;
  readonly label: string;
  readonly shortDesc: string;
  readonly assetPath: string;
  readonly defaultRotation: EquirectangularRotation;
  readonly credit: string;
}

/**
 * 2:1 equirectangular planetary maps bundled under public/planets/ (Solar System Scope, CC BY 4.0).
 * Default rotations center an iconic region on the physical seam-free Right Wall (+X, the app's
 * upright "front" target face) while leaving the South Pole (-Y, blowhole) aligned with latitude -90°.
 */
export const PLANET_PRESETS: readonly PlanetPresetMeta[] = [
  {
    id: 'earth',
    label: 'Earth',
    shortDesc: 'Blue Marble continents & oceans (2:1 equirectangular)',
    assetPath: 'planets/earth.webp',
    // Equirect u = 0.5 (Africa/Europe) lands on +X when yaw = -90°.
    defaultRotation: { yawDeg: -90, pitchDeg: 0, rollDeg: 0 },
    credit: 'Solar System Scope — CC BY 4.0',
  },
  {
    id: 'moon',
    label: 'Moon',
    shortDesc: 'Lunar maria & highlands (2:1 equirectangular)',
    assetPath: 'planets/moon.webp',
    // Near-side maria (u = 0.5) centered on the seam-free +X wall.
    defaultRotation: { yawDeg: -90, pitchDeg: 0, rollDeg: 0 },
    credit: 'Solar System Scope — CC BY 4.0',
  },
  {
    id: 'mars',
    label: 'Mars',
    shortDesc: 'Rust-red Tharsis & canyon terrain (2:1 equirectangular)',
    assetPath: 'planets/mars.webp',
    // Valles Marineris / Tharsis near map center (u = 0.5) on the seam-free +X wall.
    defaultRotation: { yawDeg: -90, pitchDeg: 0, rollDeg: 0 },
    credit: 'Solar System Scope — CC BY 4.0',
  },
  {
    id: 'jupiter',
    label: 'Jupiter',
    shortDesc: 'Banded gas giant with Great Red Spot front',
    assetPath: 'planets/jupiter.webp',
    // Great Red Spot sits near u ≈ 0.375 in the source map; yaw = -135° centers it on +X.
    defaultRotation: { yawDeg: -135, pitchDeg: 0, rollDeg: 0 },
    credit: 'Solar System Scope — CC BY 4.0',
  },
];

export const PLANET_IDS: readonly PlanetId[] = PLANET_PRESETS.map((p) => p.id);

export function getPlanetPresetMeta(id: PlanetId): PlanetPresetMeta {
  return PLANET_PRESETS.find((p) => p.id === id) ?? PLANET_PRESETS[0]!;
}

export function planetPresetId(id: PlanetId): `planet_${PlanetId}` {
  return `planet_${id}`;
}

export function parsePlanetPresetId(presetId: string): PlanetId | null {
  if (!presetId.startsWith('planet_')) return null;
  const id = presetId.slice('planet_'.length) as PlanetId;
  return PLANET_IDS.includes(id) ? id : null;
}

function hash3i(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function valueNoise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const tx = x - xi;
  const ty = y - yi;
  const tz = z - zi;
  const xf = tx * tx * (3 - 2 * tx);
  const yf = ty * ty * (3 - 2 * ty);
  const zf = tz * tz * (3 - 2 * tz);

  const c000 = hash3i(xi, yi, zi, seed);
  const c100 = hash3i(xi + 1, yi, zi, seed);
  const c010 = hash3i(xi, yi + 1, zi, seed);
  const c110 = hash3i(xi + 1, yi + 1, zi, seed);
  const c001 = hash3i(xi, yi, zi + 1, seed);
  const c101 = hash3i(xi + 1, yi, zi + 1, seed);
  const c011 = hash3i(xi, yi + 1, zi + 1, seed);
  const c111 = hash3i(xi + 1, yi + 1, zi + 1, seed);

  const x00 = c000 + (c100 - c000) * xf;
  const x10 = c010 + (c110 - c010) * xf;
  const x01 = c001 + (c101 - c001) * xf;
  const x11 = c011 + (c111 - c011) * xf;
  const y0 = x00 + (x10 - x00) * yf;
  const y1 = x01 + (x11 - x01) * yf;
  return y0 + (y1 - y0) * zf;
}

function fbm3(
  x: number,
  y: number,
  z: number,
  seed: number,
  octaves = 4,
): number {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise3(x * freq, y * freq, z * freq, seed + o * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

type Rgb = readonly [number, number, number];

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const u = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * u),
    Math.round(a[1] + (b[1] - a[1]) * u),
    Math.round(a[2] + (b[2] - a[2]) * u),
  ];
}

function samplePlanetColor(
  planet: PlanetId,
  dirX: number,
  dirY: number,
  dirZ: number,
  lon: number,
  lat: number,
): Rgb {
  if (planet === 'earth') {
    const n = fbm3(dirX * 1.9 + 4.2, dirY * 1.9 + 1.7, dirZ * 1.9 + 7.9, 11, 5);
    const detail = fbm3(dirX * 5.2 + 1.1, dirY * 5.2 + 9.3, dirZ * 5.2 + 3.4, 23, 4);
    const land = n + (detail - 0.5) * 0.18;
    const iceLat = Math.abs(lat) > 1.24 - detail * 0.1;
    if (iceLat) return [232, 240, 246];
    const oceanDeep: Rgb = [12, 44, 104];
    const oceanMid: Rgb = [20, 84, 158];
    const ocean = mix(oceanDeep, oceanMid, detail);
    if (land < 0.53) return mix(ocean, [34, 104, 172], Math.max(0, 0.5 - Math.abs(land - 0.47) * 2));
    const coast: Rgb = [74, 128, 58];
    const forest: Rgb = [34, 94, 40];
    const desert: Rgb = [176, 146, 88];
    const rock: Rgb = [128, 112, 92];
    const arid = Math.exp(-Math.pow((Math.abs(lat) - 0.42) / 0.2, 2)) * detail;
    let col = mix(coast, forest, Math.min(1, (land - 0.53) * 3.4));
    col = mix(col, desert, Math.min(0.85, arid * 1.5));
    if (land > 0.69) col = mix(col, rock, Math.min(0.7, (land - 0.69) * 2.6));
    if (Math.abs(lat) > 1.05) col = mix(col, [236, 242, 246], Math.min(1, (Math.abs(lat) - 1.05) * 3));
    return col;
  }

  if (planet === 'moon') {
    const base = fbm3(dirX * 2.4 + 3.1, dirY * 2.4 + 7.7, dirZ * 2.4 + 1.9, 37, 5);
    const fine = fbm3(dirX * 9.5 + 5.5, dirY * 9.5 + 2.4, dirZ * 9.5 + 8.2, 53, 3);
    let col = mix([92, 94, 98], [176, 176, 174], base);
    // Dark lunar maria on the near side (centered around u ≈ 0.5, lat ≈ +0.2)
    const nearSide = Math.exp(-(lon * lon) / 1.35) * Math.exp(-Math.pow(lat - 0.12, 2) / 0.55);
    const maria = Math.max(0, base * 1.15 - 0.56) * nearSide * 2.4;
    col = mix(col, [58, 60, 66], Math.min(0.82, maria));
    col = mix(col, [122, 124, 128], (fine - 0.5) * 0.4 + 0.2);
    // Simple deterministic craters
    const craters = [
      [0.35, -0.35, 0.14],
      [-0.62, 0.28, 0.1],
      [0.92, 0.45, 0.09],
      [-1.42, -0.22, 0.12],
      [1.85, -0.48, 0.11],
      [2.72, 0.14, 0.1],
    ] as const;
    for (const [clon, clat, cr] of craters) {
      const dx = Math.cos(lat) * Math.sin(lon - clon);
      const dy = Math.sin(lat) - Math.sin(clat);
      const dz = Math.cos(lat) * Math.cos(lon - clon) - Math.cos(clat);
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist < cr) {
        const rim = Math.max(0, 1 - Math.abs(dist - cr * 0.82) / (cr * 0.22));
        const bowl = Math.max(0, 1 - dist / (cr * 0.8));
        col = mix(col, [214, 214, 212], rim * 0.55);
        col = mix(col, [72, 74, 78], bowl * 0.42);
      }
    }
    return col;
  }

  if (planet === 'mars') {
    const broad = fbm3(dirX * 2.2 + 8.2, dirY * 2.2 + 2.6, dirZ * 2.2 + 4.1, 71, 5);
    const fine = fbm3(dirX * 8.4 + 1.3, dirY * 8.4 + 6.2, dirZ * 8.4 + 3.7, 83, 4);
    let col = mix([148, 62, 32], [204, 104, 58], broad);
    col = mix(col, [116, 52, 34], Math.max(0, 0.54 - broad) * 1.6);
    col = mix(col, [226, 138, 82], (fine - 0.5) * 0.55 + 0.22);
    if (Math.abs(lat) > 1.24) {
      col = mix(col, [236, 232, 226], Math.min(1, (Math.abs(lat) - 1.24) * 5));
    }
    return col;
  }

  // Jupiter: turbulent zonal bands built from periodic longitude terms (seamless at u = 0/1)
  const turbulence =
    Math.sin(lon * 5 + lat * 7) * 0.035 +
    Math.sin(lon * 11 - lat * 13 + 1.7) * 0.018 +
    Math.sin(lon * 23 + lat * 19) * 0.008;
  const bandLat = lat + turbulence;
  const bands =
    Math.sin(bandLat * 15.5) * 0.5 +
    Math.sin(bandLat * 31 + 0.8) * 0.28 +
    Math.sin(bandLat * 7.2 + 2.1) * 0.22;
  const fine = fbm3(dirX * 6 + 2.1, dirY * 14 + 4.4, dirZ * 6 + 7.6, 97, 4);
  const light: Rgb = [224, 208, 182];
  const cream: Rgb = [198, 166, 130];
  const rust: Rgb = [166, 104, 66];
  const brown: Rgb = [120, 84, 62];
  const cool: Rgb = [142, 152, 164];
  let col = mix(rust, cream, 0.5 + 0.5 * Math.sin(bandLat * 15.5 + 0.3));
  col = mix(col, light, Math.min(1, Math.max(0, bands * 0.55 + 0.35)));
  col = mix(col, brown, Math.min(0.72, Math.max(0, 0.5 - bands) * 1.3));
  col = mix(col, cool, Math.max(0, Math.abs(lat) - 0.82) * 1.1);
  col = mix(col, [240, 228, 206], (fine - 0.5) * 0.25 + 0.12);
  // Polar darkening
  col = mix(col, [102, 96, 92], Math.max(0, Math.abs(lat) - 1.25) * 0.8);

  // Great Red Spot near lon = -45°, lat = -0.38 rad (front center at default yaw -45°)
  const dLon = Math.atan2(
    Math.sin(lon + Math.PI / 4),
    Math.cos(lon + Math.PI / 4),
  );
  const spotLat = lat + 0.38;
  const spotDist = Math.sqrt(
    Math.pow(dLon / 0.24, 2) + Math.pow(spotLat / 0.105, 2),
  );
  if (spotDist < 1.35) {
    const core = Math.max(0, 1 - spotDist);
    const rim = Math.max(0, 1 - Math.abs(spotDist - 0.86) / 0.32);
    col = mix(col, [192, 84, 48], core * 0.92);
    col = mix(col, [232, 148, 104], rim * 0.42);
    col = mix(col, [136, 52, 36], Math.max(0, 1 - spotDist * 1.8) * 0.35);
  }
  return col;
}

/**
 * Deterministic offline procedural equirectangular fallback for each Pocket Planet.
 * Seamless across longitude u = 0/1 because colors depend on 3D direction / periodic terms.
 */
export function generatePlanetFallbackPanorama(
  planet: PlanetId,
  width = 1024,
  height = 512,
): RgbaBuffer {
  const w = Math.max(2, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++) {
    const v = 1 - (row + 0.5) / h;
    const lat = (v - 0.5) * Math.PI;
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);
    for (let col = 0; col < w; col++) {
      const u = (col + 0.5) / w;
      const lon = (u - 0.5) * 2 * Math.PI;
      const dirX = cosLat * Math.sin(lon);
      const dirY = sinLat;
      const dirZ = cosLat * Math.cos(lon);
      const [r, g, b] = samplePlanetColor(planet, dirX, dirY, dirZ, lon, lat);
      const idx = (row * w + col) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

/**
 * Loads a bundled 2:1 planet map, falling back to the deterministic procedural panorama offline.
 */
export async function loadPlanetPanorama(
  planet: PlanetPresetMeta,
  loader: (assetPath: string) => Promise<RgbaBuffer>,
): Promise<{ buffer: RgbaBuffer; usedFallback: boolean }> {
  try {
    const buffer = await loader(planet.assetPath);
    if (buffer.width >= 2 && buffer.height >= 1) {
      return { buffer, usedFallback: false };
    }
  } catch {
    // Offline or missing asset: use deterministic procedural planet
  }
  return {
    buffer: generatePlanetFallbackPanorama(planet.id, 1024, 512),
    usedFallback: true,
  };
}
