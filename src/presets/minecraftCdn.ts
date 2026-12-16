import type { CubeTextureFaces } from '../baker/samplers.ts';
import type { CubeFaceId, RgbaBuffer } from '../origami/index.ts';
import {
  AssetFetchError,
  clearAssetMemoryCache,
  clearPersistentAssetCache,
  fetchCachedBinary,
  fetchCachedJson,
} from './assetCache.ts';

export type MinecraftVersion = '1.21.4' | '1.12.2' | '1.8.9';

export const MINECRAFT_VERSIONS: ReadonlyArray<{
  readonly id: MinecraftVersion;
  readonly label: string;
  readonly subtitle?: string;
}> = [
  { id: '1.21.4', label: '1.21.4' },
  { id: '1.12.2', label: '1.12.2', subtitle: 'Classic' },
  { id: '1.8.9', label: '1.8.9', subtitle: 'Legacy' },
];

export type MinecraftDirection = 'up' | 'down' | 'north' | 'south' | 'east' | 'west';

export const MINECRAFT_DIRECTIONS: readonly MinecraftDirection[] = [
  'up',
  'down',
  'north',
  'south',
  'east',
  'west',
];

/**
 * Maps Minecraft block directions onto PhotoBomb3D CubeFaceIds using a strict
 * det = +1 right-handed 180-deg Y rotation so Minecraft's hero `north` (-Z)
 * face lands directly on PhotoBomb3D's `front` (+Z) face.
 */
export const MINECRAFT_TO_PHOTOBOMB_FACE: Record<MinecraftDirection, CubeFaceId> = {
  north: 'front',
  south: 'back',
  east: 'left',
  west: 'right',
  up: 'top',
  down: 'bottom',
};

/** Classic Minecraft Plains Grass/Foliage biome tint (#7CBD6B) */
export const PLAINS_BIOME_TINT: readonly [number, number, number] = [124, 189, 107];
export const SLIME_BACKING_RGB: readonly [number, number, number] = [88, 168, 68];
export const HONEY_BACKING_RGB: readonly [number, number, number] = [218, 148, 42];
export const LEAVES_BACKING_RGB: readonly [number, number, number] = [28, 52, 22];
export const CHERRY_LEAVES_BACKING_RGB: readonly [number, number, number] = [66, 36, 52];
export const GENERIC_TRANSLUCENT_BACKING_RGB: readonly [number, number, number] = [230, 238, 246];

export interface MinecraftModelFaceElement {
  readonly uv?: readonly [number, number, number, number];
  readonly texture: string;
  readonly rotation?: number;
  readonly tintindex?: number;
  readonly cullface?: string;
}

export interface MinecraftModelElement {
  readonly from?: readonly [number, number, number];
  readonly to?: readonly [number, number, number];
  readonly faces?: Partial<Record<MinecraftDirection, MinecraftModelFaceElement>>;
}

export interface MinecraftBlockModel {
  readonly parent?: string;
  readonly textures?: Readonly<Record<string, string>>;
  readonly elements?: readonly MinecraftModelElement[];
}

export interface ResolvedFaceLayer {
  readonly texture: string;
  readonly tintColor: readonly [number, number, number] | null;
  readonly tintindex?: number;
  readonly uv?: readonly [number, number, number, number];
  readonly rotation: number;
}

export interface ResolvedModelFaces {
  readonly modelId: string;
  readonly minecraftFaces: Record<MinecraftDirection, readonly ResolvedFaceLayer[]>;
  readonly cubeFaces: Record<CubeFaceId, readonly ResolvedFaceLayer[]>;
  readonly textures: Readonly<Record<string, string>>;
  readonly translucentBacking: readonly [number, number, number];
}

export interface ResolveModelOptions {
  readonly biomeTint?: readonly [number, number, number];
  readonly translucentBacking?: readonly [number, number, number];
}

export type GetModelFn = (
  modelId: string,
) => Promise<MinecraftBlockModel | null | undefined> | MinecraftBlockModel | null | undefined;

export interface FeaturedMinecraftBlock {
  readonly key: string;
  readonly name: string;
  readonly minVersion: MinecraftVersion;
  readonly models: Record<MinecraftVersion, string | null>;
  readonly previewTextures: Record<MinecraftVersion, string | null>;
}

export interface MinecraftBlockCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly previewTexture: string | null;
  readonly version: MinecraftVersion;
}

export function getMinecraftCdnBase(version: MinecraftVersion): string {
  return `https://cdn.jsdelivr.net/gh/InventivetalentDev/minecraft-assets@${version}/assets/minecraft`;
}

export function normalizeModelId(raw: string): string {
  return raw
    .trim()
    .replace(/^minecraft:/, '')
    .replace(/^models\/block\//, '')
    .replace(/^block\//, '')
    .replace(/\.json$/i, '');
}

export function normalizeTexturePath(raw: string): string {
  return raw
    .trim()
    .replace(/^minecraft:/, '')
    .replace(/^textures\//, '')
    .replace(/^(?:blocks|block)\//, '')
    .replace(/\.png$/i, '');
}

export function getMinecraftModelUrl(modelId: string, version: MinecraftVersion): string {
  return `${getMinecraftCdnBase(version)}/models/block/${normalizeModelId(modelId)}.json`;
}

export function getMinecraftTexturePreviewUrl(
  texturePath: string,
  version: MinecraftVersion,
): string {
  const clean = normalizeTexturePath(texturePath);
  const folder = version === '1.21.4' ? 'block' : 'blocks';
  return `${getMinecraftCdnBase(version)}/textures/${folder}/${clean}.png`;
}

const GRAYSCALE_BIOME_TINT_TEXTURES = new Set([
  'grass_block_top',
  'grass_top',
  'grass_block_side_overlay',
  'grass_side_overlay',
  'oak_leaves',
  'spruce_leaves',
  'birch_leaves',
  'jungle_leaves',
  'acacia_leaves',
  'dark_oak_leaves',
  'mangrove_leaves',
  'leaves_oak',
  'leaves_spruce',
  'leaves_birch',
  'leaves_jungle',
  'leaves_acacia',
  'leaves_big_oak',
]);

const NON_BIOME_TINT_LEAVES = new Set([
  'cherry_leaves',
  'azalea_leaves',
  'flowering_azalea_leaves',
  'pale_oak_leaves',
]);

export function shouldApplyBiomeTint(textureName: string, tintindex?: number): boolean {
  const clean = normalizeTexturePath(textureName);
  if (NON_BIOME_TINT_LEAVES.has(clean)) return false;
  if (typeof tintindex === 'number' && tintindex >= 0) return true;
  return GRAYSCALE_BIOME_TINT_TEXTURES.has(clean);
}

export function getThematicBackingColor(
  blockId: string,
  explicit?: readonly [number, number, number],
): readonly [number, number, number] {
  if (explicit) return explicit;
  const lower = blockId.toLowerCase();
  if (lower.includes('slime')) return SLIME_BACKING_RGB;
  if (lower.includes('honey')) return HONEY_BACKING_RGB;
  if (lower.includes('cherry_leaves')) return CHERRY_LEAVES_BACKING_RGB;
  if (lower.includes('leaves')) return LEAVES_BACKING_RGB;
  return GENERIC_TRANSLUCENT_BACKING_RGB;
}

/**
 * Standard Minecraft structural parent fallbacks used ONLY when getModelFn returns null
 * for a parent reference (for example, offline unit tests or legacy model graphs).
 */
const BUILTIN_PARENT_MODELS: Readonly<Record<string, MinecraftBlockModel>> = {
  block: {},
  cube: {
    elements: [
      {
        from: [0, 0, 0],
        to: [16, 16, 16],
        faces: {
          down: { texture: '#down' },
          up: { texture: '#up' },
          north: { texture: '#north' },
          south: { texture: '#south' },
          west: { texture: '#west' },
          east: { texture: '#east' },
        },
      },
    ],
  },
  cube_all: {
    parent: 'block/cube',
    textures: {
      particle: '#all',
      down: '#all',
      up: '#all',
      north: '#all',
      south: '#all',
      east: '#all',
      west: '#all',
    },
  },
  cube_mirrored: {
    elements: [
      {
        from: [0, 0, 0],
        to: [16, 16, 16],
        faces: {
          down: { uv: [16, 0, 0, 16], texture: '#down' },
          up: { uv: [16, 0, 0, 16], texture: '#up' },
          north: { uv: [16, 0, 0, 16], texture: '#north' },
          south: { uv: [16, 0, 0, 16], texture: '#south' },
          west: { uv: [16, 0, 0, 16], texture: '#west' },
          east: { uv: [16, 0, 0, 16], texture: '#east' },
        },
      },
    ],
  },
  cube_mirrored_all: {
    parent: 'block/cube_mirrored',
    textures: {
      particle: '#all',
      down: '#all',
      up: '#all',
      north: '#all',
      south: '#all',
      east: '#all',
      west: '#all',
    },
  },
  cube_column: {
    parent: 'block/cube',
    textures: {
      particle: '#side',
      down: '#end',
      up: '#end',
      north: '#side',
      south: '#side',
      east: '#side',
      west: '#side',
    },
  },
  cube_column_horizontal: {
    parent: 'block/cube',
    textures: {
      particle: '#side',
      down: '#end',
      up: '#end',
      north: '#side',
      south: '#side',
      east: '#side',
      west: '#side',
    },
  },
  cube_bottom_top: {
    parent: 'block/cube',
    textures: {
      particle: '#side',
      down: '#bottom',
      up: '#top',
      north: '#side',
      south: '#side',
      east: '#side',
      west: '#side',
    },
  },
  cube_top: {
    parent: 'block/cube',
    textures: {
      particle: '#side',
      down: '#side',
      up: '#top',
      north: '#side',
      south: '#side',
      east: '#side',
      west: '#side',
    },
  },
  cube_directional: {
    elements: [
      {
        from: [0, 0, 0],
        to: [16, 16, 16],
        faces: {
          down: { texture: '#down', rotation: 180 },
          up: { texture: '#up' },
          north: { texture: '#north' },
          south: { texture: '#south' },
          west: { texture: '#west', rotation: 270 },
          east: { texture: '#east', rotation: 90 },
        },
      },
    ],
  },
  orientable_with_bottom: {
    parent: 'block/cube',
    textures: {
      particle: '#front',
      down: '#bottom',
      up: '#top',
      north: '#front',
      east: '#side',
      south: '#side',
      west: '#side',
    },
  },
  orientable: {
    parent: 'block/orientable_with_bottom',
    textures: {
      bottom: '#top',
    },
  },
  orientable_vertical: {
    parent: 'block/cube',
    textures: {
      particle: '#side',
      down: '#side',
      up: '#front',
      north: '#side',
      east: '#side',
      south: '#side',
      west: '#side',
    },
  },
  template_command_block: {
    parent: 'block/cube_directional',
    textures: {
      particle: '#back',
      down: '#side',
      up: '#side',
      north: '#front',
      east: '#side',
      south: '#back',
      west: '#side',
    },
  },
  template_glazed_terracotta: {
    parent: 'block/cube',
    textures: {
      particle: '#pattern',
      down: '#pattern',
      up: '#pattern',
      north: '#pattern',
      south: '#pattern',
      east: '#pattern',
      west: '#pattern',
    },
  },
  template_single_face: {
    elements: [
      {
        from: [0, 0, 0],
        to: [16, 16, 0],
        faces: {
          north: { texture: '#texture' },
        },
      },
    ],
  },
  leaves: {
    elements: [
      {
        from: [0, 0, 0],
        to: [16, 16, 16],
        faces: {
          down: { uv: [0, 0, 16, 16], texture: '#all', tintindex: 0 },
          up: { uv: [0, 0, 16, 16], texture: '#all', tintindex: 0 },
          north: { uv: [0, 0, 16, 16], texture: '#all', tintindex: 0 },
          south: { uv: [0, 0, 16, 16], texture: '#all', tintindex: 0 },
          west: { uv: [0, 0, 16, 16], texture: '#all', tintindex: 0 },
          east: { uv: [0, 0, 16, 16], texture: '#all', tintindex: 0 },
        },
      },
    ],
  },
  template_piston: {
    elements: [
      {
        from: [0, 0, 0],
        to: [16, 16, 16],
        faces: {
          down: { texture: '#side', rotation: 180 },
          up: { texture: '#side' },
          north: { texture: '#platform' },
          south: { texture: '#bottom' },
          west: { texture: '#side', rotation: 270 },
          east: { texture: '#side', rotation: 90 },
        },
      },
    ],
  },
  piston: {
    parent: 'block/template_piston',
  },
  grass: {
    parent: 'block/block',
    elements: [
      {
        from: [0, 0, 0],
        to: [16, 16, 16],
        faces: {
          down: { uv: [0, 0, 16, 16], texture: '#bottom' },
          up: { uv: [0, 0, 16, 16], texture: '#top', tintindex: 0 },
          north: { uv: [0, 0, 16, 16], texture: '#side' },
          south: { uv: [0, 0, 16, 16], texture: '#side' },
          west: { uv: [0, 0, 16, 16], texture: '#side' },
          east: { uv: [0, 0, 16, 16], texture: '#side' },
        },
      },
      {
        from: [0, 0, 0],
        to: [16, 16, 16],
        faces: {
          north: { uv: [0, 0, 16, 16], texture: '#overlay', tintindex: 0 },
          south: { uv: [0, 0, 16, 16], texture: '#overlay', tintindex: 0 },
          west: { uv: [0, 0, 16, 16], texture: '#overlay', tintindex: 0 },
          east: { uv: [0, 0, 16, 16], texture: '#overlay', tintindex: 0 },
        },
      },
    ],
  },
};

/** Resolves `#var` aliases recursively while preventing infinite cycles */
export function resolveTextureVariable(
  raw: string | undefined,
  textures: Readonly<Record<string, string>>,
): string | null {
  if (!raw) return null;
  let current = raw.trim();
  const visited = new Set<string>();
  while (current.startsWith('#')) {
    const key = current.slice(1);
    if (!key || visited.has(key)) return null;
    visited.add(key);
    const next = textures[key];
    if (!next) return null;
    current = next.trim();
  }
  if (!current || current.startsWith('#')) return null;
  return normalizeTexturePath(current);
}

function isFullCubeElement(el: MinecraftModelElement): boolean {
  if (!el.from || !el.to) return false;
  return (
    el.from[0] === 0 &&
    el.from[1] === 0 &&
    el.from[2] === 0 &&
    el.to[0] === 16 &&
    el.to[1] === 16 &&
    el.to[2] === 16
  );
}

function normalizeRotationDeg(deg?: number): number {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return 0;
  return ((Math.round(deg) % 360) + 360) % 360;
}

const DIRECTION_FALLBACK_KEYS: Record<MinecraftDirection, readonly string[]> = {
  up: ['up', 'top', 'end', 'all', 'texture', 'pattern', 'side', 'particle'],
  down: ['down', 'bottom', 'end', 'top', 'all', 'texture', 'pattern', 'side', 'particle'],
  north: ['north', 'front', 'side', 'all', 'texture', 'pattern', 'particle'],
  south: ['south', 'back', 'side', 'all', 'texture', 'pattern', 'north', 'particle'],
  east: ['east', 'side', 'all', 'texture', 'pattern', 'front', 'north', 'particle'],
  west: ['west', 'side', 'all', 'texture', 'pattern', 'front', 'north', 'particle'],
};

/**
 * Pure Minecraft block model inheritance & `#key` variable resolver.
 * Walks `parent` chains, merges child `textures` over parent `textures`,
 * tracks `elements` from the nearest defining model, resolves biome tint & overlays,
 * and maps directions onto PhotoBomb3D `CubeFaceId`.
 */
export async function resolveModelTextures(
  blockId: string,
  getModelFn: GetModelFn,
  options?: ResolveModelOptions,
): Promise<ResolvedModelFaces> {
  const rootId = normalizeModelId(blockId);
  const biomeTint = options?.biomeTint ?? PLAINS_BIOME_TINT;
  const backing = getThematicBackingColor(rootId, options?.translucentBacking);

  const chain: MinecraftBlockModel[] = [];
  const visitedModels = new Set<string>();
  let cursorId = rootId;

  while (cursorId && !visitedModels.has(cursorId) && chain.length < 24) {
    visitedModels.add(cursorId);
    let model = await getModelFn(cursorId);
    if (!model && chain.length > 0) {
      model = BUILTIN_PARENT_MODELS[cursorId] ?? null;
    }
    if (!model) {
      if (chain.length === 0) {
        throw new Error(`Unable to resolve Minecraft block model "${rootId}"`);
      }
      break;
    }
    chain.push(model);
    cursorId = model.parent ? normalizeModelId(model.parent) : '';
  }

  // Merge textures from ancestor -> descendant so child declarations override parent
  const mergedTextures: Record<string, string> = {};
  for (let i = chain.length - 1; i >= 0; i--) {
    const texMap = chain[i]!.textures;
    if (texMap) {
      for (const [k, v] of Object.entries(texMap)) {
        mergedTextures[k] = v;
      }
    }
  }

  // Track elements from nearest model in chain defining non-empty elements
  let nearestElements: readonly MinecraftModelElement[] | undefined;
  for (const model of chain) {
    if (model.elements && model.elements.length > 0) {
      nearestElements = model.elements;
      break;
    }
  }

  const minecraftFaces: Record<MinecraftDirection, ResolvedFaceLayer[]> = {
    up: [],
    down: [],
    north: [],
    south: [],
    east: [],
    west: [],
  };

  if (nearestElements && nearestElements.length > 0) {
    const fullCubeEls = nearestElements.filter(isFullCubeElement);
    const activeElements = fullCubeEls.length > 0 ? fullCubeEls : nearestElements;

    for (const el of activeElements) {
      if (!el.faces) continue;
      for (const dir of MINECRAFT_DIRECTIONS) {
        const faceDef = el.faces[dir];
        if (!faceDef) continue;
        const texture = resolveTextureVariable(faceDef.texture, mergedTextures);
        if (!texture) continue;

        const existing = minecraftFaces[dir];
        const duplicateBase = existing.some((layer) => layer.texture === texture);
        if (duplicateBase) continue;

        const tintColor = shouldApplyBiomeTint(texture, faceDef.tintindex) ? biomeTint : null;
        existing.push({
          texture,
          tintColor,
          tintindex: faceDef.tintindex,
          uv: faceDef.uv,
          rotation: normalizeRotationDeg(faceDef.rotation),
        });
      }
    }
  }

  // Fill any missing cube directions from merged texture keys / standard aliases
  for (const dir of MINECRAFT_DIRECTIONS) {
    if (minecraftFaces[dir].length > 0) continue;
    let resolvedTex: string | null = null;
    for (const candidateKey of DIRECTION_FALLBACK_KEYS[dir]) {
      const candidateRaw = mergedTextures[candidateKey];
      if (!candidateRaw) continue;
      const attempt = candidateRaw.startsWith('#')
        ? resolveTextureVariable(candidateRaw, mergedTextures)
        : normalizeTexturePath(candidateRaw);
      if (attempt) {
        resolvedTex = attempt;
        break;
      }
    }
    if (resolvedTex) {
      const tintColor = shouldApplyBiomeTint(resolvedTex) ? biomeTint : null;
      minecraftFaces[dir].push({
        texture: resolvedTex,
        tintColor,
        rotation: 0,
      });
    }
  }

  // Ensure grass-style overlay applies on horizontal sides if present in textures map without elements
  if (
    mergedTextures.overlay &&
    (rootId.includes('grass') || mergedTextures.overlay.includes('grass'))
  ) {
    const overlayTex = resolveTextureVariable(mergedTextures.overlay, mergedTextures);
    if (overlayTex) {
      for (const dir of ['north', 'south', 'east', 'west'] as const) {
        const list = minecraftFaces[dir];
        if (list.length > 0 && !list.some((l) => l.texture === overlayTex)) {
          list.push({
            texture: overlayTex,
            tintColor: biomeTint,
            tintindex: 0,
            rotation: 0,
          });
        }
      }
    }
  }

  // Map Minecraft directions -> PhotoBomb3D CubeFaceIds (applying 180° Y alignment on top/bottom)
  const cubeFaces = {} as Record<CubeFaceId, ResolvedFaceLayer[]>;
  for (const dir of MINECRAFT_DIRECTIONS) {
    const targetFace = MINECRAFT_TO_PHOTOBOMB_FACE[dir];
    const poleAlignDeg = dir === 'up' || dir === 'down' ? 180 : 0;
    cubeFaces[targetFace] = minecraftFaces[dir].map((layer) => ({
      ...layer,
      rotation: (layer.rotation + poleAlignDeg) % 360,
    }));
  }

  return {
    modelId: rootId,
    minecraftFaces,
    cubeFaces,
    textures: mergedTextures,
    translucentBacking: backing,
  };
}

// ============================================================================
// Pure Pixel Processing & Compositing (Node + Browser compatible)
// ============================================================================

/** Crops a vertical animation strip texture (e.g. 16x64 sea_lantern) to its first square frame */
export function normalizeMinecraftTextureFrame(buf: RgbaBuffer): RgbaBuffer {
  if (buf.height <= buf.width || buf.width <= 0 || buf.height % buf.width !== 0) {
    return buf;
  }
  const size = buf.width;
  const data = new Uint8ClampedArray(size * size * 4);
  data.set(buf.data.subarray(0, size * size * 4));
  return { width: size, height: size, data };
}

function sampleLayerPixel(
  src: RgbaBuffer,
  outCol: number,
  outRow: number,
  faceSize: number,
  layer: ResolvedFaceLayer,
): [number, number, number, number] {
  const uNorm = (outCol + 0.5) / faceSize;
  const vNorm = (outRow + 0.5) / faceSize;

  // Apply inverse clockwise rotation in 2D face coordinates
  let ru = uNorm;
  let rv = vNorm;
  const rot = normalizeRotationDeg(layer.rotation);
  if (rot === 90) {
    ru = vNorm;
    rv = 1 - uNorm;
  } else if (rot === 180) {
    ru = 1 - uNorm;
    rv = 1 - vNorm;
  } else if (rot === 270) {
    ru = 1 - vNorm;
    rv = uNorm;
  }

  // Map normalized [0, 1]^2 into Minecraft's [u0, v0, u1, v1] / 16 UV sub-rect
  const uv = layer.uv ?? [0, 0, 16, 16];
  const sxNorm = (uv[0] + ru * (uv[2] - uv[0])) / 16;
  const syNorm = (uv[1] + rv * (uv[3] - uv[1])) / 16;

  const px = Math.max(0, Math.min(src.width - 1, Math.floor(sxNorm * src.width)));
  const py = Math.max(0, Math.min(src.height - 1, Math.floor(syNorm * src.height)));
  const idx = (py * src.width + px) * 4;
  let r = src.data[idx]!;
  let g = src.data[idx + 1]!;
  let b = src.data[idx + 2]!;
  const a = src.data[idx + 3]!;

  if (layer.tintColor) {
    r = Math.round((r * layer.tintColor[0]) / 255);
    g = Math.round((g * layer.tintColor[1]) / 255);
    b = Math.round((b * layer.tintColor[2]) / 255);
  }
  return [r, g, b, a];
}

/**
 * Composites 1 or more resolved layers (e.g., grass side + tinted overlay,
 * or translucent slime/ice over thematic opaque backing) into an opaque RGBA face.
 */
export function compositeResolvedFaceTexture(
  layers: readonly ResolvedFaceLayer[],
  textureBuffers: Readonly<Record<string, RgbaBuffer>>,
  faceSize: number,
  translucentBacking: readonly [number, number, number],
): RgbaBuffer {
  const out = new Uint8ClampedArray(faceSize * faceSize * 4);
  if (layers.length === 0) {
    for (let i = 0; i < faceSize * faceSize; i++) {
      const idx = i * 4;
      out[idx] = translucentBacking[0];
      out[idx + 1] = translucentBacking[1];
      out[idx + 2] = translucentBacking[2];
      out[idx + 3] = 255;
    }
    return { width: faceSize, height: faceSize, data: out };
  }

  const normalizedFrames = layers.map((l) => {
    const raw = textureBuffers[l.texture];
    return raw ? normalizeMinecraftTextureFrame(raw) : null;
  });

  for (let row = 0; row < faceSize; row++) {
    for (let col = 0; col < faceSize; col++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let li = 0; li < layers.length; li++) {
        const frame = normalizedFrames[li];
        if (!frame) continue;
        const [sr, sg, sb, sa] = sampleLayerPixel(frame, col, row, faceSize, layers[li]!);
        const a = sa / 255;
        if (li === 0) {
          accR = sr;
          accG = sg;
          accB = sb;
          accA = a;
        } else if (a > 0) {
          accR = sr * a + accR * (1 - a);
          accG = sg * a + accG * (1 - a);
          accB = sb * a + accB * (1 - a);
          accA = Math.min(1, accA + a * (1 - accA));
        }
      }

      // Composite any remaining transparency over opaque thematic backing for clean paper prints
      if (accA < 0.999) {
        accR = accR * accA + translucentBacking[0] * (1 - accA);
        accG = accG * accA + translucentBacking[1] * (1 - accA);
        accB = accB * accA + translucentBacking[2] * (1 - accA);
      }

      const idx = (row * faceSize + col) * 4;
      out[idx] = Math.max(0, Math.min(255, Math.round(accR)));
      out[idx + 1] = Math.max(0, Math.min(255, Math.round(accG)));
      out[idx + 2] = Math.max(0, Math.min(255, Math.round(accB)));
      out[idx + 3] = 255;
    }
  }

  return { width: faceSize, height: faceSize, data: out };
}

// ============================================================================
// Featured Blocks & Curated / Dynamic Catalog
// ============================================================================

export const FEATURED_MINECRAFT_BLOCKS: readonly FeaturedMinecraftBlock[] = [
  {
    key: 'crafting_table',
    name: 'Crafting Table',
    minVersion: '1.8.9',
    models: {
      '1.21.4': 'crafting_table',
      '1.12.2': 'crafting_table',
      '1.8.9': 'crafting_table',
    },
    previewTextures: {
      '1.21.4': 'crafting_table_front',
      '1.12.2': 'crafting_table_front',
      '1.8.9': 'crafting_table_front',
    },
  },
  {
    key: 'furnace',
    name: 'Furnace (Unlit)',
    minVersion: '1.8.9',
    models: {
      '1.21.4': 'furnace',
      '1.12.2': 'furnace',
      '1.8.9': 'furnace',
    },
    previewTextures: {
      '1.21.4': 'furnace_front',
      '1.12.2': 'furnace_front_off',
      '1.8.9': 'furnace_front_off',
    },
  },
  {
    key: 'furnace_on',
    name: 'Furnace (Lit)',
    minVersion: '1.8.9',
    models: {
      '1.21.4': 'furnace_on',
      '1.12.2': 'lit_furnace',
      '1.8.9': 'lit_furnace',
    },
    previewTextures: {
      '1.21.4': 'furnace_front_on',
      '1.12.2': 'furnace_front_on',
      '1.8.9': 'furnace_front_on',
    },
  },
  {
    key: 'tnt',
    name: 'TNT',
    minVersion: '1.8.9',
    models: {
      '1.21.4': 'tnt',
      '1.12.2': 'tnt',
      '1.8.9': 'tnt',
    },
    previewTextures: {
      '1.21.4': 'tnt_side',
      '1.12.2': 'tnt_side',
      '1.8.9': 'tnt_side',
    },
  },
  {
    key: 'bookshelf',
    name: 'Bookshelf',
    minVersion: '1.8.9',
    models: {
      '1.21.4': 'bookshelf',
      '1.12.2': 'bookshelf',
      '1.8.9': 'bookshelf',
    },
    previewTextures: {
      '1.21.4': 'bookshelf',
      '1.12.2': 'bookshelf',
      '1.8.9': 'bookshelf',
    },
  },
  {
    key: 'jack_o_lantern',
    name: "Jack o'Lantern",
    minVersion: '1.8.9',
    models: {
      '1.21.4': 'jack_o_lantern',
      '1.12.2': 'lit_pumpkin',
      '1.8.9': 'lit_pumpkin',
    },
    previewTextures: {
      '1.21.4': 'jack_o_lantern',
      '1.12.2': 'pumpkin_face_on',
      '1.8.9': 'pumpkin_face_on',
    },
  },
  {
    key: 'observer',
    name: 'Observer',
    minVersion: '1.12.2',
    models: {
      '1.21.4': 'observer',
      '1.12.2': 'observer',
      '1.8.9': null,
    },
    previewTextures: {
      '1.21.4': 'observer_front',
      '1.12.2': 'observer_front',
      '1.8.9': null,
    },
  },
  {
    key: 'command_block',
    name: 'Command Block',
    minVersion: '1.8.9',
    models: {
      '1.21.4': 'command_block',
      '1.12.2': 'command_block',
      '1.8.9': 'command_block',
    },
    previewTextures: {
      '1.21.4': 'command_block_front',
      '1.12.2': 'command_block_front',
      '1.8.9': 'command_block',
    },
  },
  {
    key: 'bee_nest',
    name: 'Bee Nest',
    minVersion: '1.21.4',
    models: {
      '1.21.4': 'bee_nest_honey',
      '1.12.2': null,
      '1.8.9': null,
    },
    previewTextures: {
      '1.21.4': 'bee_nest_front_honey',
      '1.12.2': null,
      '1.8.9': null,
    },
  },
  {
    key: 'enchanting_table',
    name: 'Enchanting Table',
    minVersion: '1.8.9',
    models: {
      '1.21.4': 'enchanting_table',
      '1.12.2': 'enchanting_table_base',
      '1.8.9': 'enchanting_table_base',
    },
    previewTextures: {
      '1.21.4': 'enchanting_table_top',
      '1.12.2': 'enchanting_table_top',
      '1.8.9': 'enchanting_table_top',
    },
  },
  {
    key: 'slime_block',
    name: 'Slime Block',
    minVersion: '1.8.9',
    models: {
      '1.21.4': 'slime_block',
      '1.12.2': 'slime',
      '1.8.9': 'slime',
    },
    previewTextures: {
      '1.21.4': 'slime_block',
      '1.12.2': 'slime',
      '1.8.9': 'slime',
    },
  },
  {
    key: 'diamond_ore',
    name: 'Diamond Ore',
    minVersion: '1.8.9',
    models: {
      '1.21.4': 'diamond_ore',
      '1.12.2': 'diamond_ore',
      '1.8.9': 'diamond_ore',
    },
    previewTextures: {
      '1.21.4': 'diamond_ore',
      '1.12.2': 'diamond_ore',
      '1.8.9': 'diamond_ore',
    },
  },
];

const UPPERCASE_WORDS = new Set(['tnt']);

export function formatMinecraftBlockName(id: string): string {
  const clean = normalizeModelId(id)
    .replace(/_base$/, '')
    .replace(/_normal$/, '');
  return clean
    .split('_')
    .filter(Boolean)
    .map((word) => {
      if (UPPERCASE_WORDS.has(word)) return word.toUpperCase();
      if (word === 'o') return "o'";
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ')
    .replace(/ o' /gi, " o'")
    .replace(/^Jack o' Lantern$/i, "Jack o'Lantern");
}

const ABSTRACT_OR_TEMPLATE_MODELS = new Set([
  'block',
  'cube',
  'cube_all',
  'cube_all_inner_faces',
  'cube_bottom_top',
  'cube_bottom_top_inner_faces',
  'cube_column',
  'cube_column_horizontal',
  'cube_column_mirrored',
  'cube_column_uv_locked_x',
  'cube_column_uv_locked_y',
  'cube_column_uv_locked_z',
  'cube_directional',
  'cube_mirrored',
  'cube_mirrored_all',
  'cube_north_west_mirrored',
  'cube_north_west_mirrored_all',
  'cube_top',
  'leaves',
  'orientable',
  'orientable_vertical',
  'orientable_with_bottom',
  'template_command_block',
  'template_glazed_terracotta',
  'template_piston',
  'template_single_face',
  'template_vault',
  'cross',
  'tinted_cross',
  'stem_fruit',
]);

const NON_CUBIC_ID_PATTERN =
  /^(?:beacon|conduit|vault)$|(?:^|_)spawner$|(_stage\d*|button|fence|wall|stairs|slab|door|trapdoor|carpet|pressure_plate|rail|pane|sign|banner|bed|candle|torch|^(?:soul_)?lantern(?:_hanging)?$|potted_|stem|crop|sapling|flower|coral|fan|azalea|anvil|cauldron|hopper|brewing|lectern|composter|grindstone|stonecutter|bell|campfire|chain$|end_rod|lightning_rod|amethyst|cluster|bud|dripleaf|scaffolding|ladder|vine|lichen|_slot_|inner_faces|inventory|tripwire|lever|repeater|comparator|daylight|cake|farmland|_path$|snow_height|layer|bar$|bars_|_post|_side$|_ns$|_ne$|_nw$|_se$|_sw$|_ew$|_top$|_bottom$|_cap$|_noside|_alt$|_mirrored$|_horizontal$|_vertical$|_uv_locked|_(x|y|z)$)/i;

const CUBIC_PARENTS = new Set([
  'cube',
  'cube_all',
  'cube_bottom_top',
  'cube_column',
  'cube_column_horizontal',
  'cube_directional',
  'cube_mirrored',
  'cube_mirrored_all',
  'cube_north_west_mirrored',
  'cube_north_west_mirrored_all',
  'cube_top',
  'orientable',
  'orientable_vertical',
  'orientable_with_bottom',
  'leaves',
  'template_command_block',
  'template_glazed_terracotta',
  'template_piston',
  'template_single_face',
  'template_vault',
  'piston',
  'crafter',
]);

/**
 * Determines whether a 1.21.4 `_all.json` model entry represents a concrete cubic block
 * suitable for PhotoBomb3D's 6-face cube catalog.
 */
export function isCubicCatalogModel(id: string, model: MinecraftBlockModel): boolean {
  const cleanId = normalizeModelId(id);
  if (ABSTRACT_OR_TEMPLATE_MODELS.has(cleanId)) return false;
  if (cleanId === 'glass' || cleanId.endsWith('_stained_glass')) return false;
  if (NON_CUBIC_ID_PATTERN.test(cleanId)) return false;

  const parent = model.parent ? normalizeModelId(model.parent) : '';
  const hasFullCubeElement =
    Array.isArray(model.elements) && model.elements.some(isFullCubeElement);

  if (
    CUBIC_PARENTS.has(parent) ||
    parent.startsWith('cube_') ||
    parent.startsWith('orientable') ||
    hasFullCubeElement ||
    cleanId === 'enchanting_table'
  ) {
    return true;
  }
  return false;
}

interface LegacyBlockEntry {
  readonly id: string;
  readonly name: string;
  readonly previewTexture112: string;
  readonly previewTexture189?: string;
  readonly availableIn189: boolean;
}

const LEGACY_CURATED_BLOCKS: readonly LegacyBlockEntry[] = [
  { id: 'crafting_table', name: 'Crafting Table', previewTexture112: 'crafting_table_front', availableIn189: true },
  { id: 'furnace', name: 'Furnace (Unlit)', previewTexture112: 'furnace_front_off', availableIn189: true },
  { id: 'lit_furnace', name: 'Furnace (Lit)', previewTexture112: 'furnace_front_on', availableIn189: true },
  { id: 'tnt', name: 'TNT', previewTexture112: 'tnt_side', availableIn189: true },
  { id: 'bookshelf', name: 'Bookshelf', previewTexture112: 'bookshelf', availableIn189: true },
  { id: 'lit_pumpkin', name: "Jack o'Lantern", previewTexture112: 'pumpkin_face_on', availableIn189: true },
  { id: 'pumpkin', name: 'Pumpkin', previewTexture112: 'pumpkin_face_off', availableIn189: true },
  { id: 'grass_normal', name: 'Grass Block', previewTexture112: 'grass_side', availableIn189: true },
  { id: 'observer', name: 'Observer', previewTexture112: 'observer_front', availableIn189: false },
  {
    id: 'command_block',
    name: 'Command Block',
    previewTexture112: 'command_block_front',
    previewTexture189: 'command_block',
    availableIn189: true,
  },
  {
    id: 'chain_command_block',
    name: 'Chain Command Block',
    previewTexture112: 'chain_command_block_front',
    availableIn189: false,
  },
  {
    id: 'repeating_command_block',
    name: 'Repeating Command Block',
    previewTexture112: 'repeating_command_block_front',
    availableIn189: false,
  },
  { id: 'enchanting_table_base', name: 'Enchanting Table', previewTexture112: 'enchanting_table_top', availableIn189: true },
  { id: 'slime', name: 'Slime Block', previewTexture112: 'slime', availableIn189: true },
  { id: 'oak_planks', name: 'Oak Planks', previewTexture112: 'planks_oak', availableIn189: true },
  { id: 'spruce_planks', name: 'Spruce Planks', previewTexture112: 'planks_spruce', availableIn189: true },
  { id: 'birch_planks', name: 'Birch Planks', previewTexture112: 'planks_birch', availableIn189: true },
  { id: 'jungle_planks', name: 'Jungle Planks', previewTexture112: 'planks_jungle', availableIn189: true },
  { id: 'acacia_planks', name: 'Acacia Planks', previewTexture112: 'planks_acacia', availableIn189: true },
  { id: 'dark_oak_planks', name: 'Dark Oak Planks', previewTexture112: 'planks_big_oak', availableIn189: true },
  { id: 'oak_log', name: 'Oak Log', previewTexture112: 'log_oak', availableIn189: false },
  { id: 'spruce_log', name: 'Spruce Log', previewTexture112: 'log_spruce', availableIn189: true },
  { id: 'birch_log', name: 'Birch Log', previewTexture112: 'log_birch', availableIn189: true },
  { id: 'jungle_log', name: 'Jungle Log', previewTexture112: 'log_jungle', availableIn189: true },
  { id: 'acacia_log', name: 'Acacia Log', previewTexture112: 'log_acacia', availableIn189: true },
  { id: 'dark_oak_log', name: 'Dark Oak Log', previewTexture112: 'log_big_oak', availableIn189: true },
  { id: 'oak_leaves', name: 'Oak Leaves', previewTexture112: 'leaves_oak', availableIn189: true },
  { id: 'stone', name: 'Stone', previewTexture112: 'stone', availableIn189: true },
  { id: 'cobblestone', name: 'Cobblestone', previewTexture112: 'cobblestone', availableIn189: true },
  { id: 'mossy_cobblestone', name: 'Mossy Cobblestone', previewTexture112: 'cobblestone_mossy', availableIn189: true },
  { id: 'brick', name: 'Bricks', previewTexture112: 'brick', availableIn189: true },
  { id: 'obsidian', name: 'Obsidian', previewTexture112: 'obsidian', availableIn189: true },
  { id: 'bedrock', name: 'Bedrock', previewTexture112: 'bedrock', availableIn189: true },
  { id: 'dirt', name: 'Dirt', previewTexture112: 'dirt', availableIn189: true },
  { id: 'podzol', name: 'Podzol', previewTexture112: 'dirt_podzol_side', availableIn189: true },
  { id: 'mycelium', name: 'Mycelium', previewTexture112: 'mycelium_side', availableIn189: true },
  { id: 'sand', name: 'Sand', previewTexture112: 'sand', availableIn189: true },
  { id: 'gravel', name: 'Gravel', previewTexture112: 'gravel', availableIn189: true },
  { id: 'clay', name: 'Clay', previewTexture112: 'clay', availableIn189: true },
  { id: 'hardened_clay', name: 'Terracotta', previewTexture112: 'hardened_clay', availableIn189: true },
  { id: 'snow', name: 'Snow Block', previewTexture112: 'snow', availableIn189: true },
  { id: 'ice', name: 'Ice', previewTexture112: 'ice', availableIn189: true },
  { id: 'packed_ice', name: 'Packed Ice', previewTexture112: 'ice_packed', availableIn189: true },
  { id: 'diamond_ore', name: 'Diamond Ore', previewTexture112: 'diamond_ore', availableIn189: true },
  { id: 'emerald_ore', name: 'Emerald Ore', previewTexture112: 'emerald_ore', availableIn189: true },
  { id: 'gold_ore', name: 'Gold Ore', previewTexture112: 'gold_ore', availableIn189: true },
  { id: 'iron_ore', name: 'Iron Ore', previewTexture112: 'iron_ore', availableIn189: true },
  { id: 'coal_ore', name: 'Coal Ore', previewTexture112: 'coal_ore', availableIn189: true },
  { id: 'redstone_ore', name: 'Redstone Ore', previewTexture112: 'redstone_ore', availableIn189: true },
  { id: 'lapis_ore', name: 'Lapis Lazuli Ore', previewTexture112: 'lapis_ore', availableIn189: true },
  { id: 'quartz_ore', name: 'Nether Quartz Ore', previewTexture112: 'quartz_ore', availableIn189: true },
  { id: 'diamond_block', name: 'Block of Diamond', previewTexture112: 'diamond_block', availableIn189: true },
  { id: 'emerald_block', name: 'Block of Emerald', previewTexture112: 'emerald_block', availableIn189: true },
  { id: 'gold_block', name: 'Block of Gold', previewTexture112: 'gold_block', availableIn189: true },
  { id: 'iron_block', name: 'Block of Iron', previewTexture112: 'iron_block', availableIn189: true },
  { id: 'lapis_block', name: 'Block of Lapis Lazuli', previewTexture112: 'lapis_block', availableIn189: true },
  { id: 'redstone_block', name: 'Block of Redstone', previewTexture112: 'redstone_block', availableIn189: true },
  { id: 'coal_block', name: 'Block of Coal', previewTexture112: 'coal_block', availableIn189: true },
  { id: 'lit_redstone_lamp', name: 'Redstone Lamp (Lit)', previewTexture112: 'redstone_lamp_on', availableIn189: true },
  { id: 'jukebox', name: 'Jukebox', previewTexture112: 'jukebox_side', availableIn189: true },
  { id: 'noteblock', name: 'Note Block', previewTexture112: 'noteblock', availableIn189: true },
  { id: 'dispenser', name: 'Dispenser', previewTexture112: 'dispenser_front_horizontal', availableIn189: true },
  { id: 'dropper', name: 'Dropper', previewTexture112: 'dropper_front_horizontal', availableIn189: true },
  { id: 'piston_normal', name: 'Piston', previewTexture112: 'piston_top_normal', availableIn189: true },
  { id: 'sticky_piston', name: 'Sticky Piston', previewTexture112: 'piston_top_sticky', availableIn189: true },
  { id: 'sponge', name: 'Sponge', previewTexture112: 'sponge', availableIn189: true },
  { id: 'sponge_wet', name: 'Wet Sponge', previewTexture112: 'sponge_wet', availableIn189: true },
  { id: 'melon', name: 'Melon', previewTexture112: 'melon_side', availableIn189: true },
  { id: 'hay', name: 'Hay Bale', previewTexture112: 'hay_block_side', availableIn189: true },
  { id: 'cactus', name: 'Cactus', previewTexture112: 'cactus_side', availableIn189: true },
  { id: 'sea_lantern', name: 'Sea Lantern', previewTexture112: 'sea_lantern', availableIn189: true },
  { id: 'magma', name: 'Magma Block', previewTexture112: 'magma', availableIn189: false },
  { id: 'nether_wart_block', name: 'Nether Wart Block', previewTexture112: 'nether_wart_block', availableIn189: false },
  { id: 'bone_block', name: 'Bone Block', previewTexture112: 'bone_block_side', availableIn189: false },
  { id: 'prismarine_bricks', name: 'Prismarine Bricks', previewTexture112: 'prismarine_bricks', availableIn189: true },
  { id: 'prismarine_rough', name: 'Prismarine', previewTexture112: 'prismarine_rough', availableIn189: true },
  { id: 'prismarine_dark', name: 'Dark Prismarine', previewTexture112: 'prismarine_dark', availableIn189: true },
  { id: 'glowstone', name: 'Glowstone', previewTexture112: 'glowstone', availableIn189: true },
  { id: 'netherrack', name: 'Netherrack', previewTexture112: 'netherrack', availableIn189: true },
  { id: 'nether_brick', name: 'Nether Bricks', previewTexture112: 'nether_brick', availableIn189: true },
  { id: 'soul_sand', name: 'Soul Sand', previewTexture112: 'soul_sand', availableIn189: true },
  { id: 'end_stone', name: 'End Stone', previewTexture112: 'end_stone', availableIn189: true },
  { id: 'end_bricks', name: 'End Stone Bricks', previewTexture112: 'end_bricks', availableIn189: false },
  { id: 'purpur_block', name: 'Purpur Block', previewTexture112: 'purpur_block', availableIn189: false },
  { id: 'purpur_pillar_top', name: 'Purpur Pillar', previewTexture112: 'purpur_pillar', availableIn189: false },
  { id: 'quartz_chiseled', name: 'Chiseled Quartz Block', previewTexture112: 'quartz_block_chiseled', availableIn189: true },
  { id: 'white_wool', name: 'White Wool', previewTexture112: 'wool_colored_white', availableIn189: true },
  { id: 'red_wool', name: 'Red Wool', previewTexture112: 'wool_colored_red', availableIn189: true },
];

// ============================================================================
// In-Memory Caches & Network Loaders
// ============================================================================

const modelCache = new Map<string, MinecraftBlockModel>();
const catalogCache = new Map<MinecraftVersion, MinecraftBlockCatalogEntry[]>();
const allModelsLoaded = new Set<MinecraftVersion>();
const textureBufferCache = new Map<string, RgbaBuffer>();
const modelInflight = new Map<string, Promise<MinecraftBlockModel | null>>();
const catalogInflight = new Map<MinecraftVersion, Promise<MinecraftBlockCatalogEntry[]>>();
const textureInflight = new Map<string, Promise<RgbaBuffer>>();
const warmedFeaturedVersions = new Set<MinecraftVersion>();

export function clearMinecraftCdnCache(): void {
  modelCache.clear();
  catalogCache.clear();
  allModelsLoaded.clear();
  textureBufferCache.clear();
  modelInflight.clear();
  catalogInflight.clear();
  textureInflight.clear();
  warmedFeaturedVersions.clear();
  clearAssetMemoryCache();
  void clearPersistentAssetCache();
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 12000): Promise<T> {
  try {
    return await fetchCachedJson<T>(url, timeoutMs);
  } catch (err: unknown) {
    if (err instanceof AssetFetchError) {
      throw new Error(`CDN HTTP ${err.status} for ${url}`);
    }
    throw err;
  }
}

export async function fetchMinecraftModel(
  modelId: string,
  version: MinecraftVersion,
): Promise<MinecraftBlockModel | null> {
  const cleanId = normalizeModelId(modelId);
  const cacheKey = `${version}:${cleanId}`;
  const cached = modelCache.get(cacheKey);
  if (cached) return cached;
  const inflight = modelInflight.get(cacheKey);
  if (inflight) return inflight;

  const promise = (async (): Promise<MinecraftBlockModel | null> => {
    // For 1.21.4, populate from _all.json if not yet fetched
    if (version === '1.21.4' && !allModelsLoaded.has('1.21.4')) {
      try {
        await fetchMinecraftBlockCatalog('1.21.4');
        const after = modelCache.get(cacheKey);
        if (after) return after;
      } catch {
        // Fall back to direct individual model fetch below
      }
    }

    try {
      const model = await fetchJsonWithTimeout<MinecraftBlockModel>(
        getMinecraftModelUrl(cleanId, version),
      );
      modelCache.set(cacheKey, model);
      return model;
    } catch {
      return null;
    }
  })().finally(() => {
    modelInflight.delete(cacheKey);
  });

  modelInflight.set(cacheKey, promise);
  return promise;
}

function extractPreviewTextureFromTextures(
  textures: Readonly<Record<string, string>> | undefined,
): string | null {
  if (!textures) return null;
  const order = [
    'front',
    'north',
    'all',
    'platform',
    'side',
    'texture',
    'pattern',
    'top',
    'end',
    'particle',
  ];
  for (const key of order) {
    const raw = textures[key];
    if (!raw) continue;
    const resolved = raw.startsWith('#')
      ? resolveTextureVariable(raw, textures)
      : normalizeTexturePath(raw);
    if (resolved) return resolved;
  }
  const first = Object.values(textures)[0];
  return first ? normalizeTexturePath(first) : null;
}

/**
 * Fetches and caches the cubic Minecraft block catalog for the given version.
 * - `1.21.4` parses `_all.json` once and filters cubic models.
 * - `1.12.2` / `1.8.9` returns the curated version-accurate legacy catalog.
 */
export async function fetchMinecraftBlockCatalog(
  version: MinecraftVersion,
): Promise<MinecraftBlockCatalogEntry[]> {
  const cached = catalogCache.get(version);
  if (cached) return cached;
  const inflight = catalogInflight.get(version);
  if (inflight) return inflight;

  const promise = (async (): Promise<MinecraftBlockCatalogEntry[]> => {
    if (version === '1.21.4') {
      const url = `${getMinecraftCdnBase('1.21.4')}/models/block/_all.json`;
      const allModels = await fetchJsonWithTimeout<Record<string, MinecraftBlockModel>>(
        url,
        15000,
      );
      for (const [rawId, model] of Object.entries(allModels)) {
        modelCache.set(`1.21.4:${normalizeModelId(rawId)}`, model);
      }
      allModelsLoaded.add('1.21.4');

      const entries: MinecraftBlockCatalogEntry[] = [];
      for (const [rawId, model] of Object.entries(allModels)) {
        const id = normalizeModelId(rawId);
        if (!isCubicCatalogModel(id, model)) continue;
        entries.push({
          id,
          name: formatMinecraftBlockName(id),
          previewTexture: extractPreviewTextureFromTextures(model.textures),
          version: '1.21.4',
        });
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      catalogCache.set('1.21.4', entries);
      return entries;
    }

    const entries: MinecraftBlockCatalogEntry[] = LEGACY_CURATED_BLOCKS.filter((item) =>
      version === '1.12.2' ? true : item.availableIn189,
    )
      .map((item) => ({
        id: item.id,
        name: item.name,
        previewTexture:
          version === '1.8.9' && item.previewTexture189
            ? item.previewTexture189
            : item.previewTexture112,
        version,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    catalogCache.set(version, entries);
    return entries;
  })().finally(() => {
    catalogInflight.delete(version);
  });

  catalogInflight.set(version, promise);
  return promise;
}

async function loadTextureRgbaBrowser(url: string): Promise<RgbaBuffer> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    throw new Error('DOM Image/Canvas unavailable for CDN PNG decoding');
  }
  const bytes = await fetchCachedBinary(url, 15000);
  const blob = new Blob([bytes], { type: 'image/png' });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Failed to load Minecraft texture: ${url}`));
      el.src = objectUrl;
    });
    const isAnimatedStrip =
      img.naturalWidth > 0 &&
      img.naturalHeight > img.naturalWidth &&
      img.naturalHeight % img.naturalWidth === 0;
    const frameWidth = img.naturalWidth;
    const frameHeight = isAnimatedStrip ? img.naturalWidth : img.naturalHeight;
    const canvas = document.createElement('canvas');
    canvas.width = frameWidth;
    canvas.height = frameHeight;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to acquire 2D canvas context');
      ctx.drawImage(img, 0, 0, frameWidth, frameHeight, 0, 0, frameWidth, frameHeight);
      const imageData = ctx.getImageData(0, 0, frameWidth, frameHeight);
      return {
        width: frameWidth,
        height: frameHeight,
        data: new Uint8ClampedArray(imageData.data),
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function fetchMinecraftTextureRgba(
  textureName: string,
  version: MinecraftVersion,
  loader: (url: string) => Promise<RgbaBuffer> = loadTextureRgbaBrowser,
): Promise<RgbaBuffer> {
  const clean = normalizeTexturePath(textureName);
  const key = `${version}:${clean}`;
  const cached = textureBufferCache.get(key);
  if (cached) return cached;
  const inflight = textureInflight.get(key);
  if (inflight) return inflight;

  const promise = (async () => {
    const buf = await loader(getMinecraftTexturePreviewUrl(clean, version));
    const frame = normalizeMinecraftTextureFrame(buf);
    textureBufferCache.set(key, frame);
    return frame;
  })().finally(() => {
    textureInflight.delete(key);
  });

  textureInflight.set(key, promise);
  return promise;
}

/**
 * Resolves a Minecraft block model on CDN, downloads and caches its unique textures,
 * applies biome tinting, overlay compositing, thematic translucent backing, and
 * PhotoBomb3D cube orientation, and returns 6 crisp pixel-art RGBA faces.
 */
// Common structural parents fetched speculatively in parallel for legacy versions
// (their jsDelivr trees have no bundled _all.json). In-flight dedup shares any fetch
// with the actual resolve chain so no request is issued twice.
const LEGACY_COMMON_PARENT_MODELS = [
  'block/cube',
  'block/cube_all',
  'block/cube_column',
  'block/cube_bottom_top',
  'block/orientable',
] as const;

function prefetchLegacyStructuralParents(version: MinecraftVersion): void {
  if (version === '1.21.4') return;
  void Promise.allSettled(
    LEGACY_COMMON_PARENT_MODELS.map((parentId) => fetchMinecraftModel(parentId, version)),
  );
}

export async function loadMinecraftBlockFaces(
  blockId: string,
  version: MinecraftVersion,
  faceSize = 256,
): Promise<CubeTextureFaces> {
  prefetchLegacyStructuralParents(version);
  const resolved = await resolveModelTextures(
    blockId,
    (id) => fetchMinecraftModel(id, version),
  );

  const uniqueTextures = new Set<string>();
  for (const layers of Object.values(resolved.cubeFaces)) {
    for (const layer of layers) {
      uniqueTextures.add(layer.texture);
    }
  }

  if (uniqueTextures.size === 0) {
    throw new Error(`Model "${resolved.modelId}" resolved zero cube textures`);
  }

  const textureBuffers: Record<string, RgbaBuffer> = {};
  await Promise.all(
    [...uniqueTextures].map(async (texName) => {
      textureBuffers[texName] = await fetchMinecraftTextureRgba(texName, version);
    }),
  );

  const faces = {} as CubeTextureFaces;
  for (const faceId of ['top', 'bottom', 'front', 'back', 'left', 'right'] as const) {
    faces[faceId] = compositeResolvedFaceTexture(
      resolved.cubeFaces[faceId],
      textureBuffers,
      faceSize,
      resolved.translucentBacking,
    );
  }
  return faces;
}


/**
 * Lazily warms the persistent cache with the block catalog, resolved parent models,
 * preview textures, and block face textures for all featured blocks. Call during
 * browser idle time after the first frame has rendered.
 */
export async function warmFeaturedMinecraftAssets(
  version: MinecraftVersion = '1.21.4',
): Promise<void> {
  if (warmedFeaturedVersions.has(version)) return;
  warmedFeaturedVersions.add(version);

  try {
    // Kick off the catalog/model index once; all block loads share this request.
    if (version === '1.21.4') {
      void fetchMinecraftBlockCatalog(version).catch(() => undefined);
    }

    await Promise.allSettled(
      FEATURED_MINECRAFT_BLOCKS.map(async (item) => {
        const modelId = item.models[version];
        if (!modelId) return;
        const resolved = await resolveModelTextures(modelId, (id) =>
          fetchMinecraftModel(id, version),
        );
        const textureNames = new Set<string>();
        for (const layers of Object.values(resolved.cubeFaces)) {
          for (const layer of layers) textureNames.add(layer.texture);
        }
        const preview = item.previewTextures[version];
        if (preview) textureNames.add(normalizeTexturePath(preview));
        await Promise.allSettled(
          [...textureNames].map((textureName) =>
            fetchMinecraftTextureRgba(textureName, version),
          ),
        );
      }),
    );
  } catch {
    // Prefetch is best-effort; normal loads retry cleanly.
  }
}
