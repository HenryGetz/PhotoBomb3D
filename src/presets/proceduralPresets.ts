import type { SamplingMode, CubeTextureFaces } from '../baker/samplers.ts';
import { generateProceduralGrassCubeFaces } from '../baker/calibrationCube.ts';
import type { CubeFaceId, RgbaBuffer } from '../origami/index.ts';
import { PLANET_PRESETS, planetPresetId, type PlanetId } from './planetPresets.ts';

export { generateProceduralGrassCubeFaces };

export type PresetId =
  | 'mario_question_block'
  | 'mario_brick_block'
  | 'classic_d6_die'
  | 'minecraft_crafting_table'
  | 'minecraft_grass_block'
  | 'technoblade_head'
  | 'face_cube_trump'
  | `planet_${PlanetId}`
  | 'dayton_dodge'
  | 'graticule_globe'
  | 'ref_luhman16b'
  | 'ref_minerboxes'
  | 'calibration';

export type SamplePresetGroupId = 'arcade' | 'minecraft' | 'planets' | 'faces';

export const SAMPLE_PRESET_GROUPS: readonly { readonly id: SamplePresetGroupId; readonly label: string }[] = [
  { id: 'arcade', label: 'Arcade & Classic' },
  { id: 'minecraft', label: 'Minecraft' },
  { id: 'planets', label: 'Pocket Planets' },
  { id: 'faces', label: 'Face Cubes' },
];

export interface BuiltinPresetMeta {
  readonly id: PresetId;
  readonly label: string;
  readonly shortDesc: string;
  readonly kind: 'cube' | 'equirectangular' | 'direct_sheet';
  readonly samplingMode: SamplingMode;
  readonly badge?: string;
  readonly isInstant: boolean;
  readonly group?: SamplePresetGroupId;
}

/** Public `Sample` dropdown: 11 curated presets across Arcade & Classic, Minecraft, Pocket Planets, and Face Cubes. */
export const BUILTIN_PRESETS: readonly BuiltinPresetMeta[] = [
  {
    id: 'mario_question_block',
    label: 'Super Mario ? Block',
    shortDesc: '16x16 golden pixel-art ? block with corner rivets',
    kind: 'cube',
    samplingMode: 'pixel',
    badge: '16x16',
    isInstant: true,
    group: 'arcade',
  },
  {
    id: 'mario_brick_block',
    label: 'Super Mario Brick Block',
    shortDesc: '16x16 terracotta masonry brick with dark mortar seams',
    kind: 'cube',
    samplingMode: 'pixel',
    badge: '16x16',
    isInstant: true,
    group: 'arcade',
  },
  {
    id: 'classic_d6_die',
    label: 'Classic D6 Die',
    shortDesc: 'Ivory six-sided die (opposite faces sum to 7)',
    kind: 'cube',
    samplingMode: 'smooth',
    badge: 'D6',
    isInstant: true,
    group: 'arcade',
  },
  {
    id: 'minecraft_crafting_table',
    label: 'Crafting Table',
    shortDesc: 'Minecraft 16x16 workbench (upgrades live from CDN)',
    kind: 'cube',
    samplingMode: 'pixel',
    badge: 'MC',
    isInstant: true,
    group: 'minecraft',
  },
  {
    id: 'minecraft_grass_block',
    label: 'Grass Block',
    shortDesc: '16x16 procedural plains grass & dirt cube',
    kind: 'cube',
    samplingMode: 'pixel',
    badge: '16x16',
    isInstant: true,
    group: 'minecraft',
  },
  {
    id: 'technoblade_head',
    label: "Technoblade's Head",
    shortDesc: 'Bundled 64x64 pixel skin with hat overlay composited',
    kind: 'cube',
    samplingMode: 'pixel',
    badge: 'HEAD',
    isInstant: true,
    group: 'minecraft',
  },
  ...PLANET_PRESETS.map((planet) => ({
    id: planetPresetId(planet.id),
    label: planet.label,
    shortDesc: planet.shortDesc,
    kind: 'equirectangular' as const,
    samplingMode: 'smooth' as const,
    badge: '2:1',
    isInstant: false,
    group: 'planets' as const,
  })),
  {
    id: 'face_cube_trump',
    label: 'Trump Face Cube',
    shortDesc: 'Bundled 4:3 cross-net photographic portrait with copyable AI prompt',
    kind: 'cube',
    samplingMode: 'smooth',
    badge: '4:3',
    isInstant: false,
    group: 'faces',
  },
];

/** Dev/reference presets kept for Diagnostics and automated verification, never listed in the public Sample dropdown. */
const INTERNAL_PRESETS: readonly BuiltinPresetMeta[] = [
  {
    id: 'dayton_dodge',
    label: 'Dayton Head Cube',
    shortDesc: '4x3 cross-net portrait cube sample',
    kind: 'cube',
    samplingMode: 'smooth',
    isInstant: false,
  },
  {
    id: 'graticule_globe',
    label: 'Graticule Globe',
    shortDesc: '360° equirectangular planetary grid',
    kind: 'equirectangular',
    samplingMode: 'smooth',
    isInstant: true,
  },
  {
    id: 'ref_luhman16b',
    label: 'Ref: Luhman 16B',
    shortDesc: 'Ground-truth folded waterbomb reference sheet',
    kind: 'direct_sheet',
    samplingMode: 'smooth',
    isInstant: false,
  },
  {
    id: 'ref_minerboxes',
    label: 'Ref: Miner Boxes',
    shortDesc: 'Ground-truth pixel cube reference sheet',
    kind: 'direct_sheet',
    samplingMode: 'pixel',
    isInstant: false,
  },
  {
    id: 'calibration',
    label: 'Calibration Cube',
    shortDesc: '12-edge seam & orientation verification target',
    kind: 'cube',
    samplingMode: 'smooth',
    isInstant: true,
  },
];

const ALL_PRESET_META: readonly BuiltinPresetMeta[] = [...BUILTIN_PRESETS, ...INTERNAL_PRESETS];

export function getBuiltinPresetMeta(id: PresetId): BuiltinPresetMeta {
  return ALL_PRESET_META.find((p) => p.id === id) ?? BUILTIN_PRESETS[0]!;
}

export function isCuratedSamplePreset(id: PresetId): boolean {
  return BUILTIN_PRESETS.some((preset) => preset.id === id);
}

type Rgb = readonly [number, number, number];

/** Upscale a 16x16 pixel-art grid cleanly to faceSize x faceSize via nearest-neighbor */
function renderPixelGrid16(
  faceSize: number,
  samplePixel: (gx: number, gy: number) => Rgb,
): RgbaBuffer {
  // Evaluate the 16x16 source grid once, then fill output pixels from the palette.
  // Avoids ~250k callback calls/allocations per 256px face during startup/preset swaps.
  const palette = new Uint8Array(16 * 16 * 3);
  for (let gy = 0; gy < 16; gy++) {
    for (let gx = 0; gx < 16; gx++) {
      const [r, g, b] = samplePixel(gx, gy);
      const p = (gy * 16 + gx) * 3;
      palette[p] = r;
      palette[p + 1] = g;
      palette[p + 2] = b;
    }
  }

  const rowBytes = faceSize * 4;
  const data = new Uint8ClampedArray(rowBytes * faceSize);
  const scale = faceSize / 16;
  if (Number.isInteger(scale) && scale >= 1) {
    const cell = scale;
    for (let gy = 0; gy < 16; gy++) {
      for (let gx = 0; gx < 16; gx++) {
        const p = (gy * 16 + gx) * 3;
        const r = palette[p]!;
        const g = palette[p + 1]!;
        const b = palette[p + 2]!;
        const startCol = gx * cell;
        const startRow = gy * cell;
        for (let dy = 0; dy < cell; dy++) {
          let idx = (startRow + dy) * rowBytes + startCol * 4;
          const end = idx + cell * 4;
          for (; idx < end; idx += 4) {
            data[idx] = r;
            data[idx + 1] = g;
            data[idx + 2] = b;
            data[idx + 3] = 255;
          }
        }
      }
    }
  } else {
    for (let row = 0; row < faceSize; row++) {
      const gy = Math.min(15, Math.floor((row * 16) / faceSize));
      for (let col = 0; col < faceSize; col++) {
        const gx = Math.min(15, Math.floor((col * 16) / faceSize));
        const p = (gy * 16 + gx) * 3;
        const idx = row * rowBytes + col * 4;
        data[idx] = palette[p]!;
        data[idx + 1] = palette[p + 1]!;
        data[idx + 2] = palette[p + 2]!;
        data[idx + 3] = 255;
      }
    }
  }
  return { width: faceSize, height: faceSize, data };
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const u = Math.max(0, Math.min(1, t));
  return [
    clampByte(a[0] * (1 - u) + b[0] * u),
    clampByte(a[1] * (1 - u) + b[1] * u),
    clampByte(a[2] * (1 - u) + b[2] * u),
  ];
}

// ============================================================================
// 1. Super Mario ? Block (16x16 pixel art)
// ============================================================================

const QUESTION_GLYPH_16: readonly string[] = [
  '................',
  '................',
  '................',
  '......####......',
  '.....##..##.....',
  '.....##..##.....',
  '........###.....',
  '.......###......',
  '.......##.......',
  '................',
  '.......##.......',
  '.......##.......',
  '................',
  '................',
  '................',
  '................',
];

const MARIO_OUTLINE: Rgb = [72, 30, 4];
const MARIO_HIGHLIGHT: Rgb = [255, 226, 108];
const MARIO_GOLD_A: Rgb = [244, 174, 28];
const MARIO_GOLD_B: Rgb = [232, 152, 20];
const MARIO_SHADOW: Rgb = [144, 68, 8];
const MARIO_RIVET_DARK: Rgb = [68, 28, 4];
const MARIO_RIVET_SPEC: Rgb = [255, 214, 96];
const MARIO_CREAM: Rgb = [255, 249, 228];
const MARIO_DROP_SHADOW: Rgb = [64, 24, 4];

function isCorner(gx: number, gy: number): boolean {
  return (gx === 0 || gx === 15) && (gy === 0 || gy === 15);
}

function isRivet(gx: number, gy: number): boolean {
  return (gx === 2 || gx === 13) && (gy === 2 || gy === 13);
}

function sampleMarioBaseRim(gx: number, gy: number, isBottom = false): Rgb {
  if (isCorner(gx, gy)) return MARIO_OUTLINE;
  if (gy === 0 || gx === 0) return isBottom ? MARIO_GOLD_A : MARIO_HIGHLIGHT;
  if (gy === 15 || gx === 15) return MARIO_SHADOW;
  if (gy === 14 && gx >= 1 && gx <= 14) return MARIO_SHADOW;
  if (gx === 14 && gy >= 1 && gy <= 14) return MARIO_SHADOW;

  if (isRivet(gx, gy)) return MARIO_RIVET_DARK;
  if ((gx === 2 || gx === 13) && (gy === 3 || gy === 12)) {
    return isBottom ? MARIO_GOLD_A : MARIO_RIVET_SPEC;
  }

  const dither = ((gx + gy) & 1) === 0;
  const base = dither ? MARIO_GOLD_A : MARIO_GOLD_B;
  return isBottom ? mixRgb(base, MARIO_SHADOW, 0.22) : base;
}

/**
 * Generates an authentic 16x16 pixel-art Super Mario ? Block across all 6 faces
 * with integer nearest-neighbor upscaling so pixel boundaries remain razor sharp.
 */
const marioQuestionBlockFaceCache = new Map<number, CubeTextureFaces>();

export function generateMarioQuestionBlockFaces(faceSize = 256): CubeTextureFaces {
  const cached = marioQuestionBlockFaceCache.get(faceSize);
  if (cached) return cached;

  const makeSide = (): RgbaBuffer =>
    renderPixelGrid16(faceSize, (gx, gy) => {
      const hasQ = QUESTION_GLYPH_16[gy]?.[gx] === '#';
      if (hasQ) return MARIO_CREAM;
      const hasDropShadow = gy > 0 && gx > 0 && QUESTION_GLYPH_16[gy - 1]?.[gx - 1] === '#';
      if (hasDropShadow) return MARIO_DROP_SHADOW;
      return sampleMarioBaseRim(gx, gy, false);
    });

  const makePlate = (isBottom: boolean): RgbaBuffer =>
    renderPixelGrid16(faceSize, (gx, gy) => {
      const base = sampleMarioBaseRim(gx, gy, isBottom);
      // Recessed golden metal plate cross-seam and inner stud ring
      const inner = gx >= 3 && gx <= 12 && gy >= 3 && gy <= 12;
      if (inner && (gx === 7 || gx === 8 || gy === 7 || gy === 8)) {
        return mixRgb(base, MARIO_SHADOW, isBottom ? 0.35 : 0.28);
      }
      if ((gx === 3 || gx === 12) && gy >= 3 && gy <= 12) {
        return mixRgb(base, MARIO_HIGHLIGHT, 0.24);
      }
      if ((gy === 3 || gy === 12) && gx >= 3 && gx <= 12) {
        return mixRgb(base, MARIO_HIGHLIGHT, 0.24);
      }
      return base;
    });

  const faces: CubeTextureFaces = {
    front: makeSide(),
    back: makeSide(),
    left: makeSide(),
    right: makeSide(),
    top: makePlate(false),
    bottom: makePlate(true),
  };
  marioQuestionBlockFaceCache.set(faceSize, faces);
  return faces;
}

// ============================================================================
// 1b. Super Mario Brick Block (16x16 NES/SNES terracotta masonry)
// ============================================================================

const BRICK_HIGHLIGHT: Rgb = [238, 132, 74];
const BRICK_LIGHT: Rgb = [211, 96, 48];
const BRICK_BASE: Rgb = [182, 72, 34];
const BRICK_SHADE: Rgb = [132, 47, 22];
const BRICK_MORTAR: Rgb = [45, 19, 15];
const BRICK_MORTAR_EDGE: Rgb = [74, 32, 20];

function hashBrickPixel(gx: number, gy: number, salt: number): number {
  let h = (gx * 374761393 + gy * 668265263 + salt * 69069) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * Generates a crisp 16x16 classic brick-block tile across all 6 faces:
 * 4 staggered terracotta courses with dark 1px mortar seams, variation per brick,
 * and subtle top-left highlight shading on every brick.
 */
const marioBrickBlockFaceCache = new Map<number, CubeTextureFaces>();

export function generateMarioBrickBlockFaces(faceSize = 256): CubeTextureFaces {
  const cached = marioBrickBlockFaceCache.get(faceSize);
  if (cached) return cached;

  const makeFace = (): RgbaBuffer =>
    renderPixelGrid16(faceSize, (gx, gy) => {
      const course = Math.floor(gy / 4);
      const rowInCourse = gy % 4;
      if (rowInCourse === 3) {
        return gx % 2 === 0 ? BRICK_MORTAR : BRICK_MORTAR_EDGE;
      }
      const courseShift = course % 2 === 0 ? 0 : 4;
      const localX = (gx + 16 - courseShift) % 8;
      if (localX === 0) return BRICK_MORTAR;

      const brickCol = Math.floor((gx + 16 - courseShift) / 8);
      const brickTone = hashBrickPixel(brickCol, course, 19);
      const base = brickTone > 0.68 ? BRICK_LIGHT : BRICK_BASE;

      // Subtle top-left highlight and lower-right shade inside each 7px brick face.
      if (rowInCourse === 0) return mixRgb(base, BRICK_HIGHLIGHT, 0.46);
      if (rowInCourse === 2) return mixRgb(base, BRICK_SHADE, 0.32);
      if (localX === 1) return mixRgb(base, BRICK_HIGHLIGHT, 0.3);
      if (localX === 7) return mixRgb(base, BRICK_SHADE, 0.26);
      return base;
    });

  const faces: CubeTextureFaces = {
    top: makeFace(),
    bottom: makeFace(),
    front: makeFace(),
    back: makeFace(),
    left: makeFace(),
    right: makeFace(),
  };
  marioBrickBlockFaceCache.set(faceSize, faces);
  return faces;
}

// ============================================================================
// 2. Classic D6 Die (high-res smooth ivory with sunken beveled pips)
// ============================================================================

interface PipSpec {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

const D6_IVORY: Rgb = [242, 238, 229];
const D6_IVORY_EDGE: Rgb = [212, 206, 194];
const D6_IVORY_HIGHLIGHT: Rgb = [253, 251, 246];
const D6_INK_CHARCOAL: Rgb = [26, 28, 34];
const D6_INK_CRIMSON: Rgb = [182, 36, 44];

const D6_PIP_LAYOUT: Record<CubeFaceId, { readonly pips: readonly PipSpec[]; readonly color: Rgb }> = {
  front: {
    color: D6_INK_CRIMSON,
    pips: [{ x: 0.5, y: 0.5, r: 0.102 }],
  },
  back: {
    color: D6_INK_CHARCOAL,
    pips: [
      { x: 0.27, y: 0.24, r: 0.086 },
      { x: 0.73, y: 0.24, r: 0.086 },
      { x: 0.27, y: 0.5, r: 0.086 },
      { x: 0.73, y: 0.5, r: 0.086 },
      { x: 0.27, y: 0.76, r: 0.086 },
      { x: 0.73, y: 0.76, r: 0.086 },
    ],
  },
  top: {
    color: D6_INK_CHARCOAL,
    pips: [
      { x: 0.27, y: 0.27, r: 0.086 },
      { x: 0.73, y: 0.73, r: 0.086 },
    ],
  },
  bottom: {
    color: D6_INK_CHARCOAL,
    pips: [
      { x: 0.27, y: 0.27, r: 0.086 },
      { x: 0.73, y: 0.27, r: 0.086 },
      { x: 0.5, y: 0.5, r: 0.086 },
      { x: 0.27, y: 0.73, r: 0.086 },
      { x: 0.73, y: 0.73, r: 0.086 },
    ],
  },
  right: {
    color: D6_INK_CHARCOAL,
    pips: [
      { x: 0.27, y: 0.27, r: 0.086 },
      { x: 0.5, y: 0.5, r: 0.086 },
      { x: 0.73, y: 0.73, r: 0.086 },
    ],
  },
  left: {
    color: D6_INK_CHARCOAL,
    pips: [
      { x: 0.27, y: 0.27, r: 0.086 },
      { x: 0.73, y: 0.27, r: 0.086 },
      { x: 0.27, y: 0.73, r: 0.086 },
      { x: 0.73, y: 0.73, r: 0.086 },
    ],
  },
};

/**
 * Generates a crisp warm-ivory Classic D6 Die where opposing faces sum to 7:
 * front=1, back=6, top=2, bottom=5, right=3, left=4.
 */
export function generateClassicD6DieFaces(faceSize = 256): CubeTextureFaces {
  const faces = {} as CubeTextureFaces;
  const aa = 1.35 / Math.max(16, faceSize);

  for (const faceId of ['top', 'bottom', 'front', 'back', 'left', 'right'] as const) {
    const spec = D6_PIP_LAYOUT[faceId];
    const data = new Uint8ClampedArray(faceSize * faceSize * 4);

    for (let row = 0; row < faceSize; row++) {
      const py = (row + 0.5) / faceSize;
      for (let col = 0; col < faceSize; col++) {
        const px = (col + 0.5) / faceSize;

        // Subtle rounded die edge shading
        const edgeDist = Math.min(px, 1 - px, py, 1 - py);
        const cornerDist = Math.hypot(
          Math.max(0, 0.14 - Math.min(px, 1 - px)),
          Math.max(0, 0.14 - Math.min(py, 1 - py)),
        );
        const rimFactor =
          Math.max(0, 1 - edgeDist / 0.075) * 0.55 + Math.min(1, cornerDist / 0.14) * 0.35;
        let rgb = mixRgb(D6_IVORY, D6_IVORY_EDGE, Math.min(0.85, rimFactor));

        // Sunken circular pips with anti-aliased bevel + inner depth
        for (const pip of spec.pips) {
          const dx = px - pip.x;
          const dy = py - pip.y;
          const dist = Math.hypot(dx, dy);

          // Subtle lower-right rim catchlight outside the sunken bowl
          if (dist >= pip.r - aa && dist <= pip.r + 0.014) {
            const lightBias = Math.max(0, (dx + dy) / (Math.SQRT2 * Math.max(1e-4, dist)));
            if (lightBias > 0) {
              const rimAlpha = (1 - Math.abs(dist - (pip.r + 0.005)) / 0.01) * lightBias * 0.65;
              if (rimAlpha > 0) rgb = mixRgb(rgb, D6_IVORY_HIGHLIGHT, rimAlpha);
            }
          }

          if (dist < pip.r + aa) {
            const coverage = Math.max(0, Math.min(1, (pip.r + aa * 0.5 - dist) / aa));
            // Upper-left interior shadow inside sunken pit
            const depthShade =
              dx + dy < 0 ? 0.72 + 0.28 * (1 - Math.min(1, -(dx + dy) / (pip.r * 1.4))) : 1.0;
            const shadedInk: Rgb = [
              clampByte(spec.color[0] * depthShade),
              clampByte(spec.color[1] * depthShade),
              clampByte(spec.color[2] * depthShade),
            ];
            rgb = mixRgb(rgb, shadedInk, coverage);
          }
        }

        const idx = (row * faceSize + col) * 4;
        data[idx] = rgb[0];
        data[idx + 1] = rgb[1];
        data[idx + 2] = rgb[2];
        data[idx + 3] = 255;
      }
    }

    faces[faceId] = { width: faceSize, height: faceSize, data };
  }

  return faces;
}

// ============================================================================
// 3. Procedural Crafting Table Fallback (16x16 pixel art)
// ============================================================================

const WOOD_LIGHT: Rgb = [194, 152, 94];
const WOOD_MID: Rgb = [168, 125, 72];
const WOOD_DARK: Rgb = [132, 94, 48];
const WOOD_SEAM: Rgb = [94, 62, 28];
const GRID_DARK: Rgb = [74, 44, 20];
const GRID_CELL_A: Rgb = [182, 134, 78];
const GRID_CELL_B: Rgb = [166, 118, 66];
const IRON_BRIGHT: Rgb = [204, 212, 222];
const IRON_MID: Rgb = [134, 142, 152];
const IRON_DARK: Rgb = [72, 78, 86];
const HANDLE_WOOD: Rgb = [104, 64, 30];

function hash16(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 53.3) * 43758.5453123;
  return n - Math.floor(n);
}

function samplePlankPixel(gx: number, gy: number, seed: number): Rgb {
  const plankRow = Math.floor(gy / 4);
  const localY = gy % 4;
  if (localY === 3) return WOOD_SEAM;
  const jointX = (plankRow * 5 + 4) % 16;
  if (gx === jointX) return WOOD_SEAM;
  const grain = hash16(gx, gy, seed);
  if (localY === 0 && grain > 0.35) return WOOD_LIGHT;
  if (grain > 0.72) return WOOD_DARK;
  return WOOD_MID;
}

/**
 * Generates an instant 16x16 procedural Crafting Table pixel-art fallback:
 * - top: 3x3 crafting grid framed in warm oak
 * - front & right: wood planks with saw + hammer tool rack
 * - left, back, bottom: oak plank paneling
 */
export function generateProceduralCraftingTableFaces(faceSize = 256): CubeTextureFaces {
  const makeTop = (): RgbaBuffer =>
    renderPixelGrid16(faceSize, (gx, gy) => {
      if (gx === 0 || gy === 0) return WOOD_LIGHT;
      if (gx === 15 || gy === 15) return WOOD_DARK;
      const isGridX = gx === 1 || gx === 5 || gx === 10 || gx === 14;
      const isGridY = gy === 1 || gy === 5 || gy === 10 || gy === 14;
      if (isGridX || isGridY) return GRID_DARK;
      const cellIdx = (gx > 5 ? 1 : 0) + (gx > 10 ? 1 : 0) + ((gy > 5 ? 1 : 0) + (gy > 10 ? 1 : 0));
      const base = (cellIdx & 1) === 0 ? GRID_CELL_A : GRID_CELL_B;
      return hash16(gx, gy, 11) > 0.74 ? mixRgb(base, WOOD_LIGHT, 0.35) : base;
    });

  const makeToolSide = (seed: number, flipToolOrder: boolean): RgbaBuffer =>
    renderPixelGrid16(faceSize, (gx, gy) => {
      const tx = flipToolOrder ? 15 - gx : gx;

      // Top table lip + under-lip shadow
      if (gy === 0) return WOOD_LIGHT;
      if (gy === 1) return WOOD_MID;
      if (gy === 2) return GRID_DARK;
      if (gy === 15) return WOOD_SEAM;

      // Hanging Saw (cols 2..4, rows 4..12)
      if (tx >= 2 && tx <= 4 && gy >= 4 && gy <= 5) return HANDLE_WOOD;
      if (tx === 3 && gy >= 6 && gy <= 12) return IRON_BRIGHT;
      if (tx === 4 && gy >= 6 && gy <= 11) {
        return (gy & 1) === 0 ? IRON_MID : IRON_DARK;
      }

      // Hanging Hammer (head rows 5..6 cols 9..13, handle col 11 rows 7..12)
      if (gy === 5 && tx >= 9 && tx <= 13) return tx === 9 || tx === 13 ? IRON_DARK : IRON_BRIGHT;
      if (gy === 6 && tx >= 9 && tx <= 13) return IRON_MID;
      if (tx === 11 && gy >= 7 && gy <= 12) return HANDLE_WOOD;

      // Dark wood trim frame around side panel
      if (gx === 0 || gx === 15) return WOOD_DARK;
      if (gx === 1 || gx === 14) return WOOD_SEAM;
      if (gy === 14) return WOOD_DARK;

      return samplePlankPixel(gx, gy, seed);
    });

  const makePlainSide = (seed: number): RgbaBuffer =>
    renderPixelGrid16(faceSize, (gx, gy) => {
      if (gy === 0) return WOOD_LIGHT;
      if (gy === 1) return WOOD_MID;
      if (gy === 2) return GRID_DARK;
      if (gy === 15) return WOOD_SEAM;
      if (gx === 0 || gx === 15) return WOOD_DARK;
      if (gx === 1 || gx === 14) return WOOD_SEAM;
      // Vertical shelf partition at center
      if (gx === 7 && gy >= 3 && gy <= 14) return WOOD_SEAM;
      return samplePlankPixel(gx, gy, seed);
    });

  const makeBottom = (): RgbaBuffer =>
    renderPixelGrid16(faceSize, (gx, gy) => samplePlankPixel(gx, gy, 42));

  return {
    top: makeTop(),
    bottom: makeBottom(),
    front: makeToolSide(17, false),
    right: makeToolSide(23, true),
    left: makePlainSide(31),
    back: makePlainSide(37),
  };
}
