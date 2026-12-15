import { CUBE_HALF_SIZE, WATERBOMB_GRAPH } from './creasePattern.ts';
import { evaluateWaterbombPoint3D } from './kinematics.ts';
import { cross3, dot3, normalize3, pointInTriangle2D, sub3 } from './math.ts';
import type { CubeFaceId, Vec2, Vec3, WaterbombFacet } from './types.ts';

export const CUBE_FACE_IDS: readonly CubeFaceId[] = [
  'top',
  'bottom',
  'front',
  'back',
  'left',
  'right',
];

export interface CubeFaceTransform {
  readonly face: CubeFaceId;
  readonly normal: Vec3;
  readonly tangentU: Vec3;
  readonly tangentV: Vec3;
}

/**
 * Standard Cross UV Net face orientation on the inflated cube [-h, +h]^3.
 * Looking from outside each face:
 *   - top (+Y):    right=+X, up=-Z (adjacent above front)
 *   - bottom (-Y): right=+X, up=+Z (adjacent below front)
 *   - front (+Z):  right=+X, up=+Y
 *   - back (-Z):   right=-X, up=+Y
 *   - left (-X):   right=+Z, up=+Y
 *   - right (+X):  right=-Z, up=+Y
 */
export const CUBE_FACE_FRAMES: Record<CubeFaceId, CubeFaceTransform> = {
  top: {
    face: 'top',
    normal: { x: 0, y: 1, z: 0 },
    tangentU: { x: 1, y: 0, z: 0 },
    tangentV: { x: 0, y: 0, z: -1 },
  },
  bottom: {
    face: 'bottom',
    normal: { x: 0, y: -1, z: 0 },
    tangentU: { x: 1, y: 0, z: 0 },
    tangentV: { x: 0, y: 0, z: 1 },
  },
  front: {
    face: 'front',
    normal: { x: 0, y: 0, z: 1 },
    tangentU: { x: 1, y: 0, z: 0 },
    tangentV: { x: 0, y: 1, z: 0 },
  },
  back: {
    face: 'back',
    normal: { x: 0, y: 0, z: -1 },
    tangentU: { x: -1, y: 0, z: 0 },
    tangentV: { x: 0, y: 1, z: 0 },
  },
  left: {
    face: 'left',
    normal: { x: -1, y: 0, z: 0 },
    tangentU: { x: 0, y: 0, z: 1 },
    tangentV: { x: 0, y: 1, z: 0 },
  },
  right: {
    face: 'right',
    normal: { x: 1, y: 0, z: 0 },
    tangentU: { x: 0, y: 0, z: -1 },
    tangentV: { x: 0, y: 1, z: 0 },
  },
};

/** Maps a 3D point on a cube face to face-local UV in [0, 1]^2 (u right, v bottom-to-top) */
export function project3DPointToCubeFaceUV(p: Vec3, face: CubeFaceId): Vec2 {
  const f = CUBE_FACE_FRAMES[face];
  const u = (dot3(p, f.tangentU) / CUBE_HALF_SIZE + 1) * 0.5;
  const v = (dot3(p, f.tangentV) / CUBE_HALF_SIZE + 1) * 0.5;
  return { x: u, y: v };
}

/** Inverse: maps face-local UV in [0, 1]^2 on a cube face to 3D point on [-h, +h]^3 */
export function cubeFaceUVTo3DPoint(face: CubeFaceId, u: number, v: number): Vec3 {
  const f = CUBE_FACE_FRAMES[face];
  const su = (u * 2 - 1) * CUBE_HALF_SIZE;
  const sv = (v * 2 - 1) * CUBE_HALF_SIZE;
  return {
    x: f.normal.x * CUBE_HALF_SIZE + f.tangentU.x * su + f.tangentV.x * sv,
    y: f.normal.y * CUBE_HALF_SIZE + f.tangentU.y * su + f.tangentV.y * sv,
    z: f.normal.z * CUBE_HALF_SIZE + f.tangentU.z * su + f.tangentV.z * sv,
  };
}

export interface InflatedFacetRecord {
  readonly facet: WaterbombFacet;
  readonly p3: readonly [Vec3, Vec3, Vec3];
  readonly faceUVs: readonly [Vec2, Vec2, Vec2];
  readonly frontFacesOutward: boolean;
}

/**
 * Derives exact t = 5 facet transforms and front-side outward polarity directly from
 * the forward kinematic engine (single source of truth).
 */
export function buildInflatedFacetTable(): readonly InflatedFacetRecord[] {
  return WATERBOMB_GRAPH.facets.map((facet) => {
    const p0 = evaluateWaterbombPoint3D(facet.uvs[0], facet, 5, 'crisp');
    const p1 = evaluateWaterbombPoint3D(facet.uvs[1], facet, 5, 'crisp');
    const p2 = evaluateWaterbombPoint3D(facet.uvs[2], facet, 5, 'crisp');
    const n3 = normalize3(cross3(sub3(p1, p0), sub3(p2, p0)));
    const faceNormal = CUBE_FACE_FRAMES[facet.cubeFaceT5].normal;
    const frontFacesOutward = dot3(n3, faceNormal) > 0.9;
    const faceUVs: [Vec2, Vec2, Vec2] = [
      project3DPointToCubeFaceUV(p0, facet.cubeFaceT5),
      project3DPointToCubeFaceUV(p1, facet.cubeFaceT5),
      project3DPointToCubeFaceUV(p2, facet.cubeFaceT5),
    ];
    return {
      facet,
      p3: [p0, p1, p2],
      faceUVs,
      frontFacesOutward,
    };
  });
}

export const INFLATED_FACET_TABLE: readonly InflatedFacetRecord[] = buildInflatedFacetTable();

export interface FaceExposureStats {
  readonly face: CubeFaceId;
  readonly totalSamples: number;
  readonly frontOutwardSamples: number;
  readonly backOutwardSamples: number;
  readonly uncoveredSamples: number;
  readonly frontCoveragePct: number;
  readonly backExposurePct: number;
}

export interface ExposureAuditReport {
  readonly overallFrontCoveragePct: number;
  readonly overallBackExposurePct: number;
  readonly overallUncoveredPct: number;
  readonly visibleFacetCount: number;
  readonly underlayFacetCount: number;
  readonly perFace: Record<CubeFaceId, FaceExposureStats>;
}

/**
 * Programmatically samples all 6 exterior faces of the t = 5 forward-simulated mesh
 * to determine exterior visibility, occlusion, and verify 0% unintentional back-side exposure.
 */
export function auditExteriorVisibility(
  samplesPerAxis = 64,
  includeBlowholeSlit = false,
): ExposureAuditReport {
  const byFace = new Map<CubeFaceId, InflatedFacetRecord[]>();
  for (const face of CUBE_FACE_IDS) byFace.set(face, []);
  for (const rec of INFLATED_FACET_TABLE) {
    byFace.get(rec.facet.cubeFaceT5)!.push(rec);
  }
  // Sort highest zOrderT5 first so the topmost physical layer wins occlusion
  for (const list of byFace.values()) {
    list.sort((a, b) => b.facet.zOrderT5 - a.facet.zOrderT5);
  }

  const perFace = {} as Record<CubeFaceId, FaceExposureStats>;
  let sumTotal = 0;
  let sumFront = 0;
  let sumBack = 0;
  let sumUncovered = 0;

  for (const face of CUBE_FACE_IDS) {
    const candidates = byFace.get(face)!;
    let frontCount = 0;
    let backCount = 0;
    let uncoveredCount = 0;
    const total = samplesPerAxis * samplesPerAxis;

    for (let iy = 0; iy < samplesPerAxis; iy++) {
      const fv = (iy + 0.5) / samplesPerAxis;
      for (let ix = 0; ix < samplesPerAxis; ix++) {
        const fu = (ix + 0.5) / samplesPerAxis;
        // Optional tiny physical blowhole slit at center of bottom face (1.5% radius)
        if (includeBlowholeSlit && face === 'bottom') {
          const dx = fu - 0.5;
          const dy = fv - 0.5;
          if (dx * dx + dy * dy < 0.015 * 0.015) {
            uncoveredCount++;
            continue;
          }
        }
        let hit: InflatedFacetRecord | null = null;
        for (const rec of candidates) {
          const res = pointInTriangle2D(
            fu,
            fv,
            rec.faceUVs[0],
            rec.faceUVs[1],
            rec.faceUVs[2],
            1e-5,
          );
          if (res.inside) {
            hit = rec;
            break;
          }
        }
        if (!hit) {
          uncoveredCount++;
        } else if (hit.frontFacesOutward) {
          frontCount++;
        } else {
          backCount++;
        }
      }
    }

    perFace[face] = {
      face,
      totalSamples: total,
      frontOutwardSamples: frontCount,
      backOutwardSamples: backCount,
      uncoveredSamples: uncoveredCount,
      frontCoveragePct: (frontCount / total) * 100,
      backExposurePct: (backCount / total) * 100,
    };
    sumTotal += total;
    sumFront += frontCount;
    sumBack += backCount;
    sumUncovered += uncoveredCount;
  }

  let visibleFacetCount = 0;
  let underlayFacetCount = 0;
  for (const rec of INFLATED_FACET_TABLE) {
    if (rec.facet.visibleAtT5) visibleFacetCount++;
    else if (rec.facet.isUnderlayT5) underlayFacetCount++;
  }

  return {
    overallFrontCoveragePct: (sumFront / sumTotal) * 100,
    overallBackExposurePct: (sumBack / sumTotal) * 100,
    overallUncoveredPct: (sumUncovered / sumTotal) * 100,
    visibleFacetCount,
    underlayFacetCount,
    perFace,
  };
}
