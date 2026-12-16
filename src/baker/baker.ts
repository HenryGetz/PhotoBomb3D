import {
  CUBE_FACE_FRAMES,
  INFLATED_FACET_TABLE,
  auditExteriorVisibility,
  type ExposureAuditReport,
  type InflatedFacetRecord,
  type RgbaBuffer,
} from '../origami/index.ts';
import {
  compileTargetSampler,
  type CompiledTargetSampler,
  type TargetTextureSource,
} from './samplers.ts';

export interface BakeOptions {
  /** Output square side length in pixels (e.g. 1024, 2048, 2400, 4096) */
  readonly resolution: number;
  /** Physical width L of printed square in mm (used to convert bleedMm -> pixels) */
  readonly sheetSizeMm?: number;
  /** Seam & pocket edge bleed width in mm (default 2.5 mm) */
  readonly bleedMm?: number;
  /** Supersampling factor per axis: 1 (fast), 2 (4x SSAA), 3 (9x SSAA) */
  readonly supersample?: 1 | 2 | 3;
  /** Background color for non-printed tucked zones (default white [255,255,255,255]) */
  readonly backgroundColor?: readonly [number, number, number, number];
  /** Also bake exact texture onto pocket underlay facets (like Miner Boxes / Luhman 16B bleed) */
  readonly bakePocketUnderlays?: boolean;
  /** Use scalar bilinear for smooth targets (fast previews); pixel mode stays nearest. */
  readonly fastSampling?: boolean;
}

export interface BakeResult {
  readonly sheet: RgbaBuffer;
  readonly visibleMask: Uint8Array;
  readonly audit: ExposureAuditReport;
  readonly bleedPx: number;
  readonly elapsedMs: number;
}

/**
 * Forward-Model-Driven Inverse UV Baker.
 * Derives every flat-sheet pixel directly from the t = 5 forward-simulated mesh
 * (INFLATED_FACET_TABLE), followed by exact distance-field seam bleed dilation into
 * adjacent hidden/tucked zones so visible exterior pixels are never corrupted.
 */
export function bakeWaterbombSheet(
  source: TargetTextureSource,
  options: BakeOptions,
): BakeResult {
  const startMs = performance.now();
  const size = options.resolution;
  const sheetSizeMm = options.sheetSizeMm ?? 200;
  const bleedMm = options.bleedMm ?? 2.5;
  const supersample = options.supersample ?? 2;
  const bg = options.backgroundColor ?? [255, 255, 255, 255];
  const bakeUnderlays = options.bakePocketUnderlays ?? true;

  const bleedPx = Math.max(0, Math.round((bleedMm / sheetSizeMm) * size));
  const out = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const idx = i * 4;
    out[idx] = bg[0];
    out[idx + 1] = bg[1];
    out[idx + 2] = bg[2];
    out[idx + 3] = bg[3];
  }

  const visibleMask = new Uint8Array(size * size);
  const underlayMask = new Uint8Array(size * size);
  const compiled: CompiledTargetSampler = compileTargetSampler(source, {
    interpolation: options.fastSampling ? 'fast' : 'default',
  });
  const sampleOut = new Float64Array(4);

  const bakeFacetList = (records: readonly InflatedFacetRecord[], isPrimaryVisible: boolean) => {
    for (const rec of records) {
      const { facet, p3 } = rec;
      const [uv0, uv1, uv2] = facet.uvs;
      const faceNormal = CUBE_FACE_FRAMES[facet.cubeFaceT5].normal;
      const targetFace =
        source.mode === 'cube' ? compiled.resolveFaceForNormal(faceNormal) : null;

      // Bounding box in top-down pixel coordinates (row = (1 - v) * size)
      const minU = Math.min(uv0.x, uv1.x, uv2.x);
      const maxU = Math.max(uv0.x, uv1.x, uv2.x);
      const minV = Math.min(uv0.y, uv1.y, uv2.y);
      const maxV = Math.max(uv0.y, uv1.y, uv2.y);

      const colStart = Math.max(0, Math.floor(minU * size) - 1);
      const colEnd = Math.min(size - 1, Math.ceil(maxU * size) + 1);
      const rowStart = Math.max(0, Math.floor((1 - maxV) * size) - 1);
      const rowEnd = Math.min(size - 1, Math.ceil((1 - minV) * size) + 1);

      // Barycentric basis for p = uv0 + w1*(uv1-uv0) + w2*(uv2-uv0)
      const e0x = uv1.x - uv0.x;
      const e0y = uv1.y - uv0.y;
      const e1x = uv2.x - uv0.x;
      const e1y = uv2.y - uv0.y;
      const denom = e0x * e1y - e0y * e1x;
      if (Math.abs(denom) < 1e-16) continue;
      const invDenom = 1 / denom;
      const invSS = 1 / supersample;
      const invSize = 1 / size;
      const eps = -1e-6;
      const p0 = p3[0];
      const p1 = p3[1];
      const p2 = p3[2];

      for (let row = rowStart; row <= rowEnd; row++) {
        for (let col = colStart; col <= colEnd; col++) {
          const pIdx = row * size + col;
          if (!isPrimaryVisible && visibleMask[pIdx]) continue;

          let rAcc = 0;
          let gAcc = 0;
          let bAcc = 0;
          let aAcc = 0;
          let hits = 0;

          for (let sy = 0; sy < supersample; sy++) {
            const v = 1 - (row + (sy + 0.5) * invSS) * invSize;
            const py = v - uv0.y;
            for (let sx = 0; sx < supersample; sx++) {
              const u = (col + (sx + 0.5) * invSS) * invSize;
              const px = u - uv0.x;
              const w1 = (px * e1y - py * e1x) * invDenom;
              const w2 = (e0x * py - e0y * px) * invDenom;
              const w0 = 1 - w1 - w2;
              if (w0 < eps || w1 < eps || w2 < eps) continue;

              compiled.sampleInto(
                w0 * p0.x + w1 * p1.x + w2 * p2.x,
                w0 * p0.y + w1 * p1.y + w2 * p2.y,
                w0 * p0.z + w1 * p1.z + w2 * p2.z,
                sampleOut,
                targetFace,
              );
              rAcc += sampleOut[0]!;
              gAcc += sampleOut[1]!;
              bAcc += sampleOut[2]!;
              aAcc += sampleOut[3]!;
              hits++;
            }
          }

          if (hits > 0) {
            const outIdx = pIdx * 4;
            out[outIdx] = Math.round(rAcc / hits);
            out[outIdx + 1] = Math.round(gAcc / hits);
            out[outIdx + 2] = Math.round(bAcc / hits);
            out[outIdx + 3] = Math.round(aAcc / hits);
            if (isPrimaryVisible) {
              visibleMask[pIdx] = 1;
            } else {
              underlayMask[pIdx] = 1;
            }
          }
        }
      }
    }
  };

  // Pass 1: Bake underlay & pocket-interior facets so hairline physical pocket gaps show matching ink
  if (bakeUnderlays) {
    const underlays = INFLATED_FACET_TABLE.filter(
      (r) =>
        !r.facet.visibleAtT5 &&
        (r.facet.isUnderlayT5 ||
          r.facet.role === 'pocket_inner' ||
          r.facet.role === 'pocket_outer' ||
          r.facet.role === 'side_wing'),
    );
    bakeFacetList(underlays, false);
  }

  // Pass 2: Bake primary unoccluded exterior facets
  const primary = INFLATED_FACET_TABLE.filter(
    (r) => r.facet.visibleAtT5 && r.frontFacesOutward,
  );
  bakeFacetList(primary, true);

  // Pass 3: Morphological Euclidean BFS dilation from visible+underlay pixels into hidden margin zones
  if (bleedPx > 0) {
    dilateBleedIntoHidden(out, visibleMask, underlayMask, size, bleedPx);
  }

  const audit = auditExteriorVisibility(64, false);
  return {
    sheet: { width: size, height: size, data: out },
    visibleMask,
    audit,
    bleedPx,
    elapsedMs: performance.now() - startMs,
  };
}

/**
 * Multi-source BFS dilation propagating exact nearest exterior boundary colors
 * up to bleedPx pixels into unprinted tucked/hidden sheet margins.
 */
function dilateBleedIntoHidden(
  rgba: Uint8ClampedArray,
  visibleMask: Uint8Array,
  underlayMask: Uint8Array,
  size: number,
  bleedPx: number,
): void {
  const total = size * size;
  const distSq = new Int32Array(total).fill(-1);
  const srcIdx = new Int32Array(total).fill(-1);
  // Preallocate ring queue
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < total; i++) {
    if (visibleMask[i] || underlayMask[i]) {
      distSq[i] = 0;
      srcIdx[i] = i;
      queue[tail++] = i;
    }
  }

  const maxDistSq = bleedPx * bleedPx;
  const dx = [-1, 1, 0, 0, -1, 1, -1, 1];
  const dy = [0, 0, -1, 1, -1, -1, 1, 1];

  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % size;
    const cy = (cur - cx) / size;
    const origin = srcIdx[cur]!;
    const ox = origin % size;
    const oy = (origin - ox) / size;

    for (let k = 0; k < 8; k++) {
      const nx = cx + dx[k]!;
      const ny = cy + dy[k]!;
      if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
      const nIdx = ny * size + nx;
      if (visibleMask[nIdx] || underlayMask[nIdx]) continue;

      const d2 = (nx - ox) * (nx - ox) + (ny - oy) * (ny - oy);
      if (d2 > maxDistSq) continue;

      if (distSq[nIdx] === -1 || d2 < distSq[nIdx]!) {
        distSq[nIdx] = d2;
        srcIdx[nIdx] = origin;
        const o4 = origin * 4;
        const n4 = nIdx * 4;
        rgba[n4] = rgba[o4]!;
        rgba[n4 + 1] = rgba[o4 + 1]!;
        rgba[n4 + 2] = rgba[o4 + 2]!;
        rgba[n4 + 3] = rgba[o4 + 3]!;
        queue[tail++] = nIdx;
      }
    }
  }
}
