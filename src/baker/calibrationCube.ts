import type { CubeFaceId, RgbaBuffer } from '../origami/index.ts';
import type { CubeTextureFaces } from './samplers.ts';

interface FaceSpec {
  readonly id: CubeFaceId;
  readonly label: string;
  readonly bg: readonly [number, number, number];
  readonly accent: readonly [number, number, number];
  /** Unique edge colors on [top, right, bottom, left] edges so 12 seams can be cross-verified */
  readonly edgeColors: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ];
}

// 12 unique edge colors across the 12 cube edges (each shared edge receives the exact same color & tick pattern!)
const E_TF: readonly [number, number, number] = [255, 64, 64]; // Top-Front
const E_TB: readonly [number, number, number] = [255, 190, 40]; // Top-Back
const E_TL: readonly [number, number, number] = [60, 220, 120]; // Top-Left
const E_TR: readonly [number, number, number] = [60, 180, 255]; // Top-Right
const E_BF: readonly [number, number, number] = [240, 80, 220]; // Bottom-Front
const E_BB: readonly [number, number, number] = [170, 120, 255]; // Bottom-Back
const E_BL: readonly [number, number, number] = [40, 240, 220]; // Bottom-Left
const E_BR: readonly [number, number, number] = [255, 130, 80]; // Bottom-Right
const E_FL: readonly [number, number, number] = [210, 255, 60]; // Front-Left
const E_FR: readonly [number, number, number] = [80, 255, 170]; // Front-Right
const E_BL2: readonly [number, number, number] = [255, 120, 170]; // Back-Left
const E_BR2: readonly [number, number, number] = [120, 210, 255]; // Back-Right

const CALIBRATION_SPECS: readonly FaceSpec[] = [
  {
    id: 'top',
    label: 'TOP',
    bg: [22, 120, 108],
    accent: [180, 250, 235],
    edgeColors: [E_TB, E_TR, E_TF, E_TL],
  },
  {
    id: 'bottom',
    label: 'BOT',
    bg: [58, 66, 84],
    accent: [215, 225, 245],
    edgeColors: [E_BF, E_BR, E_BB, E_BL],
  },
  {
    id: 'front',
    label: 'FRT',
    bg: [176, 46, 62],
    accent: [255, 220, 225],
    edgeColors: [E_TF, E_FR, E_BF, E_FL],
  },
  {
    id: 'back',
    label: 'BCK',
    bg: [188, 128, 24],
    accent: [255, 244, 195],
    edgeColors: [E_TB, E_BL2, E_BB, E_BR2],
  },
  {
    id: 'left',
    label: 'LFT',
    bg: [108, 56, 172],
    accent: [236, 214, 255],
    edgeColors: [E_TL, E_FL, E_BL, E_BL2],
  },
  {
    id: 'right',
    label: 'RGT',
    bg: [36, 98, 186],
    accent: [210, 232, 255],
    edgeColors: [E_TR, E_BR2, E_BR, E_FR],
  },
];

// Simple deterministic 5x7 bitmap font for crisp, dependency-free glyph rendering in Node & Browser
const GLYPHS_5X7: Record<string, readonly string[]> = {
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  '^': ['00100', '01110', '11111', '00100', '00100', '00100', '00100'],
};

function drawBitmapChar(
  data: Uint8ClampedArray,
  size: number,
  ch: string,
  x0: number,
  y0: number,
  scale: number,
  rgb: readonly [number, number, number],
): void {
  const rows = GLYPHS_5X7[ch];
  if (!rows) return;
  for (let r = 0; r < 7; r++) {
    const line = rows[r]!;
    for (let c = 0; c < 5; c++) {
      if (line[c] !== '1') continue;
      for (let sy = 0; sy < scale; sy++) {
        const py = y0 + r * scale + sy;
        if (py < 0 || py >= size) continue;
        for (let sx = 0; sx < scale; sx++) {
          const px = x0 + c * scale + sx;
          if (px < 0 || px >= size) continue;
          const idx = (py * size + px) * 4;
          data[idx] = rgb[0];
          data[idx + 1] = rgb[1];
          data[idx + 2] = rgb[2];
          data[idx + 3] = 255;
        }
      }
    }
  }
}

/**
 * Synthesizes a 6-face Calibration Cube with:
 * - Distinct face colors + subtle fine checkerboard grid
 * - Asymmetric large directional label ("TOP ^", "FRT ^", etc.)
 * - Asymmetric corner fiducials (white square TL, cyan circle TR, yellow triangle BL)
 * - Matching color-coded edge ticks across all 12 cube edges
 */
export function generateCalibrationCubeFaces(faceSize = 256): CubeTextureFaces {
  const faces = {} as CubeTextureFaces;
  const checkCell = Math.max(8, Math.round(faceSize / 16));
  const edgeBand = Math.max(6, Math.round(faceSize * 0.04));

  for (const spec of CALIBRATION_SPECS) {
    const data = new Uint8ClampedArray(faceSize * faceSize * 4);

    for (let row = 0; row < faceSize; row++) {
      for (let col = 0; col < faceSize; col++) {
        const idx = (row * faceSize + col) * 4;
        const checker = ((Math.floor(row / checkCell) + Math.floor(col / checkCell)) & 1) === 0;
        const delta = checker ? 10 : -10;

        let r = Math.max(0, Math.min(255, spec.bg[0] + delta));
        let g = Math.max(0, Math.min(255, spec.bg[1] + delta));
        let b = Math.max(0, Math.min(255, spec.bg[2] + delta));

        // Edge-matching ticks on the 4 borders
        const inTop = row < edgeBand;
        const inBot = row >= faceSize - edgeBand;
        const inLeft = col < edgeBand;
        const inRight = col >= faceSize - edgeBand;

        if (inTop && col >= edgeBand && col < faceSize - edgeBand) {
          const tick = Math.floor(((col + 0.5) / faceSize) * 15) % 2 === 0;
          const ec = spec.edgeColors[0];
          [r, g, b] = tick ? ec : [Math.round(ec[0] * 0.35), Math.round(ec[1] * 0.35), Math.round(ec[2] * 0.35)];
        } else if (inRight && row >= edgeBand && row < faceSize - edgeBand) {
          const tick = Math.floor(((row + 0.5) / faceSize) * 15) % 2 === 0;
          const ec = spec.edgeColors[1];
          [r, g, b] = tick ? ec : [Math.round(ec[0] * 0.35), Math.round(ec[1] * 0.35), Math.round(ec[2] * 0.35)];
        } else if (inBot && col >= edgeBand && col < faceSize - edgeBand) {
          const tick = Math.floor(((col + 0.5) / faceSize) * 15) % 2 === 0;
          const ec = spec.edgeColors[2];
          [r, g, b] = tick ? ec : [Math.round(ec[0] * 0.35), Math.round(ec[1] * 0.35), Math.round(ec[2] * 0.35)];
        } else if (inLeft && row >= edgeBand && row < faceSize - edgeBand) {
          const tick = Math.floor(((row + 0.5) / faceSize) * 15) % 2 === 0;
          const ec = spec.edgeColors[3];
          [r, g, b] = tick ? ec : [Math.round(ec[0] * 0.35), Math.round(ec[1] * 0.35), Math.round(ec[2] * 0.35)];
        }

        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }

    // Asymmetric corner fiducials (proves zero rotation/reflection)
    const fidSize = Math.max(10, Math.round(faceSize * 0.1));
    const pad = edgeBand + Math.round(faceSize * 0.05);
    // TL: solid bright square
    for (let r = pad; r < pad + fidSize; r++) {
      for (let c = pad; c < pad + fidSize; c++) {
        const idx = (r * faceSize + c) * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
      }
    }
    // TR: bright circle
    const trCx = faceSize - pad - fidSize / 2;
    const trCy = pad + fidSize / 2;
    for (let r = pad; r < pad + fidSize; r++) {
      for (let c = faceSize - pad - fidSize; c < faceSize - pad; c++) {
        if ((c - trCx) * (c - trCx) + (r - trCy) * (r - trCy) <= (fidSize * 0.48) ** 2) {
          const idx = (r * faceSize + c) * 4;
          data[idx] = 80;
          data[idx + 1] = 255;
          data[idx + 2] = 240;
        }
      }
    }
    // BL: right triangle
    for (let r = 0; r < fidSize; r++) {
      for (let c = 0; c <= r; c++) {
        const py = faceSize - pad - fidSize + r;
        const px = pad + c;
        const idx = (py * faceSize + px) * 4;
        data[idx] = 255;
        data[idx + 1] = 230;
        data[idx + 2] = 60;
      }
    }

    // Center large label + UP arrow: e.g., "TOP ^"
    const text = `${spec.label}^`;
    const scale = Math.max(2, Math.round(faceSize / 42));
    const totalW = text.length * 6 * scale - scale;
    const startX = Math.round((faceSize - totalW) / 2);
    const startY = Math.round((faceSize - 7 * scale) / 2);

    // Draw subtle shadow behind glyphs for ultra-sharp contrast
    for (let i = 0; i < text.length; i++) {
      drawBitmapChar(data, faceSize, text[i]!, startX + i * 6 * scale + 2, startY + 2, scale, [15, 18, 24]);
      drawBitmapChar(data, faceSize, text[i]!, startX + i * 6 * scale, startY, scale, spec.accent);
    }

    faces[spec.id] = { width: faceSize, height: faceSize, data };
  }

  return faces;
}

/** Deterministic procedural Minecraft-inspired Grass Block preset (6 faces) */
export function generateProceduralGrassCubeFaces(faceSize = 256): CubeTextureFaces {
  const faces = {} as CubeTextureFaces;
  const grid = 16;

  const hash = (x: number, y: number, seed: number): number => {
    const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
    return n - Math.floor(n);
  };

  const makePixel = (
    r: number,
    g: number,
    b: number,
    jitter: number,
  ): [number, number, number] => [
    Math.max(0, Math.min(255, Math.round(r + jitter))),
    Math.max(0, Math.min(255, Math.round(g + jitter))),
    Math.max(0, Math.min(255, Math.round(b + jitter))),
  ];

  const makeTop = (): RgbaBuffer => {
    const data = new Uint8ClampedArray(faceSize * faceSize * 4);
    for (let r = 0; r < faceSize; r++) {
      const gy = Math.floor((r / faceSize) * grid);
      for (let c = 0; c < faceSize; c++) {
        const gx = Math.floor((c / faceSize) * grid);
        const j = (hash(gx, gy, 1) - 0.5) * 34;
        const [cr, cg, cb] = makePixel(92, 168, 66, j);
        const idx = (r * faceSize + c) * 4;
        data[idx] = cr;
        data[idx + 1] = cg;
        data[idx + 2] = cb;
        data[idx + 3] = 255;
      }
    }
    return { width: faceSize, height: faceSize, data };
  };

  const makeBottom = (): RgbaBuffer => {
    const data = new Uint8ClampedArray(faceSize * faceSize * 4);
    for (let r = 0; r < faceSize; r++) {
      const gy = Math.floor((r / faceSize) * grid);
      for (let c = 0; c < faceSize; c++) {
        const gx = Math.floor((c / faceSize) * grid);
        const j = (hash(gx, gy, 2) - 0.5) * 32;
        const pebble = hash(gx, gy, 9) > 0.88 ? -18 : 0;
        const [cr, cg, cb] = makePixel(132, 92, 56, j + pebble);
        const idx = (r * faceSize + c) * 4;
        data[idx] = cr;
        data[idx + 1] = cg;
        data[idx + 2] = cb;
        data[idx + 3] = 255;
      }
    }
    return { width: faceSize, height: faceSize, data };
  };

  const makeSide = (seed: number): RgbaBuffer => {
    const data = new Uint8ClampedArray(faceSize * faceSize * 4);
    const overhang = [3, 4, 3, 5, 4, 3, 2, 4, 5, 3, 4, 4, 3, 2, 4, 3];
    for (let r = 0; r < faceSize; r++) {
      const gy = Math.floor((r / faceSize) * grid);
      for (let c = 0; c < faceSize; c++) {
        const gx = Math.floor((c / faceSize) * grid);
        const isGrass = gy < (overhang[gx % 16] ?? 3);
        const j = (hash(gx, gy, seed) - 0.5) * 30;
        const [cr, cg, cb] = isGrass
          ? makePixel(92, 168, 66, j)
          : makePixel(132, 92, 56, j);
        const idx = (r * faceSize + c) * 4;
        data[idx] = cr;
        data[idx + 1] = cg;
        data[idx + 2] = cb;
        data[idx + 3] = 255;
      }
    }
    return { width: faceSize, height: faceSize, data };
  };

  faces.top = makeTop();
  faces.bottom = makeBottom();
  faces.front = makeSide(3);
  faces.right = makeSide(4);
  faces.back = makeSide(5);
  faces.left = makeSide(6);
  return faces;
}

/** Deterministic Equirectangular 360° Graticule Globe texture (2:1 aspect ratio) */
export function generateGraticuleGlobePanorama(width = 1024, height = 512): RgbaBuffer {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let row = 0; row < height; row++) {
    const v = 1 - (row + 0.5) / height; // 0 = South Pole, 1 = North Pole
    const latDeg = (v - 0.5) * 180;
    const latRad = (latDeg * Math.PI) / 180;

    for (let col = 0; col < width; col++) {
      const u = (col + 0.5) / width; // 0..1 -> -180..+180 deg
      const lonDeg = (u - 0.5) * 360;
      const lonRad = (lonDeg * Math.PI) / 180;

      // Procedural continents + warm planetary bands
      const wave =
        Math.sin(lonRad * 2 + 0.4) * Math.cos(latRad * 2) +
        0.5 * Math.cos(lonRad * 5 - latRad * 3) +
        0.25 * Math.sin(lonRad * 9 + latRad * 6);
      const isLand = wave > 0.25;

      let r = isLand ? 68 : 26;
      let g = isLand ? 148 : 84;
      let b = isLand ? 92 : 158;

      // Polar ice caps
      if (Math.abs(latDeg) > 74) {
        r = 228;
        g = 238;
        b = 248;
      }

      // Graticule lines every 30 degrees (and thicker equator / prime meridian)
      const latMod = Math.abs(((latDeg + 180) % 30) - 15);
      const lonMod = Math.abs(((lonDeg + 360) % 30) - 15);
      const isEquator = Math.abs(latDeg) < 1.2;
      const isPrime = Math.abs(lonDeg) < 1.2;
      const isGrid =
        Math.abs(latDeg % 30) < 0.9 ||
        Math.abs(((lonDeg % 30) + 30) % 30) < 0.9 ||
        (latMod > 14.3 && false) ||
        (lonMod > 14.3 && false);

      if (isEquator) {
        r = 250;
        g = 190;
        b = 60;
      } else if (isPrime) {
        r = 240;
        g = 90;
        b = 90;
      } else if (isGrid) {
        r = Math.min(255, r + 55);
        g = Math.min(255, g + 55);
        b = Math.min(255, b + 55);
      }

      const idx = (row * width + col) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }

  return { width, height, data };
}
