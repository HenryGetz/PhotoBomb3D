import type { ExposureAuditReport } from '../origami/index.ts';
import type { BakeResult } from './baker.ts';

const PRESET_BAKE_CACHE_NAME = 'photobomb3d-preset-bakes-v1';
const CACHE_URL_PREFIX = 'https://photobomb3d.local/preset-bake/v1/';
const CACHE_FORMAT_VERSION = 1;

interface CachedBakeMeta {
  readonly version: number;
  readonly width: number;
  readonly height: number;
  readonly bleedPx: number;
  readonly elapsedMs: number;
  readonly audit: ExposureAuditReport;
}

let cachePromise: Promise<Cache | null> | null = null;
const memoryBakeCache = new Map<string, BakeResult>();
const MAX_MEMORY_BAKE_ENTRIES = 4;

function openPresetBakeCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return Promise.resolve(null);
  if (!cachePromise) {
    cachePromise = caches.open(PRESET_BAKE_CACHE_NAME).catch(() => null);
  }
  return cachePromise;
}

function cacheRequest(key: string): string {
  return `${CACHE_URL_PREFIX}${encodeURIComponent(key)}`;
}

/**
 * Reads a persisted preview BakeResult (sheet RGBA + visible mask + audit metadata)
 * from the Cache API. Returns null on miss, unsupported environment, or corrupt entry.
 */
export async function readCachedPresetBake(key: string): Promise<BakeResult | null> {
  const memoryHit = memoryBakeCache.get(key);
  if (memoryHit) {
    // Refresh LRU order
    memoryBakeCache.delete(key);
    memoryBakeCache.set(key, memoryHit);
    return memoryHit;
  }
  const cache = await openPresetBakeCache();
  if (!cache) return null;

  try {
    const hit = await cache.match(cacheRequest(key));
    if (!hit) return null;

    const buffer = await hit.arrayBuffer();
    if (buffer.byteLength < 4) return null;

    const view = new DataView(buffer);
    const metaLen = view.getUint32(0, true);
    if (metaLen === 0 || 4 + metaLen > buffer.byteLength) return null;

    const meta = JSON.parse(
      new TextDecoder().decode(new Uint8Array(buffer, 4, metaLen)),
    ) as CachedBakeMeta;
    if (
      meta.version !== CACHE_FORMAT_VERSION ||
      !Number.isInteger(meta.width) ||
      !Number.isInteger(meta.height) ||
      meta.width <= 0 ||
      meta.height <= 0 ||
      !meta.audit
    ) {
      return null;
    }

    const sheetLen = meta.width * meta.height * 4;
    const maskLen = meta.width * meta.height;
    const sheetOffset = 4 + metaLen;
    const maskOffset = sheetOffset + sheetLen;
    if (maskOffset + maskLen !== buffer.byteLength) return null;

    const result: BakeResult = {
      sheet: {
        width: meta.width,
        height: meta.height,
        data: new Uint8ClampedArray(buffer.slice(sheetOffset, maskOffset)),
      },
      visibleMask: new Uint8Array(buffer.slice(maskOffset, buffer.byteLength)),
      audit: meta.audit,
      bleedPx: meta.bleedPx,
      elapsedMs: meta.elapsedMs,
    };
    memoryBakeCache.set(key, result);
    if (memoryBakeCache.size > MAX_MEMORY_BAKE_ENTRIES) {
      const oldest = memoryBakeCache.keys().next().value;
      if (oldest !== undefined) memoryBakeCache.delete(oldest);
    }
    return result;
  } catch {
    return null;
  }
}

/** Persists a preview BakeResult for instant repeat loads. Failures are non-fatal. */
export async function writeCachedPresetBake(key: string, result: BakeResult): Promise<void> {
  memoryBakeCache.set(key, result);
  if (memoryBakeCache.size > MAX_MEMORY_BAKE_ENTRIES) {
    const oldest = memoryBakeCache.keys().next().value;
    if (oldest !== undefined) memoryBakeCache.delete(oldest);
  }
  const cache = await openPresetBakeCache();
  if (!cache) return;

  try {
    const { width, height, data } = result.sheet;
    const sheetLen = width * height * 4;
    const mask = result.visibleMask;
    if (data.length !== sheetLen || mask.length !== width * height) return;

    const meta: CachedBakeMeta = {
      version: CACHE_FORMAT_VERSION,
      width,
      height,
      bleedPx: result.bleedPx,
      elapsedMs: result.elapsedMs,
      audit: result.audit,
    };
    const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
    const body = new Uint8Array(4 + metaBytes.length + sheetLen + mask.length);
    new DataView(body.buffer).setUint32(0, metaBytes.length, true);
    body.set(metaBytes, 4);
    body.set(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      4 + metaBytes.length,
    );
    body.set(mask, 4 + metaBytes.length + sheetLen);

    const response = new Response(body, {
      status: 200,
      headers: { 'content-type': 'application/octet-stream' },
    });
    await cache.put(cacheRequest(key), response);
  } catch {
    // Quota / opaque response / missing Cache API: baking still succeeds without cache.
  }
}
