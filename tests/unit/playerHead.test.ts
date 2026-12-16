import { describe, expect, it } from 'vitest';
import {
  PLAYER_HEAD_FACE_SLICES,
  PlayerHeadError,
  composePlayerHeadFaces,
  decodeBase64ToBytes,
  fetchMinecraftPlayerHead,
  parseAshconUserSkin,
} from '../../src/presets/index.ts';
import type { RgbaBuffer } from '../../src/origami/index.ts';

function createSkin(width: number, height: number): RgbaBuffer {
  return {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
  };
}

function fillRect(
  buf: RgbaBuffer,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const i = (y * buf.width + x) * 4;
      buf.data[i] = rgba[0];
      buf.data[i + 1] = rgba[1];
      buf.data[i + 2] = rgba[2];
      buf.data[i + 3] = rgba[3];
    }
  }
}

function readFacePixel(buf: RgbaBuffer, x: number, y: number): number[] {
  const i = (y * buf.width + x) * 4;
  return [buf.data[i]!, buf.data[i + 1]!, buf.data[i + 2]!, buf.data[i + 3]!];
}

describe('Minecraft Player Head compositor', () => {
  it('matches the exact 8x8 head UV slices and +32px hat overlay offsets', () => {
    expect(PLAYER_HEAD_FACE_SLICES.map((s) => [s.cubeFace, s.baseX, s.baseY, s.overlayX, s.overlayY])).toEqual([
      ['top', 8, 0, 40, 0],
      ['bottom', 16, 0, 48, 0],
      ['left', 0, 8, 32, 8],
      ['front', 8, 8, 40, 8],
      ['right', 16, 8, 48, 8],
      ['back', 24, 8, 56, 8],
    ]);
  });

  it('alpha-composites the 64x64 hat overlay on all six faces with nearest-neighbor scaling', () => {
    const skin = createSkin(64, 64);
    const baseColors: Record<string, readonly [number, number, number, number]> = {
      top: [255, 0, 0, 255],
      bottom: [0, 255, 0, 255],
      right: [0, 0, 255, 255],
      front: [255, 255, 0, 255],
      left: [255, 0, 255, 255],
      back: [0, 255, 255, 255],
    };
    const expected: Record<string, number[]> = {
      top: [255, 128, 128, 255],
      bottom: [128, 255, 128, 255],
      right: [128, 128, 255, 255],
      front: [255, 255, 128, 255],
      left: [255, 128, 255, 255],
      back: [128, 255, 255, 255],
    };
    for (const slice of PLAYER_HEAD_FACE_SLICES) {
      fillRect(skin, slice.baseX, slice.baseY, 8, 8, baseColors[slice.skinFace]!);
      fillRect(skin, slice.overlayX, slice.overlayY, 8, 8, [255, 255, 255, 128]);
    }
    const faces = composePlayerHeadFaces(skin, 8);
    for (const slice of PLAYER_HEAD_FACE_SLICES) {
      const face = faces[slice.cubeFace];
      expect(face.width).toBe(8);
      expect(face.height).toBe(8);
      const px = readFacePixel(face, 3, 4);
      const want = expected[slice.skinFace]!;
      expect(px[3]).toBe(255);
      for (let c = 0; c < 3; c++) {
        expect(Math.abs(px[c]! - want[c]!)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('skips overlay compositing on legacy 64x32 skins and flips the bottom face vertically', () => {
    const skin = createSkin(64, 32);
    // Fill every base head region with distinct colors.
    for (const slice of PLAYER_HEAD_FACE_SLICES) {
      fillRect(skin, slice.baseX, slice.baseY, 8, 8, [10, 20, 30, 255]);
    }
    // Paint bottom face skin rows 0 and 7 differently to verify the vertical flip.
    fillRect(skin, 16, 0, 8, 1, [255, 0, 0, 255]);
    fillRect(skin, 16, 7, 8, 1, [0, 0, 255, 255]);

    const faces = composePlayerHeadFaces(skin, 8);
    expect(readFacePixel(faces.front, 0, 0)).toEqual([10, 20, 30, 255]);
    // Output row 0 is the +Z/front edge, sourced from skin bottom row 7.
    expect(readFacePixel(faces.bottom, 4, 0)).toEqual([0, 0, 255, 255]);
    // Output row 7 is the -Z/back edge, sourced from skin row 0.
    expect(readFacePixel(faces.bottom, 4, 7)).toEqual([255, 0, 0, 255]);
  });

  it('supports integer-HD 128x128 skins without changing face layout', () => {
    const skin = createSkin(128, 128);
    for (const slice of PLAYER_HEAD_FACE_SLICES) {
      fillRect(skin, slice.baseX * 2, slice.baseY * 2, 16, 16, [40, 80, 120, 255]);
      fillRect(skin, slice.overlayX * 2, slice.overlayY * 2, 16, 16, [255, 255, 255, 255]);
    }
    const faces = composePlayerHeadFaces(skin, 4);
    expect(readFacePixel(faces.top, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(readFacePixel(faces.back, 3, 3)).toEqual([255, 255, 255, 255]);
  });

  it('throws for undersized skin buffers', () => {
    expect(() => composePlayerHeadFaces(createSkin(32, 32), 16)).toThrow(/64×32/);
  });
});

describe('Ashcon player skin parsing and lookup', () => {
  it('parses username and strips data-URL prefixes from base64 skin data', () => {
    const parsed = parseAshconUserSkin({
      username: 'Notch',
      textures: {
        skin: {
          data: 'data:image/png;base64,iVBORw0KGgo=',
        },
      },
    });
    expect(parsed.username).toBe('Notch');
    expect(parsed.skinBase64).toBe('iVBORw0KGgo=');
    expect(parsed.skinUrl).toBeNull();
  });

  it('maps Ashcon 404/429 errors to clear PlayerHeadError kinds', () => {
    let notFound: unknown;
    try {
      parseAshconUserSkin({ code: 404, error: 'Not found' });
    } catch (err) {
      notFound = err;
    }
    expect(notFound).toBeInstanceOf(PlayerHeadError);
    expect((notFound as PlayerHeadError).kind).toBe('not_found');

    let rateLimited: unknown;
    try {
      parseAshconUserSkin({ code: 429, error: 'Rate limited' });
    } catch (err) {
      rateLimited = err;
    }
    expect(rateLimited).toBeInstanceOf(PlayerHeadError);
    expect((rateLimited as PlayerHeadError).kind).toBe('rate_limited');
  });

  it('decodes base64 bytes and reports HTTP failures in fetchMinecraftPlayerHead', async () => {
    expect([...decodeBase64ToBytes('AQID')]).toEqual([1, 2, 3]);

    const emptyFetch = (async () =>
      new Response('Not found', { status: 404 })) as unknown as typeof fetch;
    await expect(fetchMinecraftPlayerHead('NoSuchUser', 16, emptyFetch)).rejects.toMatchObject({
      kind: 'not_found',
    });

    const rateFetch = (async () =>
      new Response('Too many requests', { status: 429 })) as unknown as typeof fetch;
    await expect(fetchMinecraftPlayerHead('Notch', 16, rateFetch)).rejects.toMatchObject({
      kind: 'rate_limited',
    });

    const offlineFetch = (async () => {
      throw new TypeError('offline');
    }) as unknown as typeof fetch;
    await expect(fetchMinecraftPlayerHead('Notch', 16, offlineFetch)).rejects.toMatchObject({
      kind: 'network',
    });
    await expect(fetchMinecraftPlayerHead('   ', 16)).rejects.toMatchObject({ kind: 'input' });
  });
});
