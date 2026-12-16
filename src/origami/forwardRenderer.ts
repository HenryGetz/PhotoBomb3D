import { cross3, dot3, normalize3, sub3 } from './math.ts';
import {
  CUBE_FACE_FRAMES,
  CUBE_FACE_IDS,
  INFLATED_FACET_TABLE,
  type InflatedFacetRecord,
} from './visibility.ts';
import type { CubeFaceId } from './types.ts';

export interface RgbaBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** Bilinear sample of a flat sheet RGBA buffer at normalized (u, v) in [0, 1]^2 (v=0 bottom, v=1 top) */
export function sampleRgbaBilinear(
  sheet: RgbaBuffer,
  u: number,
  v: number,
): [number, number, number, number] {
  const w = sheet.width;
  const h = sheet.height;
  const fx = Math.max(0, Math.min(1, u)) * w - 0.5;
  const fy = Math.max(0, Math.min(1, 1 - v)) * h - 0.5;
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(fy)));
  const x1 = Math.max(0, Math.min(w - 1, x0 + 1));
  const y1 = Math.max(0, Math.min(h - 1, y0 + 1));
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));

  const d = sheet.data;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  return [
    Math.round(d[i00]! * w00 + d[i10]! * w10 + d[i01]! * w01 + d[i11]! * w11),
    Math.round(d[i00 + 1]! * w00 + d[i10 + 1]! * w10 + d[i01 + 1]! * w01 + d[i11 + 1]! * w11),
    Math.round(d[i00 + 2]! * w00 + d[i10 + 2]! * w10 + d[i01 + 2]! * w01 + d[i11 + 2]! * w11),
    Math.round(d[i00 + 3]! * w00 + d[i10 + 3]! * w10 + d[i01 + 3]! * w01 + d[i11 + 3]! * w11),
  ];
}

export interface ForwardRenderResult {
  readonly faces: Record<CubeFaceId, RgbaBuffer>;
  readonly frontExposedRatio: number;
  readonly backExposedRatio: number;
  readonly uncoveredRatio: number;
}

/**
 * Forward-simulates a flat printable sheet image into its 6 orthographic t = 5 exterior cube faces
 * using the exact t = 5 facet table, Z-order occlusion, and paper-side polarity.
 * Image rows are top-to-bottom (row 0 = top of face v_face=1, row faceSize-1 = bottom v_face=0).
 */
export function renderForwardCubeFaces(
  flatSheet: RgbaBuffer,
  faceSize = 256,
  options?: { paperBackColor?: readonly [number, number, number] },
): ForwardRenderResult {
  const backRgb = options?.paperBackColor ?? [245, 245, 245];
  const byFace = new Map<CubeFaceId, InflatedFacetRecord[]>();
  for (const face of CUBE_FACE_IDS) byFace.set(face, []);
  for (const rec of INFLATED_FACET_TABLE) {
    // Only consider facets whose outward normal matches the cube face (or back-facing layers if exposed)
    const n3 = normalize3(cross3(sub3(rec.p3[1], rec.p3[0]), sub3(rec.p3[2], rec.p3[0])));
    if (Math.abs(dot3(n3, CUBE_FACE_FRAMES[rec.facet.cubeFaceT5].normal)) > 0.9) {
      byFace.get(rec.facet.cubeFaceT5)!.push(rec);
    }
  }
  for (const list of byFace.values()) {
    list.sort((a, b) => b.facet.zOrderT5 - a.facet.zOrderT5);
  }

  const faces = {} as Record<CubeFaceId, RgbaBuffer>;
  let frontCount = 0;
  let backCount = 0;
  let uncoveredCount = 0;
  const totalPixels = CUBE_FACE_IDS.length * faceSize * faceSize;

  for (const face of CUBE_FACE_IDS) {
    const out = new Uint8ClampedArray(faceSize * faceSize * 4);
    const candidates = byFace.get(face)!;

    for (let row = 0; row < faceSize; row++) {
      const fv = 1 - (row + 0.5) / faceSize;
      for (let col = 0; col < faceSize; col++) {
        const fu = (col + 0.5) / faceSize;
        let hit: InflatedFacetRecord | null = null;
        let w0 = 0;
        let w1 = 0;
        let w2 = 0;

        for (const rec of candidates) {
          const a = rec.faceUVs[0];
          const b = rec.faceUVs[1];
          const c = rec.faceUVs[2];
          const e0x = b.x - a.x;
          const e0y = b.y - a.y;
          const e1x = c.x - a.x;
          const e1y = c.y - a.y;
          const denom = e0x * e1y - e0y * e1x;
          if (Math.abs(denom) < 1e-16) continue;
          const px = fu - a.x;
          const py = fv - a.y;
          const inv = 1 / denom;
          // w1 weights b (e0 = b - a), w2 weights c (e1 = c - a).
          const tw1 = (px * e1y - py * e1x) * inv;
          const tw2 = (e0x * py - e0y * px) * inv;
          const tw0 = 1 - tw1 - tw2;
          if (tw0 >= -1e-5 && tw1 >= -1e-5 && tw2 >= -1e-5) {
            hit = rec;
            w0 = tw0;
            w1 = tw1;
            w2 = tw2;
            break;
          }
        }

        const idx = (row * faceSize + col) * 4;
        if (!hit) {
          uncoveredCount++;
          out[idx] = 0;
          out[idx + 1] = 0;
          out[idx + 2] = 0;
          out[idx + 3] = 0;
        } else if (!hit.frontFacesOutward) {
          backCount++;
          out[idx] = backRgb[0];
          out[idx + 1] = backRgb[1];
          out[idx + 2] = backRgb[2];
          out[idx + 3] = 255;
        } else {
          frontCount++;
          const uvs = hit.facet.uvs;
          const su = w0 * uvs[0].x + w1 * uvs[1].x + w2 * uvs[2].x;
          const sv = w0 * uvs[0].y + w1 * uvs[1].y + w2 * uvs[2].y;
          const w = flatSheet.width;
          const h = flatSheet.height;
          const d = flatSheet.data;
          const fx = Math.max(0, Math.min(1, su)) * w - 0.5;
          const fy = Math.max(0, Math.min(1, 1 - sv)) * h - 0.5;
          const x0 = Math.max(0, Math.min(w - 1, Math.floor(fx)));
          const y0 = Math.max(0, Math.min(h - 1, Math.floor(fy)));
          const x1 = Math.max(0, Math.min(w - 1, x0 + 1));
          const y1 = Math.max(0, Math.min(h - 1, y0 + 1));
          const tx = Math.max(0, Math.min(1, fx - x0));
          const ty = Math.max(0, Math.min(1, fy - y0));
          const bi00 = (y0 * w + x0) * 4;
          const bi10 = (y0 * w + x1) * 4;
          const bi01 = (y1 * w + x0) * 4;
          const bi11 = (y1 * w + x1) * 4;
          const c00 = (1 - tx) * (1 - ty);
          const c10 = tx * (1 - ty);
          const c01 = (1 - tx) * ty;
          const c11 = tx * ty;
          out[idx] = Math.round(
            d[bi00]! * c00 + d[bi10]! * c10 + d[bi01]! * c01 + d[bi11]! * c11,
          );
          out[idx + 1] = Math.round(
            d[bi00 + 1]! * c00 + d[bi10 + 1]! * c10 + d[bi01 + 1]! * c01 + d[bi11 + 1]! * c11,
          );
          out[idx + 2] = Math.round(
            d[bi00 + 2]! * c00 + d[bi10 + 2]! * c10 + d[bi01 + 2]! * c01 + d[bi11 + 2]! * c11,
          );
          out[idx + 3] = Math.round(
            d[bi00 + 3]! * c00 + d[bi10 + 3]! * c10 + d[bi01 + 3]! * c01 + d[bi11 + 3]! * c11,
          );
        }
      }
    }

    faces[face] = { width: faceSize, height: faceSize, data: out };
  }

  return {
    faces,
    frontExposedRatio: frontCount / totalPixels,
    backExposedRatio: backCount / totalPixels,
    uncoveredRatio: uncoveredCount / totalPixels,
  };
}
