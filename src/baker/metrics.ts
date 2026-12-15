import { CUBE_FACE_IDS, type CubeFaceId, type RgbaBuffer } from '../origami/index.ts';
import type { CubeTextureFaces } from './samplers.ts';

export interface FaceComparisonMetrics {
  readonly face: CubeFaceId;
  readonly ssim: number;
  readonly rmse: number;
  readonly bestSymmetryIndex: number; // 0 = exact identity (rot 0, no flip)
  readonly secondBestSsim: number;
}

export interface RoundTripVerificationReport {
  readonly meanSsim: number;
  readonly minSsim: number;
  readonly maxRmse: number;
  readonly allIdenticalOrientation: boolean;
  readonly edgeContinuityMaxError: number;
  readonly perFace: Record<CubeFaceId, FaceComparisonMetrics>;
}

function lumaAt(buf: RgbaBuffer, row: number, col: number): number {
  const idx = (row * buf.width + col) * 4;
  return 0.299 * buf.data[idx]! + 0.587 * buf.data[idx + 1]! + 0.114 * buf.data[idx + 2]!;
}

/** Computes global structural similarity (SSIM) over 8x8 windows on two equal-sized RGBA images */
export function computeSsim(
  a: RgbaBuffer,
  b: RgbaBuffer,
  symIndex = 0,
): { ssim: number; rmse: number } {
  const w = a.width;
  const h = a.height;
  const C1 = 6.5025; // (0.01 * 255)^2
  const C2 = 58.5225; // (0.03 * 255)^2

  // Transform coordinates in b according to dihedral symmetry symIndex in 0..7
  // symIndex: bit 2 = flip horizontal, bits 0..1 = 90deg CW rotations
  const mapCoord = (row: number, col: number): [number, number] => {
    let r = row;
    let c = col;
    if (symIndex & 4) c = w - 1 - c;
    const rot = symIndex & 3;
    for (let k = 0; k < rot; k++) {
      const nr = c;
      const nc = h - 1 - r;
      r = nr;
      c = nc;
    }
    return [r, c];
  };

  let sqErrSum = 0;
  const totalPixels = w * h;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const [br, bc] = mapCoord(r, c);
      const ia = (r * w + c) * 4;
      const ib = (br * w + bc) * 4;
      const dr = a.data[ia]! - b.data[ib]!;
      const dg = a.data[ia + 1]! - b.data[ib + 1]!;
      const db = a.data[ia + 2]! - b.data[ib + 2]!;
      sqErrSum += (dr * dr + dg * dg + db * db) / 3;
    }
  }
  const rmse = Math.sqrt(sqErrSum / totalPixels);

  const win = 8;
  let ssimSum = 0;
  let winCount = 0;
  for (let r0 = 0; r0 + win <= h; r0 += win) {
    for (let c0 = 0; c0 + win <= w; c0 += win) {
      let muA = 0;
      let muB = 0;
      for (let dr = 0; dr < win; dr++) {
        for (let dc = 0; dc < win; dc++) {
          const r = r0 + dr;
          const c = c0 + dc;
          const [br, bc] = mapCoord(r, c);
          muA += lumaAt(a, r, c);
          muB += lumaAt(b, br, bc);
        }
      }
      const n = win * win;
      muA /= n;
      muB /= n;

      let varA = 0;
      let varB = 0;
      let cov = 0;
      for (let dr = 0; dr < win; dr++) {
        for (let dc = 0; dc < win; dc++) {
          const r = r0 + dr;
          const c = c0 + dc;
          const [br, bc] = mapCoord(r, c);
          const da = lumaAt(a, r, c) - muA;
          const db = lumaAt(b, br, bc) - muB;
          varA += da * da;
          varB += db * db;
          cov += da * db;
        }
      }
      varA /= n - 1;
      varB /= n - 1;
      cov /= n - 1;

      const num = (2 * muA * muB + C1) * (2 * cov + C2);
      const den = (muA * muA + muB * muB + C1) * (varA + varB + C2);
      ssimSum += num / den;
      winCount++;
    }
  }

  return { ssim: winCount > 0 ? ssimSum / winCount : 0, rmse };
}

/**
 * Evaluates SSIM, RMSE, all 8 dihedral orientation symmetries (detecting mirrors/rotations),
 * and edge continuity across all 12 cube edges.
 */
export function evaluateRoundTripFaces(
  groundTruth: CubeTextureFaces,
  simulated: CubeTextureFaces,
): RoundTripVerificationReport {
  const perFace = {} as Record<CubeFaceId, FaceComparisonMetrics>;
  let sumSsim = 0;
  let minSsim = 1;
  let maxRmse = 0;
  let allIdenticalOrientation = true;

  for (const face of CUBE_FACE_IDS) {
    const gt = groundTruth[face];
    const sim = simulated[face];
    let bestSym = 0;
    let bestSsim = -1;
    let secondSsim = -1;
    let idSsim = 0;
    let idRmse = 0;

    for (let sym = 0; sym < 8; sym++) {
      const { ssim, rmse } = computeSsim(gt, sim, sym);
      if (sym === 0) {
        idSsim = ssim;
        idRmse = rmse;
      }
      if (ssim > bestSsim) {
        secondSsim = bestSsim;
        bestSsim = ssim;
        bestSym = sym;
      } else if (ssim > secondSsim) {
        secondSsim = ssim;
      }
    }

    if (bestSym !== 0) allIdenticalOrientation = false;
    perFace[face] = {
      face,
      ssim: idSsim,
      rmse: idRmse,
      bestSymmetryIndex: bestSym,
      secondBestSsim: secondSsim,
    };
    sumSsim += idSsim;
    minSsim = Math.min(minSsim, idSsim);
    maxRmse = Math.max(maxRmse, idRmse);
  }

  // Check color continuity across all 12 cube edges on the simulated faces
  const N = simulated.front.width;
  const inset = 2;
  type EdgeSample = (t: number) => [number, number, number];
  const sampleAt = (buf: RgbaBuffer, row: number, col: number): [number, number, number] => {
    const r = Math.max(0, Math.min(buf.height - 1, Math.round(row)));
    const c = Math.max(0, Math.min(buf.width - 1, Math.round(col)));
    const i = (r * buf.width + c) * 4;
    return [buf.data[i]!, buf.data[i + 1]!, buf.data[i + 2]!];
  };
  const topEdge = (f: CubeFaceId): EdgeSample => (t) => sampleAt(simulated[f], inset, t * (N - 1));
  const botEdge = (f: CubeFaceId): EdgeSample => (t) => sampleAt(simulated[f], N - 1 - inset, t * (N - 1));
  const leftEdge = (f: CubeFaceId): EdgeSample => (t) => sampleAt(simulated[f], t * (N - 1), inset);
  const rightEdge = (f: CubeFaceId): EdgeSample => (t) => sampleAt(simulated[f], t * (N - 1), N - 1 - inset);
  const rev = (fn: EdgeSample): EdgeSample => (t) => fn(1 - t);

  const edgePairs: [EdgeSample, EdgeSample][] = [
    // Top face 4 edges
    [botEdge('top'), topEdge('front')],
    [topEdge('top'), rev(topEdge('back'))],
    [leftEdge('top'), topEdge('left')],
    [rightEdge('top'), rev(topEdge('right'))],
    // Bottom face 4 edges
    [topEdge('bottom'), botEdge('front')],
    [botEdge('bottom'), rev(botEdge('back'))],
    [leftEdge('bottom'), rev(botEdge('left'))],
    [rightEdge('bottom'), botEdge('right')],
    // 4 vertical edges
    [rightEdge('left'), leftEdge('front')],
    [rightEdge('front'), leftEdge('right')],
    [rightEdge('right'), leftEdge('back')],
    [rightEdge('back'), leftEdge('left')],
  ];

  let edgeContinuityMaxError = 0;
  for (const [edgeA, edgeB] of edgePairs) {
    let errSum = 0;
    const steps = 32;
    for (let s = 2; s < steps - 2; s++) {
      const t = s / (steps - 1);
      const a = edgeA(t);
      const b = edgeB(t);
      errSum += (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3;
    }
    edgeContinuityMaxError = Math.max(edgeContinuityMaxError, errSum / (steps - 4));
  }

  return {
    meanSsim: sumSsim / CUBE_FACE_IDS.length,
    minSsim,
    maxRmse,
    allIdenticalOrientation,
    edgeContinuityMaxError,
    perFace,
  };
}
