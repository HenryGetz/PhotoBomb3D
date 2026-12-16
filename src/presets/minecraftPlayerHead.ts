import type { CubeTextureFaces } from '../baker/samplers.ts';
import type { CubeFaceId, RgbaBuffer } from '../origami/index.ts';
import {
  AssetFetchError,
  fetchCachedBinary,
  fetchCachedJson,
} from './assetCache.ts';

export interface PlayerHeadLookupResult {
  readonly username: string;
  readonly faces: CubeTextureFaces;
  readonly skin: RgbaBuffer;
}

export interface PlayerHeadFaceSlice {
  readonly cubeFace: CubeFaceId;
  /** Human-readable skin UV slot name (as laid out in the 64×64 Minecraft skin template) */
  readonly skinFace: 'top' | 'bottom' | 'right' | 'front' | 'left' | 'back';
  /** Top-left corner of the 8×8 base head face in 64×64 skin UV coordinates */
  readonly baseX: number;
  readonly baseY: number;
  /** Top-left corner of the 8×8 hat/hair overlay in 64×64 skin UV coordinates */
  readonly overlayX: number;
  readonly overlayY: number;
  /** Bottom head texture needs a vertical flip to match PhotoBomb3D's bottom cube frame (+Z up) */
  readonly flipVertical?: boolean;
}

/**
 * Exact Minecraft Java skin head UV slices.
 *
 * Cube-axis mapping (verified against the standard 64×64 box-UV projection):
 *  - skin "front"  [8,8]  -> cube front (+Z), upright
 *  - skin "right"  [0,8]  -> cube left  (-X), character's anatomical right side appears on viewer's left
 *  - skin "left"   [16,8] -> cube right (+X), character's anatomical left side appears on viewer's right
 *  - skin "back"   [24,8] -> cube back  (-Z), upright
 *  - skin "top"    [8,0]  -> cube top   (+Y), row 0 = back edge (-Z)
 *  - skin "bottom" [16,0] -> cube bottom (-Y), vertically flipped so bottom row = front edge (+Z)
 *
 * Hat/hair overlay regions use the +32px horizontal offset (64×64 skins only; absent on legacy 64×32).
 */
export const PLAYER_HEAD_FACE_SLICES: readonly PlayerHeadFaceSlice[] = [
  { cubeFace: 'top', skinFace: 'top', baseX: 8, baseY: 0, overlayX: 40, overlayY: 0 },
  {
    cubeFace: 'bottom',
    skinFace: 'bottom',
    baseX: 16,
    baseY: 0,
    overlayX: 48,
    overlayY: 0,
    flipVertical: true,
  },
  { cubeFace: 'left', skinFace: 'right', baseX: 0, baseY: 8, overlayX: 32, overlayY: 8 },
  { cubeFace: 'front', skinFace: 'front', baseX: 8, baseY: 8, overlayX: 40, overlayY: 8 },
  { cubeFace: 'right', skinFace: 'left', baseX: 16, baseY: 8, overlayX: 48, overlayY: 8 },
  { cubeFace: 'back', skinFace: 'back', baseX: 24, baseY: 8, overlayX: 56, overlayY: 8 },
];

function readPixel(buf: RgbaBuffer, x: number, y: number): [number, number, number, number] {
  const px = Math.max(0, Math.min(buf.width - 1, x));
  const py = Math.max(0, Math.min(buf.height - 1, y));
  const idx = (py * buf.width + px) * 4;
  return [buf.data[idx]!, buf.data[idx + 1]!, buf.data[idx + 2]!, buf.data[idx + 3]!];
}

function compositeOver(
  base: readonly [number, number, number, number],
  over: readonly [number, number, number, number],
): [number, number, number, number] {
  const oa = over[3] / 255;
  if (oa <= 0) return [base[0], base[1], base[2], base[3]];
  if (oa >= 1) return [over[0], over[1], over[2], over[3]];
  const ba = base[3] / 255;
  const outA = oa + ba * (1 - oa);
  if (outA <= 1e-6) return [0, 0, 0, 0];
  const br = (base[0] * ba * (1 - oa)) / outA;
  const bg = (base[1] * ba * (1 - oa)) / outA;
  const bb = (base[2] * ba * (1 - oa)) / outA;
  return [
    Math.round(over[0] * oa + br),
    Math.round(over[1] * oa + bg),
    Math.round(over[2] * oa + bb),
    Math.round(outA * 255),
  ];
}

/**
 * Slices the 6 base 8×8 head faces and alpha-composites the +32px hat/hair overlay for
 * 64×64 skins (legacy 64×32 skins have no overlay and skip that pass). Pixel edges are
 * upscaled with exact nearest-neighbor sampling so 256px cube faces stay razor crisp.
 * Also supports integer-HD 128×128 skins via uniform scale detection.
 */
export function composePlayerHeadFaces(skin: RgbaBuffer, faceSize = 256): CubeTextureFaces {
  if (skin.width < 64 || skin.height < 32) {
    throw new RangeError(
      `Minecraft skin must be at least 64×32 pixels (received ${skin.width}×${skin.height})`,
    );
  }
  const scale = Math.max(
    1,
    Math.floor(Math.min(skin.width / 64, skin.height / 32)),
  );
  const neededWidth = 64 * scale;
  const hasOverlay = skin.width >= neededWidth && skin.height >= 64 * scale;
  const size = Math.max(1, Math.floor(faceSize));
  const faces = {} as CubeTextureFaces;

  for (const slice of PLAYER_HEAD_FACE_SLICES) {
    const data = new Uint8ClampedArray(size * size * 4);
    for (let row = 0; row < size; row++) {
      const sy = Math.min(7, Math.floor((row * 8) / size));
      const srcRow = slice.flipVertical ? 7 - sy : sy;
      const basePy = (slice.baseY + srcRow) * scale + Math.floor(scale / 2);
      const overlayPy = (slice.overlayY + srcRow) * scale + Math.floor(scale / 2);
      for (let col = 0; col < size; col++) {
        const sx = Math.min(7, Math.floor((col * 8) / size));
        const basePx = (slice.baseX + sx) * scale + Math.floor(scale / 2);
        const overlayPx = (slice.overlayX + sx) * scale + Math.floor(scale / 2);
        const base = readPixel(skin, basePx, basePy);
        const out = hasOverlay
          ? compositeOver(base, readPixel(skin, overlayPx, overlayPy))
          : base;
        const di = (row * size + col) * 4;
        data[di] = out[0];
        data[di + 1] = out[1];
        data[di + 2] = out[2];
        data[di + 3] = out[3];
      }
    }
    faces[slice.cubeFace] = { width: size, height: size, data };
  }
  return faces;
}

export class PlayerHeadError extends Error {
  readonly kind: 'input' | 'not_found' | 'rate_limited' | 'network' | 'invalid_skin' | 'server';

  constructor(
    message: string,
    kind: PlayerHeadError['kind'] = 'server',
  ) {
    super(message);
    this.name = 'PlayerHeadError';
    this.kind = kind;
  }
}

export interface ParsedAshconUser {
  readonly username: string;
  readonly skinBase64: string | null;
  readonly skinUrl: string | null;
}

/**
 * Parses an Ashcon / Mojang v2 user response into skin bytes metadata.
 * Throws a user-facing PlayerHeadError when the response carries an API error.
 */
export function parseAshconUserSkin(raw: unknown): ParsedAshconUser {
  if (typeof raw !== 'object' || raw === null) {
    throw new PlayerHeadError('Unexpected player lookup response.', 'server');
  }
  const obj = raw as Record<string, unknown>;
  const code = typeof obj.code === 'number' ? obj.code : null;
  const errMsg =
    (typeof obj.error === 'string' && obj.error) ||
    (typeof obj.reason === 'string' && obj.reason) ||
    null;
  if (code !== null || errMsg) {
    if (code === 404) {
      throw new PlayerHeadError('User not found. Check the username and try again.', 'not_found');
    }
    if (code === 429) {
      throw new PlayerHeadError(
        'Player lookup is rate-limited right now. Try again shortly or upload a skin PNG.',
        'rate_limited',
      );
    }
    throw new PlayerHeadError(
      errMsg ?? 'Player lookup failed. Check the username and try again.',
      'server',
    );
  }

  const username =
    typeof obj.username === 'string' && obj.username.trim()
      ? obj.username.trim()
      : '';
  const textures =
    typeof obj.textures === 'object' && obj.textures !== null
      ? (obj.textures as Record<string, unknown>)
      : null;
  const skin =
    textures && typeof textures.skin === 'object' && textures.skin !== null
      ? (textures.skin as Record<string, unknown>)
      : null;

  let skinBase64: string | null = null;
  if (skin && typeof skin.data === 'string' && skin.data.trim()) {
    const rawData = skin.data.trim();
    const comma = rawData.indexOf(',');
    skinBase64 = comma >= 0 ? rawData.slice(comma + 1) : rawData;
  }
  const skinUrl =
    skin && typeof skin.url === 'string' && /^https?:\/\//i.test(skin.url) ? skin.url : null;

  if (!skinBase64 && !skinUrl) {
    throw new PlayerHeadError('No skin data found for that username.', 'not_found');
  }
  return { username, skinBase64, skinUrl };
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  // Node fallback for unit tests
  const NodeBuffer = (globalThis as { Buffer?: { from(s: string, enc: string): Uint8Array } })
    .Buffer;
  if (NodeBuffer) return new Uint8Array(NodeBuffer.from(clean, 'base64'));
  throw new Error('Base64 decoding is unavailable in this environment');
}

/** Browser helper: decodes PNG bytes (skin) into an RGBA buffer via Image + Canvas. */
export async function decodeSkinBytesToRgba(bytes: Uint8Array): Promise<RgbaBuffer> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    throw new Error('DOM Image/Canvas unavailable for skin decoding');
  }
  const blob = new Blob([new Uint8Array(bytes)], { type: 'image/png' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new PlayerHeadError('Could not decode that skin PNG.', 'invalid_skin');
    }
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (width < 64 || height < 32) {
      throw new PlayerHeadError(
        `Skin PNG must be at least 64×32 pixels (got ${width}×${height}).`,
        'invalid_skin',
      );
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to acquire 2D canvas context');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0);
      const id = ctx.getImageData(0, 0, width, height);
      return {
        width,
        height,
        data: new Uint8ClampedArray(id.data),
      };
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Browser helper: renders a pixel-art RGBA face buffer to a crisp PNG data URL for previews. */
export function rgbaBufferToPngDataUrl(buf: RgbaBuffer): string {
  if (typeof document === 'undefined') {
    throw new Error('DOM Canvas unavailable for PNG preview encoding');
  }
  const canvas = document.createElement('canvas');
  canvas.width = buf.width;
  canvas.height = buf.height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D canvas context');
    ctx.imageSmoothingEnabled = false;
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(buf.data), buf.width, buf.height),
      0,
      0,
    );
    return canvas.toDataURL('image/png');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function decodeSkinFileToRgba(file: File): Promise<RgbaBuffer> {
  if (file.size === 0) {
    throw new PlayerHeadError('That skin file is empty.', 'invalid_skin');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return decodeSkinBytesToRgba(bytes);
}

const ASHCON_USER_ENDPOINT = 'https://api.ashcon.app/mojang/v2/user/';
const MC_HEADS_SKIN_ENDPOINT = 'https://mc-heads.net/skin/';

function hasPngSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

/**
 * Fallback skin-image lookup used when Ashcon's Mojang relay is rate-limited or unreachable.
 * Queries the CORS-enabled mc-heads skin endpoint for a direct PNG and runs the same compositor.
 */
export async function fetchMinecraftPlayerHeadFromSkinService(
  username: string,
  faceSize = 256,
  fetchImpl: typeof fetch = fetch,
): Promise<PlayerHeadLookupResult> {
  const clean = username.trim();
  if (!clean) {
    throw new PlayerHeadError('Enter a Minecraft username.', 'input');
  }
  const url = `${MC_HEADS_SKIN_ENDPOINT}${encodeURIComponent(clean)}`;
  let skinBytes: Uint8Array;

  if (fetchImpl === fetch && typeof window !== 'undefined') {
    try {
      skinBytes = new Uint8Array(await fetchCachedBinary(url, 12000));
    } catch (err: unknown) {
      if (err instanceof AssetFetchError) {
        if (err.status === 404 || err.status === 400) {
          throw new PlayerHeadError('User not found. Check the username and try again.', 'not_found');
        }
        throw new PlayerHeadError(
          `Player lookup failed (HTTP ${err.status}). Try again or upload a skin PNG.`,
          'server',
        );
      }
      throw new PlayerHeadError(
        'Could not reach player lookup. Check your connection or upload a skin PNG below.',
        'network',
      );
    }
  } else {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        headers: { Accept: 'image/png' },
      });
    } catch {
      throw new PlayerHeadError(
        'Could not reach player lookup. Check your connection or upload a skin PNG below.',
        'network',
      );
    }
    if (res.status === 404 || res.status === 400) {
      throw new PlayerHeadError('User not found. Check the username and try again.', 'not_found');
    }
    if (!res.ok) {
      throw new PlayerHeadError(
        `Player lookup failed (HTTP ${res.status}). Try again or upload a skin PNG.`,
        'server',
      );
    }
    try {
      skinBytes = new Uint8Array(await res.arrayBuffer());
    } catch {
      throw new PlayerHeadError('Could not download that player skin PNG.', 'network');
    }
  }
  // Invalid usernames return a 200 HTML page from this endpoint; require a real PNG.
  if (!hasPngSignature(skinBytes)) {
    throw new PlayerHeadError('User not found. Check the username and try again.', 'not_found');
  }
  let skin: RgbaBuffer;
  try {
    skin = await decodeSkinBytesToRgba(skinBytes);
  } catch (err: unknown) {
    if (err instanceof PlayerHeadError) throw err;
    throw new PlayerHeadError('Could not decode that skin PNG.', 'invalid_skin');
  }
  let faces: CubeTextureFaces;
  try {
    faces = composePlayerHeadFaces(skin, faceSize);
  } catch (err: unknown) {
    throw new PlayerHeadError(
      err instanceof Error ? err.message : 'That skin PNG could not be composed.',
      'invalid_skin',
    );
  }
  return { username: clean, faces, skin };
}

/**
 * Zero-backend player head lookup: queries Ashcon Mojang v2, decodes the base64 skin PNG,
 * and composes the 6 pixel-art cube faces with the hat/hair overlay aligned.
 */
export async function fetchMinecraftPlayerHead(
  username: string,
  faceSize = 256,
  fetchImpl: typeof fetch = fetch,
): Promise<PlayerHeadLookupResult> {
  const clean = username.trim();
  if (!clean) {
    throw new PlayerHeadError('Enter a Minecraft username.', 'input');
  }
  const url = `${ASHCON_USER_ENDPOINT}${encodeURIComponent(clean)}`;
  let json: unknown;

  if (fetchImpl === fetch && typeof window !== 'undefined') {
    try {
      json = await fetchCachedJson<unknown>(url, 12000);
    } catch (err: unknown) {
      if (err instanceof AssetFetchError) {
        if (err.status === 404 || err.status === 400) {
          throw new PlayerHeadError('User not found. Check the username and try again.', 'not_found');
        }
        if (err.status === 429) {
          throw new PlayerHeadError(
            'Player lookup is rate-limited right now. Try again shortly or upload a skin PNG.',
            'rate_limited',
          );
        }
        throw new PlayerHeadError(
          `Player lookup failed (HTTP ${err.status}). Try again or upload a skin PNG.`,
          'server',
        );
      }
      throw new PlayerHeadError(
        'Could not reach player lookup. Check your connection or upload a skin PNG below.',
        'network',
      );
    }
  } else {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        headers: { Accept: 'application/json' },
      });
    } catch {
      throw new PlayerHeadError(
        'Could not reach player lookup. Check your connection or upload a skin PNG below.',
        'network',
      );
    }
    if (res.status === 404 || res.status === 400) {
      throw new PlayerHeadError('User not found. Check the username and try again.', 'not_found');
    }
    if (res.status === 429) {
      throw new PlayerHeadError(
        'Player lookup is rate-limited right now. Try again shortly or upload a skin PNG.',
        'rate_limited',
      );
    }
    if (!res.ok) {
      throw new PlayerHeadError(
        `Player lookup failed (HTTP ${res.status}). Try again or upload a skin PNG.`,
        'server',
      );
    }
    try {
      json = await res.json();
    } catch {
      throw new PlayerHeadError('Player lookup returned an invalid response.', 'server');
    }
  }
  const parsed = parseAshconUserSkin(json);
  let skinBytes: Uint8Array | null = null;
  if (parsed.skinBase64) {
    try {
      skinBytes = decodeBase64ToBytes(parsed.skinBase64);
    } catch {
      throw new PlayerHeadError('Skin data could not be decoded.', 'invalid_skin');
    }
  } else if (parsed.skinUrl) {
    try {
      if (fetchImpl === fetch && typeof window !== 'undefined') {
        skinBytes = new Uint8Array(await fetchCachedBinary(parsed.skinUrl, 12000));
      } else {
        const skinRes = await fetchImpl(parsed.skinUrl);
        if (!skinRes.ok) throw new Error(`HTTP ${skinRes.status}`);
        skinBytes = new Uint8Array(await skinRes.arrayBuffer());
      }
    } catch {
      throw new PlayerHeadError('Could not download that player skin PNG.', 'network');
    }
  }
  if (!skinBytes || skinBytes.length < 4) {
    throw new PlayerHeadError('No skin image found for that username.', 'not_found');
  }
  const skin = await decodeSkinBytesToRgba(skinBytes);
  const faces = composePlayerHeadFaces(skin, faceSize);
  return {
    username: parsed.username || clean,
    faces,
    skin,
  };
}
