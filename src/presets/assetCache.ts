/**
 * Persistent browser asset cache for Minecraft CDN JSON/PNG assets and player skins.
 * Uses the Cache API when available (survives reloads) and gracefully falls back to
 * in-memory Maps when Cache Storage is unavailable (private mode, Node unit tests, etc.).
 */

export const ASSET_CACHE_NAME = 'photobomb3d-assets-v1';

export class AssetFetchError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${url}`);
    this.name = 'AssetFetchError';
    this.status = status;
    this.url = url;
  }
}

const textMemoryCache = new Map<string, string>();
const binaryMemoryCache = new Map<string, ArrayBuffer>();
const textInflight = new Map<string, Promise<string>>();
const binaryInflight = new Map<string, Promise<ArrayBuffer>>();

let assetCachePromise: Promise<Cache | null> | null = null;

async function openAssetCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null;
  if (!assetCachePromise) {
    assetCachePromise = caches.open(ASSET_CACHE_NAME).catch(() => null);
  }
  return assetCachePromise;
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (!res.ok) {
      throw new AssetFetchError(res.status, url);
    }
    return res;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/** Fetches UTF-8 text/JSON through the persistent Cache API with in-flight deduplication. */
export async function fetchCachedText(url: string, timeoutMs = 12000): Promise<string> {
  const memoryHit = textMemoryCache.get(url);
  if (memoryHit !== undefined) return memoryHit;
  const inflight = textInflight.get(url);
  if (inflight) return inflight;

  const promise = (async () => {
    const cache = await openAssetCache();
    if (cache) {
      try {
        const hit = await cache.match(url);
        if (hit) {
          const text = await hit.text();
          textMemoryCache.set(url, text);
          return text;
        }
      } catch {
        // Cache read failure: fall through to network.
      }
    }

    const res = await fetchWithTimeout(url, timeoutMs);
    const cacheClone = cache ? res.clone() : null;
    const text = await res.text();
    textMemoryCache.set(url, text);
    if (cache && cacheClone) {
      try {
        await cache.put(url, cacheClone);
      } catch {
        // Quota / opaque response failure: memory cache still serves this session.
      }
    }
    return text;
  })().finally(() => {
    textInflight.delete(url);
  });

  textInflight.set(url, promise);
  return promise;
}

export async function fetchCachedJson<T>(url: string, timeoutMs = 12000): Promise<T> {
  const text = await fetchCachedText(url, timeoutMs);
  return JSON.parse(text) as T;
}

/** Fetches binary blobs (PNG textures/skins) through the persistent Cache API with dedup. */
export async function fetchCachedBinary(url: string, timeoutMs = 15000): Promise<ArrayBuffer> {
  const memoryHit = binaryMemoryCache.get(url);
  if (memoryHit) return memoryHit.slice(0);
  const inflight = binaryInflight.get(url);
  if (inflight) return (await inflight).slice(0);

  const promise = (async () => {
    const cache = await openAssetCache();
    if (cache) {
      try {
        const hit = await cache.match(url);
        if (hit) {
          const buf = await hit.arrayBuffer();
          binaryMemoryCache.set(url, buf.slice(0));
          return buf;
        }
      } catch {
        // Cache read failure: fall through to network.
      }
    }

    const res = await fetchWithTimeout(url, timeoutMs);
    const cacheClone = cache ? res.clone() : null;
    const buf = await res.arrayBuffer();
    binaryMemoryCache.set(url, buf.slice(0));
    if (cache && cacheClone) {
      try {
        await cache.put(url, cacheClone);
      } catch {
        // Quota / opaque response failure: memory cache still serves this session.
      }
    }
    return buf;
  })().finally(() => {
    binaryInflight.delete(url);
  });

  binaryInflight.set(url, promise);
  const result = await promise;
  return result.slice(0);
}

/** Reads a binary asset only from the memory/persistent cache without touching the network. */
export async function readCachedBinary(url: string): Promise<ArrayBuffer | null> {
  const memoryHit = binaryMemoryCache.get(url);
  if (memoryHit) return memoryHit.slice(0);
  const cache = await openAssetCache();
  if (!cache) return null;
  try {
    const hit = await cache.match(url);
    if (!hit) return null;
    const buf = await hit.arrayBuffer();
    binaryMemoryCache.set(url, buf.slice(0));
    return buf;
  } catch {
    return null;
  }
}

/** Sync clear of in-session memory caches (used by unit test hooks). */
export function clearAssetMemoryCache(): void {
  textMemoryCache.clear();
  binaryMemoryCache.clear();
}

/** Clears the persistent Cache API bucket if present. Safe to call without awaiting. */
export async function clearPersistentAssetCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(ASSET_CACHE_NAME);
  } catch {
    // Ignore cache deletion failures.
  }
}
