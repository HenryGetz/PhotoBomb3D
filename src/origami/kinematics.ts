import { CUBE_HALF_SIZE, WATERBOMB_GRAPH } from './creasePattern.ts';
import {
  clamp01,
  cross3,
  dot3,
  lerp3,
  normalize3,
  rotatePointAroundAxis,
  smoothstep01,
  sub3,
  vec3,
} from './math.ts';
import type { FoldMeshState, InflationMode, Vec2, Vec3, WaterbombFacet } from './types.ts';

const PAPER_THICKNESS = 0.0026;

function clampFloat(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function isSheetPerimeterEdge(uv0: Vec2, uv1: Vec2): boolean {
  const eps = 1e-4;
  return (
    (Math.abs(uv0.x) < eps && Math.abs(uv1.x) < eps) ||
    (Math.abs(uv0.x - 1) < eps && Math.abs(uv1.x - 1) < eps) ||
    (Math.abs(uv0.y) < eps && Math.abs(uv1.y) < eps) ||
    (Math.abs(uv0.y - 1) < eps && Math.abs(uv1.y - 1) < eps)
  );
}

function computeRealPaperAo(
  facet: WaterbombFacet,
  uv0: Vec2,
  t: number,
  inflationMode: InflationMode,
): number {
  if (inflationMode !== 'real_paper' || t <= 4) return 1.0;
  const s5 = smoothstep01(clamp01(t - 4));
  if (!facet.visibleAtT5) {
    return 1.0 * (1 - s5) + 0.3 * s5;
  }
  const baseName = facet.name.slice(3);
  if (baseName.startsWith('Side_Center')) {
    const diagDist = clamp01((uv0.x - 0.375 - (uv0.y - 0.625)) / 0.048);
    const centerProx = clamp01((uv0.y - 0.625) / 0.125);
    const valleyAo = Math.min(
      0.74 + 0.26 * smoothstep01(diagDist),
      1.0 - 0.16 * smoothstep01(centerProx),
    );
    return 1.0 * (1 - s5) + valleyAo * s5;
  }
  if (baseName === 'Side_Bot') {
    const slitProx = clamp01(1 - uv0.x / 0.032) * clamp01((uv0.y - 0.625) / 0.125);
    const tipAo = 1.0 - 0.14 * smoothstep01(slitProx);
    return 1.0 * (1 - s5) + tipAo * s5;
  }
  return 1.0;
}

/** Emits a two-strip beveled cardstock thickness wall connecting front edge (f0->f1) to offset back edge (b0->b1). */
function appendBeveledThicknessEdge(
  edgePosOut: number[],
  edgeNormOut: number[],
  f0: Vec3,
  f1: Vec3,
  b0: Vec3,
  b1: Vec3,
  n0: Vec3,
  n1: Vec3,
  pOpp: Vec3,
): void {
  const eVec = sub3(f1, f0);
  if (dot3(eVec, eVec) < 1e-12) return;
  const t0 = Math.hypot(f0.x - b0.x, f0.y - b0.y, f0.z - b0.z);
  const t1 = Math.hypot(f1.x - b1.x, f1.y - b1.y, f1.z - b1.z);
  const localThickness = 0.5 * (t0 + t1);
  if (localThickness < 1e-6) return;
  const nAvg = normalize3(vec3(n0.x + n1.x, n0.y + n1.y, n0.z + n1.z));
  let perp = normalize3(cross3(nAvg, eVec));
  if (dot3(perp, sub3(pOpp, f0)) > 0) {
    perp = vec3(-perp.x, -perp.y, -perp.z);
  }
  const bevelW = localThickness * 0.26;
  const bevelD = localThickness * 0.22;
  const m0 = vec3(
    f0.x + perp.x * bevelW - n0.x * bevelD,
    f0.y + perp.y * bevelW - n0.y * bevelD,
    f0.z + perp.z * bevelW - n0.z * bevelD,
  );
  const m1 = vec3(
    f1.x + perp.x * bevelW - n1.x * bevelD,
    f1.y + perp.y * bevelW - n1.y * bevelD,
    f1.z + perp.z * bevelW - n1.z * bevelD,
  );
  const pushTri = (a: Vec3, b: Vec3, c: Vec3, outHint: Vec3) => {
    let pb = b;
    let pc = c;
    let rawN = cross3(sub3(pb, a), sub3(pc, a));
    if (dot3(rawN, outHint) < 0) {
      pb = c;
      pc = b;
      rawN = cross3(sub3(pb, a), sub3(pc, a));
    }
    const triN = dot3(rawN, rawN) > 1e-14 ? normalize3(rawN) : normalize3(outHint);
    edgePosOut.push(a.x, a.y, a.z, pb.x, pb.y, pb.z, pc.x, pc.y, pc.z);
    edgeNormOut.push(triN.x, triN.y, triN.z, triN.x, triN.y, triN.z, triN.x, triN.y, triN.z);
  };
  const shoulderOut = vec3(
    perp.x * 0.65 + nAvg.x * 0.76,
    perp.y * 0.65 + nAvg.y * 0.76,
    perp.z * 0.65 + nAvg.z * 0.76,
  );
  // Top cardstock shoulder bevel
  pushTri(f0, f1, m1, shoulderOut);
  pushTri(f0, m1, m0, shoulderOut);
  // Vertical cut-paper core wall
  pushTri(m0, m1, b1, perp);
  pushTri(m0, b1, b0, perp);
}

/**
 * Computes exact 3D vertex positions (in normalized units where flat sheet is 1 x 1
 * and crisp cube is [-1/8, +1/8]^3) for any facet at stage t in [0, 5].
 *
 * All 4 octants are derived strictly by symmetry from Octant 0 (u in [0, 1/2], v in [1/2, 1]).
 */
function evalOctant0Stage01(uv: Vec2, isT: boolean, s1: number): Vec3 {
  const phi = s1 * (Math.PI / 2);
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  // Exact 1-DOF Waterbomb spherical linkage: tan(psi / 2) = sin(phi)
  const psi = 2 * Math.atan(sinPhi);
  const sinPsi = Math.sin(psi);
  const cosPsi = Math.cos(psi);
  const yApex = 0.25 * sinPhi;

  if (isT) {
    const dv = uv.y - 0.5;
    return {
      x: uv.x - 0.5,
      y: yApex - dv * sinPhi,
      z: -dv * cosPhi,
    };
  }
  const du = 0.5 - uv.x;
  const dv = uv.y - 0.5;
  const vLx = -cosPsi;
  const vLy = -sinPsi;
  const wLTx = -1 + cosPsi;
  const wLTy = -sinPhi + sinPsi;
  const wLTz = -cosPhi;
  return {
    x: du * vLx + dv * wLTx,
    y: yApex + du * vLy + dv * wLTy,
    z: dv * wLTz,
  };
}

interface FacetFoldFlags {
  readonly isT: boolean;
  readonly isFlapStage2: boolean;
  readonly isOuterWingStage3: boolean;
  readonly isTuck4a: boolean;
  readonly isTuck4b: boolean;
}

function getFacetFoldFlags(baseName: string): FacetFoldFlags {
  const isT =
    baseName === 'Top_T' ||
    baseName.startsWith('Side_Center') ||
    baseName.startsWith('Side_Wing') ||
    baseName.startsWith('Flap_T') ||
    baseName.startsWith('Square_T') ||
    baseName === 'Tucked_Corner' ||
    baseName === 'Tucked_Tip_T';

  const isFlapStage2 =
    baseName === 'Bottom_2' ||
    baseName === 'Side_Bot' ||
    baseName.startsWith('Pocket_Inner') ||
    baseName.startsWith('Tucked_Tip') ||
    baseName.startsWith('Pocket_Outer') ||
    baseName === 'Flap_T1' ||
    baseName === 'Flap_T2' ||
    baseName === 'Flap_T3' ||
    baseName === 'Flap_T5' ||
    baseName.startsWith('Square_T') ||
    baseName === 'Tucked_Corner';

  const isOuterWingStage3 =
    baseName === 'Side_Flap' ||
    baseName.startsWith('Pocket_Outer') ||
    baseName.startsWith('Side_Wing') ||
    baseName === 'Flap_T1' ||
    baseName === 'Square_T_A';

  const isTuck4a = baseName === 'Tucked_Tip_LT2' || baseName === 'Tucked_Tip_T';
  const isTuck4b =
    baseName === 'Tucked_Tip_LT1' ||
    baseName === 'Tucked_Tip_LT2' ||
    baseName === 'Tucked_Tip_T' ||
    baseName === 'Tucked_Corner';

  return { isT, isFlapStage2, isOuterWingStage3, isTuck4a, isTuck4b };
}

/**
 * Strictly monotonic, collision-free 12-ply stack ordering during Stages 1..4 (t in [0, 4]).
 * Separations ramp up smoothly only as moving wings approach parallel (s > 0.72) so active hinges stay joined.
 */
function getFoldStackRank(baseName: string, t: number): number {
  const { isT, isFlapStage2, isOuterWingStage3, isTuck4a, isTuck4b } = getFacetFoldFlags(baseName);
  const r1 = isT ? 1 : 0;
  if (t <= 1) return r1;

  const r2 = isFlapStage2 ? (isT ? 2 : 3) : r1;
  const s2 = clamp01(t - 1);
  if (t <= 2) {
    const w2 = smoothstep01(clamp01((s2 - 0.72) / 0.28));
    return r1 * (1 - w2) + r2 * w2;
  }

  const r3 =
    baseName === 'Side_Flap' ? 7.6 : isOuterWingStage3 ? 7 - r2 : r2;
  const s3 = clamp01(t - 2);
  if (t <= 3) {
    const w3 = smoothstep01(clamp01((s3 - 0.72) / 0.28));
    return r2 * (1 - w3) + r3 * w3;
  }

  const s4 = clamp01(t - 3);
  const s4a = clamp01(s4 * 2);
  const s4b = clamp01((s4 - 0.5) * 2);

  let r35 = r3;
  if (baseName === 'Tucked_Tip_LT2') r35 = 4;
  else if (baseName === 'Tucked_Tip_T') r35 = 5;

  let r4 = r3;
  if (baseName === 'Tucked_Tip_T') r4 = 4;
  else if (baseName === 'Tucked_Tip_LT2') r4 = 5;
  else if (baseName === 'Tucked_Tip_LT1') r4 = 6;
  else if (baseName === 'Tucked_Corner') r4 = 7;
  else if (baseName === 'Side_Flap') r4 = 12.2;
  else if (isOuterWingStage3) r4 = r3 + 4;

  if (isTuck4a) {
    if (s4 <= 0.5) {
      const wa = smoothstep01(clamp01((s4a - 0.72) / 0.28));
      return r3 * (1 - wa) + r35 * wa;
    }
    const wb = smoothstep01(clamp01((s4b - 0.72) / 0.28));
    return r35 * (1 - wb) + r4 * wb;
  }
  if (isTuck4b) {
    const wb = smoothstep01(clamp01((s4b - 0.72) / 0.28));
    return r3 * (1 - wb) + r4 * wb;
  }
  if (isOuterWingStage3) {
    const wl = smoothstep01(clamp01((s4 - 0.35) / 0.35));
    return r3 * (1 - wl) + r4 * wl;
  }
  return r4;
}

/**
 * Collision-free inward recess depth order on the Back pocket stack at t = 5
 * (0 = exterior visible cube face, 1..12 = strictly ordered internal layers).
 */
function getHiddenPocketDepthT5(baseName: string): number {
  if (baseName === 'Side_Flap' || baseName === 'Side_Bot') return 0;
  if (baseName.startsWith('Side_Wing')) return 1;
  if (baseName === 'Flap_T1' || baseName === 'Square_T_A') return 2;
  if (baseName.startsWith('Pocket_Outer')) return 3;
  if (baseName === 'Tucked_Corner') return 4;
  if (baseName === 'Tucked_Tip_LT1') return 5;
  if (baseName === 'Tucked_Tip_LT2') return 6;
  if (baseName === 'Tucked_Tip_T') return 7;
  if (baseName.startsWith('Pocket_Inner')) return 8;
  if (baseName === 'Flap_T2' || baseName === 'Flap_T3' || baseName === 'Square_T_B') return 9;
  if (baseName.startsWith('Side_Center')) return 10;
  if (baseName === 'Flap_T4') return 11;
  if (baseName === 'Flap_T5') return 12;
  return 0;
}

function distToSegment3D(p: Vec3, a: Vec3, b: Vec3): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const lenSq = dx * dx + dy * dy + dz * dz;
  if (lenSq < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z);
  const u = clamp01(((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / lenSq);
  return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy), p.z - (a.z + u * dz));
}

function computeStage4MouthLift(t: number): number {
  if (t <= 3 || t >= 4) return 0;
  const s4 = clamp01(t - 3);
  const mouthRise = smoothstep01(clamp01((s4 - 0.08) / 0.44));
  const mouthClose = smoothstep01(clamp01((s4 - 0.68) / 0.32));
  return 0.145 * mouthRise * (1 - mouthClose);
}

/**
 * Spatial crease envelope in Octant 0 (0 at shared fold creases, 1 inside flat plies).
 * Uses 3D distance to creases in the z = 0 fold plane so lifted moving wings never pick up
 * phantom creases from overlapping XY projections.
 */
function computeCreaseEnvelopeOct0(
  pos: Vec3,
  posPre4b: Vec3,
  posPreMouthLift: Vec3,
  t: number,
  isRealPaper: boolean,
  isOuterWingStage3 = false,
  isMainSideFlap = false,
): number {
  if (t <= 0.01) return 0;
  const margin = isRealPaper ? 0.052 : 0.008;
  let d = Infinity;
  if (t <= 1.05) {
    d = Math.min(d, distToSegment3D(pos, vec3(0, 0.25, 0), vec3(-0.5, -0.25, 0)));
  } else if (t <= 4) {
    d = Math.min(d, distToSegment3D(pos, vec3(0, 0.25, 0), vec3(-0.25, 0, 0)));
  }
  if (t > 1 && t <= 4) {
    d = Math.min(d, distToSegment3D(pos, vec3(0, -0.25, 0), vec3(-0.25, 0, 0)));
  }
  if (t > 2 && t <= 4) {
    d = Math.min(d, distToSegment3D(pos, vec3(-0.125, -0.125, 0), vec3(-0.125, 0.125, 0)));
    d = Math.min(
      d,
      distToSegment3D(posPreMouthLift, vec3(-0.125, 0.125, 0), vec3(0, 0, 0)),
    );
  }
  if (t > 3 && t <= 4 && !isOuterWingStage3) {
    if (t <= 3.6) {
      d = Math.min(d, distToSegment3D(pos, vec3(-0.125, 0.125, 0), vec3(0, 0.125, 0)));
    }
    if (t > 3.5 && t < 4) {
      d = Math.min(d, distToSegment3D(posPre4b, vec3(-0.125, 0.125, 0), vec3(0, 0.125, 0)));
    }
  }
  if (!Number.isFinite(d)) return 1;
  if (!isRealPaper || t <= 2.15) return clamp01(d / margin);
  const w3 = smoothstep01(clamp01((t - 2.15) / 0.5));
  if (isMainSideFlap) {
    const uFlap = clamp01(d / (margin * (1 - 0.31 * w3)));
    const pFlap = Math.pow(uFlap, 0.72);
    return clamp01(d / margin) * (1 - w3) + pFlap * w3;
  }
  const deadband = 0.013 * w3;
  return clamp01((d - deadband) / Math.max(1e-6, margin - deadband));
}

/**
 * Computes pure-normal hinge-rotated ply midline offset in Octant 0 during Stages 0..4 (t <= 4).
 * Always points strictly along the rotating wing's local surface normal so paper plies never
 * stretch in-plane (<0.5% rigid edge distortion) and never Z-fight at 90-degree vertical poses.
 */
function computeConcentricMidOffsetOct0(
  baseName: string,
  t: number,
  tLocal: number,
  foldStep: number,
  sep: number,
  sepScale: number,
  visualPocketTuck = false,
): Vec3 {
  const { isT, isFlapStage2, isOuterWingStage3, isTuck4a, isTuck4b } = getFacetFoldFlags(baseName);
  const step = foldStep * sep;
  const r1 = isT ? 1 : 0;

  if (t <= 1) {
    return vec3(0, 0, -(0.5 * tLocal + r1 * step) * sepScale);
  }

  const r2 = isFlapStage2 ? (isT ? 2 : 3) : r1;
  if (t <= 2) {
    if (!isFlapStage2) {
      return vec3(0, 0, -(0.5 * tLocal + r1 * step));
    }
    const s2 = clamp01(t - 1);
    const axis = normalize3(vec3(-0.25, 0.25, 0));
    const nRot = rotatePointAroundAxis(vec3(0, 0, -1), vec3(0, 0, 0), axis, -s2 * Math.PI);
    const signedDist = 0.5 * tLocal * Math.cos(Math.PI * s2) + (r1 * (1 - s2) - r2 * s2) * step;
    return vec3(nRot.x * signedDist, nRot.y * signedDist, nRot.z * signedDist);
  }

  const r3 =
    baseName === 'Side_Flap' ? 7.6 : isOuterWingStage3 ? 7 - r2 : r2;
  if (t <= 3) {
    if (!isOuterWingStage3) {
      return vec3(0, 0, -(0.5 * tLocal + r2 * step));
    }
    const s3 = clamp01(t - 2);
    const nRot = rotatePointAroundAxis(
      vec3(0, 0, -1),
      vec3(0, 0, 0),
      vec3(0, -1, 0),
      s3 * Math.PI,
    );
    const signedDist = 0.5 * tLocal * Math.cos(Math.PI * s3) + (r2 * (1 - s3) - r3 * s3) * step;
    return vec3(nRot.x * signedDist, nRot.y * signedDist, nRot.z * signedDist);
  }

  const s4 = clamp01(t - 3);
  const s4a = clamp01(s4 * 2);
  const s4b = clamp01((s4 - 0.5) * 2);

  if (isOuterWingStage3) {
    const wl = smoothstep01(clamp01((s4 - 0.35) / 0.35));
    const rOuterTarget = baseName === 'Side_Flap' ? 12.2 : r3 + 4;
    const rOuter = r3 * (1 - wl) + rOuterTarget * wl;
    const mouthLiftAngle = computeStage4MouthLift(t) * Math.PI;
    const dist = 0.5 * tLocal + rOuter * step;
    return vec3(-Math.sin(mouthLiftAngle) * dist, 0, -Math.cos(mouthLiftAngle) * dist);
  }

  let r35 = r3;
  if (baseName === 'Tucked_Tip_LT2') r35 = 4;
  else if (baseName === 'Tucked_Tip_T') r35 = 5;

  if (s4 <= 0.5) {
    if (!isTuck4a) {
      return vec3(0, 0, -(0.5 * tLocal + r3 * step));
    }
    const nRot = rotatePointAroundAxis(
      vec3(0, 0, -1),
      vec3(0, 0, 0),
      vec3(1, 0, 0),
      -s4a * Math.PI,
    );
    const signedDist =
      0.5 * tLocal * Math.cos(Math.PI * s4a) + (r3 * (1 - s4a) - r35 * s4a) * step;
    return vec3(nRot.x * signedDist, nRot.y * signedDist, nRot.z * signedDist);
  }

  if (!isTuck4b) {
    return vec3(0, 0, -(0.5 * tLocal + r3 * step));
  }

  // All 4 Tucked_* plies share exact pair sum r35 + r4 = 9: T(5->4), LT2(4->5), LT1(3->6), Corner(2->7)
  const r4 = 9 - r35;
  const sTuck = visualPocketTuck ? smoothstep01(s4b) : s4b;
  const diagAxis = normalize3(vec3(0.125, -0.125, 0));
  const nRot = rotatePointAroundAxis(vec3(0, 0, -1), vec3(0, 0, 0), diagAxis, -sTuck * Math.PI);
  const signedDist = 0.5 * tLocal * Math.cos(Math.PI * sTuck) + (r35 * (1 - sTuck) - r4 * sTuck) * step;
  return vec3(nRot.x * signedDist, nRot.y * signedDist, nRot.z * signedDist);
}

function evalOctant0Unexploded(
  uv: Vec2,
  facet: WaterbombFacet,
  t: number,
  inflationMode: InflationMode,
  visualPocketTuck = false,
): {
  pos: Vec3;
  posPreS4b: Vec3;
  posPreMouthLift: Vec3;
  layerRank: number;
  normalOutHint: Vec3;
  smoothNormal: Vec3;
} {
  const role = facet.role;
  const baseName = facet.name.slice(3); // Strip "O0_" / "O1_" etc.
  const { isT, isFlapStage2, isOuterWingStage3, isTuck4b } = getFacetFoldFlags(baseName);

  // Stage 0 -> 1: Flat sheet -> Waterbomb Base
  if (t <= 1) {
    const s1 = clamp01(t);
    const pos = evalOctant0Stage01(uv, isT, s1);
    const layerRank = getFoldStackRank(baseName, t);
    return {
      pos,
      posPreS4b: pos,
      posPreMouthLift: pos,
      layerRank,
      normalOutHint: vec3(0, 0, -1),
      smoothNormal: vec3(0, 0, -1),
    };
  }

  // Exact t = 1 position
  let p = evalOctant0Stage01(uv, isT, 1);

  // Stage 1 -> 2: Diamond stage (rotate corner C=(0,1) up to apex across M-P)
  const s2 = clamp01(t - 1);
  if (isFlapStage2 && s2 > 0) {
    const m1 = vec3(0, -0.25, 0);
    const p1 = vec3(-0.25, 0, 0);
    const axis = normalize3(sub3(p1, m1));
    p = rotatePointAroundAxis(p, m1, axis, -s2 * Math.PI);
  }

  if (t <= 2) {
    return {
      pos: p,
      posPreS4b: p,
      posPreMouthLift: p,
      layerRank: getFoldStackRank(baseName, t),
      normalOutHint: vec3(0, 0, -1),
      smoothNormal: vec3(0, 0, -1),
    };
  }

  // Stage 2 -> 3: Pocket stage (rotate outer diamond wing x <= -1/8 inward across x = -1/8)
  // During s4 (t in 3..4), gently part the pocket flap outward ~26 deg so the tucked tip slides cleanly inside.
  const s3 = clamp01(t - 2);
  const s4 = clamp01(t - 3);
  const s4a = clamp01(s4 * 2);
  const s4b = clamp01((s4 - 0.5) * 2);
  const s3MouthLift = computeStage4MouthLift(t);

  const posPreMouthLift =
    isOuterWingStage3 && s3 > 0
      ? rotatePointAroundAxis(p, vec3(-0.125, 0, 0), vec3(0, -1, 0), s3 * Math.PI)
      : p;

  if (isOuterWingStage3 && s3 > 0) {
    p = rotatePointAroundAxis(
      p,
      vec3(-0.125, 0, 0),
      vec3(0, -1, 0),
      (s3 - s3MouthLift) * Math.PI,
    );
  }

  if (t <= 3) {
    return {
      pos: p,
      posPreS4b: p,
      posPreMouthLift,
      layerRank: getFoldStackRank(baseName, t),
      normalOutHint: vec3(0, 0, -1),
      smoothNormal: vec3(0, 0, -1),
    };
  }

  // Stage 3 -> 4: Tip tucking (3..3.5 fold down across y = +1/8; 3.5..4 tuck into pocket across (-1/8,+1/8)-(0,0))
  if (baseName === 'Tucked_Tip_LT2' || baseName === 'Tucked_Tip_T') {
    p = rotatePointAroundAxis(p, vec3(-0.125, 0.125, 0), vec3(1, 0, 0), -s4a * Math.PI);
  }
  const posPreS4b = p;
  if (isTuck4b) {
    const diagOrigin = vec3(-0.125, 0.125, 0);
    const diagAxis = normalize3(vec3(0.125, -0.125, 0));
    if (visualPocketTuck && t > 3.5 && t < 4) {
      const p40 = rotatePointAroundAxis(posPreS4b, diagOrigin, diagAxis, -Math.PI);
      const sTuck = smoothstep01(s4b);
      const wXY = 0.5 * (1 - Math.cos(sTuck * Math.PI));
      const xTuck = posPreS4b.x * (1 - wXY) + p40.x * wXY;
      const yTuck = posPreS4b.y * (1 - wXY) + p40.y * wXY;
      const d0 = Math.max(0, (posPreS4b.x + posPreS4b.y) / Math.SQRT2);
      const uNorm = clamp01(d0 / (0.125 / Math.SQRT2));
      const hingeTaper = clamp01((xTuck + 0.125) / 0.055);
      const zTuck = -0.014 * Math.sin(sTuck * Math.PI) * uNorm * hingeTaper;
      p = vec3(xTuck, yTuck, zTuck);
    } else {
      p = rotatePointAroundAxis(p, diagOrigin, diagAxis, -s4b * Math.PI);
    }
  }

  if (t <= 4) {
    return {
      pos: p,
      posPreS4b,
      posPreMouthLift: isOuterWingStage3 ? posPreMouthLift : p,
      layerRank: getFoldStackRank(baseName, t),
      normalOutHint: vec3(0, 0, -1),
      smoothNormal: vec3(0, 0, -1),
    };
  }

  // Stage 4 -> 5: Rigidly hinged inflation from tucked flat form to 3D cube (and optional soft balloon bulge)
  const s5 = clamp01(t - 4);
  const sOpen = smoothstep01(clamp01(s5 / 0.82));
  const beta = sOpen * (Math.PI / 2);
  const sinB = Math.sin(beta);
  const cosB = Math.cos(beta);

  let normalOutHint = vec3(0, 0, -1);
  let p5Ref = vec3(p.x, p.y, -CUBE_HALF_SIZE);

  if (role === 'top') {
    const p4 = p;
    const p5 = vec3(uv.x - 0.5, CUBE_HALF_SIZE, 0.5 - uv.y);
    p5Ref = p5;
    p = vec3(
      p4.x + (p5.x - p4.x) * (1 - cosB),
      CUBE_HALF_SIZE + (p4.y - CUBE_HALF_SIZE) * cosB,
      p5.z * sinB,
    );
    normalOutHint = vec3(0, 1, 0);
  } else if (role === 'left') {
    const p4 = p;
    const p5 = vec3(-CUBE_HALF_SIZE, uv.x - 0.25, 0.5 - uv.y);
    p5Ref = p5;
    p = vec3(
      p4.x + (p5.x - p4.x) * (1 - cosB),
      p5.y,
      p5.z * sinB,
    );
    normalOutHint = vec3(-1, 0, 0);
  } else if (role === 'bottom') {
    const p4 = p;
    const p5 = vec3(-uv.x, -CUBE_HALF_SIZE, 0.5 - uv.y);
    p5Ref = p5;
    p = vec3(
      p4.x + (p5.x - p4.x) * (1 - cosB),
      -CUBE_HALF_SIZE + (p4.y + CUBE_HALF_SIZE) * cosB,
      p5.z * sinB,
    );
    normalOutHint = vec3(0, -1, 0);
  } else if (baseName === 'Flap_T4' || baseName === 'Flap_T5') {
    // Rotate Flap_T4/T5 rigidly around y = -h with radius dy so edge distortion stays 0.00%
    // and z <= 0 for all s5 in [0, 1] (never colliding with Octant 2/3 across z = 0).
    const p4 = p;
    const dy = Math.max(0, -CUBE_HALF_SIZE - p4.y);
    const theta =
      s5 <= 0.82
        ? beta
        : Math.PI / 2 + smoothstep01((s5 - 0.82) / 0.18) * (Math.PI / 2);
    p = vec3(
      p4.x,
      -CUBE_HALF_SIZE - dy * Math.cos(theta),
      -CUBE_HALF_SIZE * sinB + dy * Math.sin(theta),
    );
    p5Ref = vec3(p.x, p.y, -CUBE_HALF_SIZE);
    normalOutHint = vec3(0, 0, -1);
  } else {
    p = vec3(p.x, p.y, -CUBE_HALF_SIZE * sinB);
    p5Ref = vec3(p.x, p.y, -CUBE_HALF_SIZE);
    normalOutHint = vec3(0, 0, -1);
  }

  // Optional Soft Inflated Balloon or Real-Paper Physical Cardstock Mode
  let smoothNormal = normalOutHint;
  if ((inflationMode === 'balloon' || inflationMode === 'real_paper') && s5 > 0) {
    const isReal = inflationMode === 'real_paper';
    const bulgeAmp = (isReal ? 0.0165 : 0.022) * smoothstep01(s5);
    const cornerPull = 1 - (isReal ? 0.025 : 0.045) * smoothstep01(s5);
    const h = CUBE_HALF_SIZE;
    // Use target cube face UV parameters (p5Ref) so cube-edge hinges remain zero-puff & welded during 4..5
    const ax = clamp01(Math.abs(p5Ref.x) / h);
    const ay = clamp01(Math.abs(p5Ref.y) / h);
    const az = clamp01(Math.abs(p5Ref.z) / h);
    const halfPi = Math.PI / 2;
    const slopeScale = bulgeAmp * (halfPi / (h * cornerPull));
    let puff = 0;
    let gx = 0;
    let gy = 0;
    let gz = 0;
    if (Math.abs(normalOutHint.y) > 0.5) {
      const cx = Math.cos(ax * halfPi);
      const cz = Math.cos(az * halfPi);
      puff = cx * cz;
      gx = -slopeScale * Math.sin(ax * halfPi) * Math.sign(p5Ref.x) * cz;
      gz = -slopeScale * Math.sin(az * halfPi) * Math.sign(p5Ref.z) * cx;
      smoothNormal = normalize3(vec3(-gx, Math.sign(normalOutHint.y), -gz));
    } else if (Math.abs(normalOutHint.x) > 0.5) {
      const cy = Math.cos(ay * halfPi);
      const cz = Math.cos(az * halfPi);
      puff = cy * cz;
      gy = -slopeScale * Math.sin(ay * halfPi) * Math.sign(p5Ref.y) * cz;
      gz = -slopeScale * Math.sin(az * halfPi) * Math.sign(p5Ref.z) * cy;
      smoothNormal = normalize3(vec3(Math.sign(normalOutHint.x), -gy, -gz));
    } else {
      const cx = Math.cos(ax * halfPi);
      const cy = Math.cos(ay * halfPi);
      puff = cx * cy;
      gx = -slopeScale * Math.sin(ax * halfPi) * Math.sign(p5Ref.x) * cy;
      gy = -slopeScale * Math.sin(ay * halfPi) * Math.sign(p5Ref.y) * cx;
      smoothNormal = normalize3(vec3(-gx, -gy, Math.sign(normalOutHint.z)));
    }
    p = {
      x: p.x * cornerPull + normalOutHint.x * bulgeAmp * puff,
      y: p.y * cornerPull + normalOutHint.y * bulgeAmp * puff,
      z: p.z * cornerPull + normalOutHint.z * bulgeAmp * puff,
    };

    // Real Paper mode: continuous stacked pocket-flap step, center pinch, radial crease memory, and slit separation
    if (isReal && s5 > 0.05) {
      const sReal5 = smoothstep01(clamp01((s5 - 0.05) / 0.95));
      const freeX = clamp01(1 - ax);
      const freeY = clamp01(1 - ay);
      const freeZuv = clamp01((0.625 - uv.y) / 0.125);
      if (role === 'top') {
        // Closed pole retains faint 8-wedge radial X-crease ridges & center dimple pinch, fading to 0 on cube borders
        const diagProximity = 1 - clamp01(Math.abs(ax - az) / 0.32);
        const centerPinch = 1 - clamp01(Math.hypot(ax, az) / 0.36);
        const edgeFade = smoothstep01(clamp01((1 - Math.max(ax, az)) / 0.12));
        const creaseRelief =
          (0.00085 * smoothstep01(diagProximity) * (1 - centerPinch * 0.6) -
            0.0012 * smoothstep01(centerPinch)) *
          edgeFade *
          sReal5;
        p = {
          x: p.x,
          y: p.y + normalOutHint.y * creaseRelief,
          z: p.z,
        };
      } else if (baseName.startsWith('Side_Center')) {
        const centerW = clamp01((uv.y - 0.625) / 0.125);
        const edgeXFade = smoothstep01(clamp01(freeX / 0.12));
        p = {
          x: p.x,
          y: p.y,
          z: p.z - normalOutHint.z * 0.0026 * Math.pow(centerW, 1.08) * edgeXFade * sReal5,
        };
      } else if (baseName === 'Side_Flap') {
        const midArch = 4 * freeX * (1 - freeX);
        p = {
          x: p.x - 0.001 * Math.pow(freeX, 1.8) * sReal5,
          y: p.y,
          z:
            p.z +
            normalOutHint.z * (0.0038 * Math.pow(freeX, 0.68) + 0.0013 * midArch) * sReal5,
        };
      } else if (baseName === 'Side_Bot') {
        const slitProfileY = 0.45 + 0.55 * freeY;
        const flareW = Math.pow(freeY, 0.72) * (0.4 + 0.6 * freeX);
        p = {
          x: p.x - 0.0022 * slitProfileY * Math.pow(freeX, 1.5) * sReal5,
          y: p.y - 0.0006 * freeY * freeX * sReal5,
          z: p.z + normalOutHint.z * 0.003 * flareW * sReal5,
        };
      } else if (role === 'bottom') {
        const slitProfileZ = 0.45 + 0.55 * freeZuv;
        const xExp = 1.5 * (1 - freeZuv) + 1.45 * freeZuv;
        p = {
          x: p.x - (0.0022 * slitProfileZ + 0.0014 * freeZuv) * Math.pow(freeX, xExp) * sReal5,
          y: p.y - normalOutHint.y * 0.0022 * freeX * freeZuv * sReal5,
          z: p.z,
        };
      }
    }
  }

  return {
    pos: p,
    posPreS4b,
    posPreMouthLift: p,
    layerRank: facet.zOrderT5,
    normalOutHint,
    smoothNormal,
  };
}

function mirror3DForOctant(v: Vec3, octant: 0 | 1 | 2 | 3): Vec3 {
  return {
    x: octant === 1 || octant === 3 ? -v.x : v.x,
    y: v.y,
    z: octant === 2 || octant === 3 ? -v.z : v.z,
  };
}

function mirrorUvToOctant0(uv: Vec2, octant: 0 | 1 | 2 | 3): Vec2 {
  return {
    x: octant === 1 || octant === 3 ? 1 - uv.x : uv.x,
    y: octant === 2 || octant === 3 ? 1 - uv.y : uv.y,
  };
}

export function evaluateWaterbombPoint3D(
  uv: Vec2,
  facet: WaterbombFacet,
  t: number,
  inflationMode: InflationMode = 'crisp',
): Vec3 {
  const safeT = Number.isFinite(t) ? clampFloat(t, 0, 5) : 0;
  const uv0 = mirrorUvToOctant0(uv, facet.octant);
  const { pos } = evalOctant0Unexploded(uv0, facet, safeT, inflationMode);
  return mirror3DForOctant(pos, facet.octant);
}

/** Returns true when a triangle edge forms an open physical pocket mouth, pocket slit, or blowhole seam. */
export function isPhysicalOpenSlitEdge(facet: WaterbombFacet, uv0: Vec2, uv1: Vec2): boolean {
  const baseName = facet.name.slice(3);
  const a0 = mirrorUvToOctant0(uv0, facet.octant);
  const b0 = mirrorUvToOctant0(uv1, facet.octant);
  const qxA = Math.round(a0.x * 8);
  const qyA = Math.round(a0.y * 8);
  const qxB = Math.round(b0.x * 8);
  const qyB = Math.round(b0.y * 8);

  if (baseName === 'Side_Flap') {
    return (qxA === 2 && qyA === 6) || (qxB === 2 && qyB === 6);
  }
  if (baseName === 'Side_Bot') {
    return (qxA === 0 && qyA === 6) || (qxB === 0 && qyB === 6);
  }
  if (baseName === 'Bottom_2') {
    return qxA === 0 && qxB === 0;
  }
  return false;
}

/**
 * Evaluates the complete fold state mesh at normalized progress p in [0, 1] (mapped to t = p * 5).
 */
export function evaluateFoldMeshNormalized(
  progress: number,
  options?: {
    inflationMode?: InflationMode;
    explodeLayers?: number;
  },
): FoldMeshState {
  const safeProgress = Number.isFinite(progress) ? clamp01(progress) : 0;
  return evaluateFoldMesh(safeProgress * 5, options);
}

/**
 * Evaluates the complete fold state mesh at continuous stage t in [0, 5].
 * Uses exact 116-triangle mesh in crisp mode, 6x6 crease-continuous subdivision in Real Paper
 * fold stages t in (0, 4], and 8x8 (Real Paper) / 6x6 (Soft Balloon) smooth dome subdivision for t > 4.
 */
export function evaluateFoldMesh(
  t: number,
  options?: {
    inflationMode?: InflationMode;
    explodeLayers?: number;
  },
): FoldMeshState {
  const clampedT = Number.isFinite(t) ? clampFloat(t, 0, 5) : 0;
  const inflationMode = options?.inflationMode ?? 'crisp';
  const explodeLayers = clamp01(options?.explodeLayers ?? 0);
  const isRealPaper = inflationMode === 'real_paper';
  const thickness = isRealPaper ? PAPER_THICKNESS : 0;

  const facets = WATERBOMB_GRAPH.facets;
  const sub =
    clampedT <= 0.005
      ? 1
      : isRealPaper
        ? 8
        : clampedT > 4 && inflationMode === 'balloon'
          ? 6
          : 1;
  const subTrisPerFacet = sub * sub;
  const totalVerts = facets.length * subTrisPerFacet * 3;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const frontColors = new Float32Array(totalVerts * 3);
  const backPositions = new Float32Array(totalVerts * 3);
  const backNormals = new Float32Array(totalVerts * 3);
  const edgePosCoords: number[] = [];
  const edgeNormCoords: number[] = [];
  const boundaryLinePositions = new Float32Array(facets.length * 3 * sub * 2 * 3);
  const seamSlitCoords: number[] = [];
  const frontPolarity = new Int8Array(facets.length);

  // Layer offset magnitude: strictly exceeds PAPER_THICKNESS (0.0026) while keeping corner distortion < 0.5%
  const foldStep = (isRealPaper ? 0.003 : 0.00035) + explodeLayers * 0.016;
  const hiddenGap =
    (isRealPaper ? 0.003 : inflationMode === 'balloon' ? 0.0012 : 0.00035) +
    explodeLayers * 0.016;

  const s1Sep = smoothstep01(clamp01((clampedT - 0.78) / 0.22));
  const s5 = clamp01(clampedT - 4);
  const s5Cube = smoothstep01(clamp01(s5 / 0.22));
  const sOpen5 = smoothstep01(clamp01(s5 / 0.82));
  const beta5 = sOpen5 * (Math.PI / 2);
  const sinB5 = Math.sin(beta5);
  const cosB5 = Math.cos(beta5);
  const cavityCap = Math.max(0, 0.62 * CUBE_HALF_SIZE * sinB5);
  const maxStackDepth = 12 * hiddenGap + thickness;
  const cavityScale =
    explodeLayers > 0.01 ? 1 : clamp01(cavityCap / Math.max(1e-5, maxStackDepth));
  const wallInset = 1 - 0.12 * smoothstep01(clamp01(s5 / 0.08));
  const isReal = inflationMode === 'real_paper';
  const hasPull = inflationMode === 'balloon' || isReal;
  const cornerPull5 = hasPull ? 1 - (isReal ? 0.025 : 0.045) * smoothstep01(s5) : 1;

  let vCursor = 0;
  let uvCursor = 0;
  let lineCursor = 0;

  for (let fIdx = 0; fIdx < facets.length; fIdx++) {
    const facet = facets[fIdx]!;
    const baseName = facet.name.slice(3);
    const { isOuterWingStage3, isTuck4b } = getFacetFoldFlags(baseName);
    const uvA = facet.uvs[0];
    const uvB = facet.uvs[1];
    const uvC = facet.uvs[2];

    const evalLocal = (uv: Vec2) => {
      const uv0 = mirrorUvToOctant0(uv, facet.octant);
      const res = evalOctant0Unexploded(uv0, facet, clampedT, inflationMode, true);
      return {
        uv0,
        pos0: res.pos,
        posPreS4b: res.posPreS4b,
        posPreMouthLift: res.posPreMouthLift,
        pos: mirror3DForOctant(res.pos, facet.octant),
        normalOutHint: mirror3DForOctant(res.normalOutHint, facet.octant),
        smoothNormal: mirror3DForOctant(res.smoothNormal, facet.octant),
      };
    };

    const resA = evalLocal(uvA);
    const resB = evalLocal(uvB);
    const resC = evalLocal(uvC);

    const hintOut = resA.normalOutHint;
    const baseN = normalize3(cross3(sub3(resB.pos, resA.pos), sub3(resC.pos, resA.pos)));
    const flatN = baseN.x === 0 && baseN.y === 0 && baseN.z === 0 ? hintOut : baseN;

    const foldZRef = facet.octant === 0 || facet.octant === 1 ? vec3(0, 0, -1) : vec3(0, 0, 1);
    let outwardRef = hintOut;
    if (clampedT <= 0.15) {
      outwardRef = vec3(0, 1, 0);
    } else if (clampedT < 4) {
      outwardRef = foldZRef;
    } else {
      const refBlend = smoothstep01(clamp01(s5 / 0.35));
      outwardRef = normalize3(lerp3(foldZRef, hintOut, refBlend));
    }
    const polarity: 1 | -1 = dot3(flatN, outwardRef) >= 0 ? 1 : -1;
    frontPolarity[fIdx] = polarity;

    const rank4 = getFoldStackRank(baseName, Math.min(clampedT, 4));
    const depth5 = getHiddenPocketDepthT5(baseName);
    const emitThickRim =
      thickness > 0 && (facet.visibleAtT5 || clampedT <= 4.02 || explodeLayers > 0.01);

    const slitAB = isPhysicalOpenSlitEdge(facet, uvA, uvB);
    const slitBC = isPhysicalOpenSlitEdge(facet, uvB, uvC);
    const slitCA = isPhysicalOpenSlitEdge(facet, uvC, uvA);
    const thickAB = emitThickRim && (slitAB || isSheetPerimeterEdge(uvA, uvB));
    const thickBC = emitThickRim && (slitBC || isSheetPerimeterEdge(uvB, uvC));
    const thickCA = emitThickRim && (slitCA || isSheetPerimeterEdge(uvC, uvA));

    // Helper computing per-vertex front position, optional constrained hidden back position, & local paper thickness
    const evalLayeredVertex = (
      uv: Vec2,
    ): {
      frontPos: Vec3;
      hiddenBackPos: Vec3 | null;
      localThickness: number;
      smoothNorm: Vec3;
      ao: number;
    } => {
      const pt = evalLocal(uv);
      const ao = computeRealPaperAo(facet, pt.uv0, clampedT, inflationMode);

      if (clampedT <= 0.005) {
        return {
          frontPos: pt.pos,
          hiddenBackPos: null,
          localThickness: thickness,
          smoothNorm: flatN,
          ao,
        };
      }

      if (clampedT <= 4) {
        const rawEnv = computeCreaseEnvelopeOct0(
          pt.pos0,
          pt.posPreS4b,
          pt.posPreMouthLift,
          clampedT,
          isRealPaper,
          isOuterWingStage3,
          baseName === 'Side_Flap',
        );
        const env = rawEnv + explodeLayers * (1 - rawEnv);
        const sepScale = clampedT <= 1 ? s1Sep : 1;
        const sep = sepScale * env;
        const foldThick = explodeLayers > 0.01 ? thickness : thickness * 0.58;
        const tLocal = foldThick * ((1 - sepScale) + sepScale * env);
        const midOff0 = computeConcentricMidOffsetOct0(
          baseName,
          clampedT,
          tLocal,
          foldStep,
          sep,
          sepScale,
          true,
        );
        const mid0 = vec3(
          pt.pos0.x + midOff0.x,
          pt.pos0.y + midOff0.y,
          pt.pos0.z + midOff0.z,
        );
        const midWorld = mirror3DForOctant(mid0, facet.octant);
        const frontFromMid = 0.5 * tLocal * sepScale;
        let frontPos = vec3(
          midWorld.x + flatN.x * frontFromMid,
          midWorld.y + flatN.y * frontFromMid,
          midWorld.z + flatN.z * frontFromMid,
        );
        let hiddenBackPos: Vec3 | null = null;

        // Enforce strict pocket cavity bounds (behind Pocket_Outer/Side_Flap, ahead of Pocket_Inner) during visual tucking
        if (clampedT > 3.5 && clampedT < 4 && isTuck4b && explodeLayers < 0.99) {
          let front0 = mirror3DForOctant(frontPos, facet.octant);
          const flatN0 = mirror3DForOctant(flatN, facet.octant);
          let back0 = vec3(
            front0.x - flatN0.x * tLocal,
            front0.y - flatN0.y * tLocal,
            front0.z - flatN0.z * tLocal,
          );
          const inPocketBlend = smoothstep01(clamp01((0.004 - (front0.x + front0.y)) / 0.008));
          if (inPocketBlend > 0) {
            const s4 = clamp01(clampedT - 3);
            const r4Tuck = getFoldStackRank(baseName, 4);
            const alpha = computeStage4MouthLift(clampedT) * Math.PI;
            const wl = smoothstep01(clamp01((s4 - 0.35) / 0.35));
            const rOuterPkt = 4 * (1 - wl) + 8 * wl;
            const cosA = Math.max(1e-4, Math.cos(alpha));
            const dxLifted = Math.max(0, front0.x + 0.125);
            const xFlat = -0.125 + dxLifted / cosA;
            const dDiagFlat = Math.max(0, -(xFlat + front0.y) / Math.SQRT2);
            const margin = isRealPaper ? 0.052 : 0.008;
            const rawEnvOuter = clamp01(Math.min(dxLifted / cosA, dDiagFlat) / margin);
            const envOuter = rawEnvOuter + explodeLayers * (1 - rawEnvOuter);
            const zCeiling =
              -dxLifted * Math.tan(alpha) - rOuterPkt * foldStep * envOuter * cosA;
            const gapTol = Math.max(0.0002, foldStep - thickness);
            const plyClearance =
              ((7 - r4Tuck) * foldStep + gapTol) * envOuter +
              0.0005 * Math.sin(clamp01((s4 - 0.5) * 2) * Math.PI) * clamp01(dxLifted / 0.03);
            const minAllowedZ = Math.min(0, zCeiling + plyClearance);

            // Floor bound: keep tucked plies strictly ahead of Pocket_Inner front face (r=3) once inside pocket
            const dDiagFloor = Math.max(0, -(front0.x + front0.y) / Math.SQRT2);
            const rawEnvFloor = clamp01(Math.min(dxLifted, dDiagFloor) / margin);
            const envFloor = rawEnvFloor + explodeLayers * (1 - rawEnvFloor);
            const zFloor = -(thickness + 3 * foldStep) * envFloor;
            const maxAllowedZ = zFloor - ((r4Tuck - 4) * foldStep + gapTol) * envFloor;

            const maxPlyZ = Math.max(front0.z, back0.z);
            if (maxPlyZ > maxAllowedZ) {
              const downZ = (maxAllowedZ - maxPlyZ) * inPocketBlend * (1 - explodeLayers);
              front0 = vec3(front0.x, front0.y, front0.z + downZ);
              back0 = vec3(back0.x, back0.y, back0.z + downZ);
            }
            const minPlyZ = Math.min(front0.z, back0.z);
            if (minPlyZ < minAllowedZ) {
              const upZ = (minAllowedZ - minPlyZ) * inPocketBlend * (1 - explodeLayers);
              front0 = vec3(front0.x, front0.y, Math.min(0, front0.z + upZ));
              back0 = vec3(back0.x, back0.y, Math.min(0, back0.z + upZ));
            }
            frontPos = mirror3DForOctant(front0, facet.octant);
          }
          hiddenBackPos = mirror3DForOctant(back0, facet.octant);
        }

        return {
          frontPos,
          hiddenBackPos,
          localThickness: tLocal,
          smoothNorm: flatN,
          ao,
        };
      }

      // Stage 4 -> 5 transition & t = 5 cube
      const rawEnv4 = computeCreaseEnvelopeOct0(
        pt.pos0,
        pt.posPreS4b,
        pt.posPreMouthLift,
        4,
        isRealPaper,
        isOuterWingStage3,
        baseName === 'Side_Flap',
      );
      const env4 = rawEnv4 + explodeLayers * (1 - rawEnv4);
      const foldThick4 = explodeLayers > 0.01 ? thickness : thickness * 0.58;
      const t4CenterShift = (0.5 * foldThick4 + rank4 * foldStep) * env4;
      const t4FrontFromMid = 0.5 * foldThick4 * env4;

      if (clampedT > 4) {
        const unpulledX = cornerPull5 > 1e-6 ? pt.pos0.x / cornerPull5 : pt.pos0.x;

        let cubePin = 0;
        let tuckHingePin = 0;
        const uv0 = pt.uv0;
        if (facet.visibleAtT5) {
          cubePin = 1;
        } else {
          // Pin ONLY exact cube border corners touched by hidden facets ((0,5), (1,5), (3,5), (4,5))
          // so vertical interior walls and diagonals like Side_Center_Hidden2 never stay coplanar.
          const dCornerPin = Math.min(
            Math.hypot(uv0.x - 0 / 8, uv0.y - 5 / 8),
            Math.hypot(uv0.x - 1 / 8, uv0.y - 5 / 8),
            Math.hypot(uv0.x - 3 / 8, uv0.y - 5 / 8),
            Math.hypot(uv0.x - 4 / 8, uv0.y - 5 / 8),
          );
          cubePin = (1 - clamp01(dCornerPin / 0.011)) * (1 - explodeLayers);

          const dxHinge = clamp01((uv0.x - 3 / 8) / (1 / 8));
          const uProjHinge = 3 / 8 + dxHinge * (1 / 8);
          const dTuckHinge = Math.hypot(uv0.x - uProjHinge, uv0.y - 7 / 8);
          if (dTuckHinge < 0.011) {
            tuckHingePin = (1 - dTuckHinge / 0.011) * (1 - explodeLayers);
          }
        }

        const effectiveDepth = (1 - tuckHingePin) * depth5 + tuckHingePin * 10;
        const sReal5 = isReal && s5 > 0.05 ? smoothstep01(clamp01((s5 - 0.05) / 0.95)) : 0;
        const edgeXFade = smoothstep01(
          clamp01((1 - Math.abs(unpulledX) / CUBE_HALF_SIZE) / 0.12),
        );
        const isTuckHingeFacet =
          tuckHingePin > 0 && !baseName.startsWith('Side_Center');
        const flapCenterMatch =
          isReal && isTuckHingeFacet ? 0.0026 * tuckHingePin * edgeXFade * sReal5 : 0;
        const hiddenThickFactor =
          explodeLayers > 0.01 ? 1 : (1 - s5Cube) + s5Cube * Math.min(0.25, cavityScale);
        const localThickness =
          (foldThick4 * env4 * (1 - s5Cube) +
            thickness * s5Cube * (facet.visibleAtT5 ? 1 : 1 - cubePin)) *
          (facet.visibleAtT5 ? 1 : hiddenThickFactor);
        const polInwardShift =
          !facet.visibleAtT5 && polarity < 0
            ? localThickness * s5Cube * (1 - cubePin) * (1 - tuckHingePin)
            : 0;

        let cubeOffset = 0;
        if (!facet.visibleAtT5) {
          cubeOffset =
            -effectiveDepth * hiddenGap * cavityScale * (1 - cubePin) -
            flapCenterMatch -
            polInwardShift;
        } else if (facet.role === 'side_center') {
          const centerW = clamp01((pt.uv0.y - 0.625) / 0.125);
          cubeOffset =
            -(isRealPaper ? 0 : 0.00015 * centerW) - explodeLayers * 0.008;
        } else if (explodeLayers > 0) {
          cubeOffset = explodeLayers * 0.02;
        }

        const shrink =
          !facet.visibleAtT5 && hasPull
            ? 1 - 0.015 * s5 * (1 - cubePin)
            : 1;
        const p0Shrunk = vec3(pt.pos0.x * shrink, pt.pos0.y * shrink, pt.pos0.z);
        const pWorld = mirror3DForOctant(p0Shrunk, facet.octant);
        const frontExtra = t4FrontFromMid * (1 - s5Cube);

        let frontPos: Vec3;
        if (baseName === 'Flap_T4' || baseName === 'Flap_T5') {
          const theta =
            s5 <= 0.82
              ? sOpen5 * (Math.PI / 2)
              : Math.PI / 2 + smoothstep01((s5 - 0.82) / 0.18) * (Math.PI / 2);
          const t4Dir = mirror3DForOctant(
            vec3(0, Math.sin(theta), -Math.cos(theta)),
            facet.octant,
          );
          const t4BlendDir = normalize3(lerp3(t4Dir, outwardRef, tuckHingePin));
          const s5Tuck = smoothstep01(clamp01((s5 - 0.84) / 0.16));
          const offsetBlend = tuckHingePin * s5Cube + (1 - tuckHingePin) * s5Tuck;
          const offT4 = t4CenterShift * (1 - offsetBlend);
          const offT5 = cubeOffset * offsetBlend;
          frontPos = vec3(
            pWorld.x + t4BlendDir.x * offT4 + outwardRef.x * offT5 + flatN.x * frontExtra,
            pWorld.y + t4BlendDir.y * offT4 + outwardRef.y * offT5 + flatN.y * frontExtra,
            pWorld.z + t4BlendDir.z * offT4 + outwardRef.z * offT5 + flatN.z * frontExtra,
          );
        } else {
          const totalOffAlongOutRef = t4CenterShift * (1 - s5Cube) + cubeOffset * s5Cube;
          frontPos = vec3(
            pWorld.x + outwardRef.x * totalOffAlongOutRef + flatN.x * frontExtra,
            pWorld.y + outwardRef.y * totalOffAlongOutRef + flatN.y * frontExtra,
            pWorld.z + outwardRef.z * totalOffAlongOutRef + flatN.z * frontExtra,
          );
        }

        let hiddenBackPos: Vec3 | null = null;
        if (!facet.visibleAtT5) {
          const clampHidden0 = (p0: Vec3): Vec3 => {
            const z0 = p0.z > 0 ? p0.z * explodeLayers : p0.z;
            const az = Math.abs(z0);
            const safeWallX =
              CUBE_HALF_SIZE *
              ((1 - cosB5) +
                cosB5 * clamp01(az / Math.max(1e-4, CUBE_HALF_SIZE * sinB5 * cornerPull5))) *
              cornerPull5;
            const maxAbsX = safeWallX * (wallInset * (1 - cubePin) + cubePin);
            const absX = Math.abs(p0.x);
            const x0 =
              cubePin < 0.999 && absX > maxAbsX
                ? Math.sign(p0.x || -1) * (maxAbsX * (1 - explodeLayers) + absX * explodeLayers)
                : p0.x;
            return vec3(x0, p0.y, z0);
          };

          const rawFront0 = mirror3DForOctant(frontPos, facet.octant);
          const clampedFront0 = clampHidden0(rawFront0);
          frontPos = mirror3DForOctant(clampedFront0, facet.octant);

          const flatN0 = mirror3DForOctant(flatN, facet.octant);
          const rawBack0 = vec3(
            clampedFront0.x - flatN0.x * localThickness,
            clampedFront0.y - flatN0.y * localThickness,
            clampedFront0.z - flatN0.z * localThickness,
          );
          hiddenBackPos = mirror3DForOctant(clampHidden0(rawBack0), facet.octant);
        }

        return {
          frontPos,
          hiddenBackPos,
          localThickness,
          smoothNorm: vec3(
            pt.smoothNormal.x * polarity,
            pt.smoothNormal.y * polarity,
            pt.smoothNormal.z * polarity,
          ),
          ao,
        };
      }

      return {
        frontPos: pt.pos,
        hiddenBackPos: null,
        localThickness: thickness,
        smoothNorm: flatN,
        ao,
      };
    };

    if (sub === 1) {
      const fPts: Vec3[] = [];
      const bPts: Vec3[] = [];
      for (let k = 0; k < 3; k++) {
        const uv = facet.uvs[k]!;
        const v = evalLayeredVertex(uv);
        const fx = v.frontPos.x;
        const fy = v.frontPos.y;
        const fz = v.frontPos.z;
        const bp = v.hiddenBackPos ?? vec3(
          fx - flatN.x * v.localThickness,
          fy - flatN.y * v.localThickness,
          fz - flatN.z * v.localThickness,
        );
        const bx = bp.x;
        const by = bp.y;
        const bz = bp.z;
        fPts.push(vec3(fx, fy, fz));
        bPts.push(vec3(bx, by, bz));

        const pBase = vCursor;
        positions[vCursor++] = fx;
        positions[vCursor++] = fy;
        positions[vCursor++] = fz;
        normals[pBase] = flatN.x;
        normals[pBase + 1] = flatN.y;
        normals[pBase + 2] = flatN.z;
        frontColors[pBase] = v.ao;
        frontColors[pBase + 1] = v.ao;
        frontColors[pBase + 2] = v.ao;
        backPositions[pBase] = bx;
        backPositions[pBase + 1] = by;
        backPositions[pBase + 2] = bz;
        backNormals[pBase] = flatN.x;
        backNormals[pBase + 1] = flatN.y;
        backNormals[pBase + 2] = flatN.z;
        uvs[uvCursor++] = uv.x;
        uvs[uvCursor++] = uv.y;
      }

      const lift = {
        x: outwardRef.x * 0.00045,
        y: outwardRef.y * 0.00045,
        z: outwardRef.z * 0.00045,
      };
      const pushSlit = (pa: Vec3, pb: Vec3) => {
        seamSlitCoords.push(
          pa.x + lift.x,
          pa.y + lift.y,
          pa.z + lift.z,
          pb.x + lift.x,
          pb.y + lift.y,
          pb.z + lift.z,
        );
      };

      const edgeSpecs = [
        [0, 1, 2, slitAB, thickAB],
        [1, 2, 0, slitBC, thickBC],
        [2, 0, 1, slitCA, thickCA],
      ] as const;
      for (const [ia, ib, iOpp, isSlit, isThick] of edgeSpecs) {
        const pa = fPts[ia]!;
        const pb = fPts[ib]!;
        boundaryLinePositions[lineCursor++] = pa.x;
        boundaryLinePositions[lineCursor++] = pa.y;
        boundaryLinePositions[lineCursor++] = pa.z;
        boundaryLinePositions[lineCursor++] = pb.x;
        boundaryLinePositions[lineCursor++] = pb.y;
        boundaryLinePositions[lineCursor++] = pb.z;
        if (isSlit) pushSlit(pa, pb);
        if (isThick) {
          appendBeveledThicknessEdge(
            edgePosCoords,
            edgeNormCoords,
            pa,
            pb,
            bPts[ia]!,
            bPts[ib]!,
            flatN,
            flatN,
            fPts[iOpp]!,
          );
        }
      }
    } else {
      // Build (sub + 1) x (sub + 1) triangular lattice on barycentric coordinates (i, j)
      const gridPos: Vec3[][] = [];
      const gridHiddenBack: (Vec3 | null)[][] = [];
      const gridBackPos: Vec3[][] = [];
      const gridNorm: Vec3[][] = [];
      const gridUv: Vec2[][] = [];
      const gridAo: number[][] = [];
      const gridThick: number[][] = [];
      for (let i = 0; i <= sub; i++) {
        const rowP: Vec3[] = [];
        const rowHB: (Vec3 | null)[] = [];
        const rowN: Vec3[] = [];
        const rowU: Vec2[] = [];
        const rowAo: number[] = [];
        const rowThick: number[] = [];
        for (let j = 0; j <= sub - i; j++) {
          const wB = i / sub;
          const wC = j / sub;
          const wA = 1 - wB - wC;
          const uvPt: Vec2 = {
            x: wA * uvA.x + wB * uvB.x + wC * uvC.x,
            y: wA * uvA.y + wB * uvB.y + wC * uvC.y,
          };
          const v = evalLayeredVertex(uvPt);
          rowP.push(v.frontPos);
          rowHB.push(v.hiddenBackPos);
          rowN.push(v.smoothNorm);
          rowU.push(uvPt);
          rowAo.push(v.ao);
          rowThick.push(v.localThickness);
        }
        gridPos.push(rowP);
        gridHiddenBack.push(rowHB);
        gridNorm.push(rowN);
        gridUv.push(rowU);
        gridAo.push(rowAo);
        gridThick.push(rowThick);
      }

      // Compute smooth physical vertex normals directly from curved subdivided lattice
      if (isRealPaper || inflationMode === 'balloon') {
        const accum: Vec3[][] = gridPos.map((row) => row.map(() => vec3(0, 0, 0)));
        const addFace = (
          ia: number,
          ja: number,
          ib: number,
          jb: number,
          ic: number,
          jc: number,
        ) => {
          const pa = gridPos[ia]![ja]!;
          const pb = gridPos[ib]![jb]!;
          const pc = gridPos[ic]![jc]!;
          const fn = cross3(sub3(pb, pa), sub3(pc, pa));
          accum[ia]![ja] = vec3(
            accum[ia]![ja]!.x + fn.x,
            accum[ia]![ja]!.y + fn.y,
            accum[ia]![ja]!.z + fn.z,
          );
          accum[ib]![jb] = vec3(
            accum[ib]![jb]!.x + fn.x,
            accum[ib]![jb]!.y + fn.y,
            accum[ib]![jb]!.z + fn.z,
          );
          accum[ic]![jc] = vec3(
            accum[ic]![jc]!.x + fn.x,
            accum[ic]![jc]!.y + fn.y,
            accum[ic]![jc]!.z + fn.z,
          );
        };
        for (let i = 0; i < sub; i++) {
          for (let j = 0; j < sub - i; j++) {
            addFace(i, j, i + 1, j, i, j + 1);
            if (i + j < sub - 1) {
              addFace(i + 1, j, i + 1, j + 1, i, j + 1);
            }
          }
        }
        for (let i = 0; i <= sub; i++) {
          for (let j = 0; j <= sub - i; j++) {
            const sum = accum[i]![j]!;
            gridNorm[i]![j] = dot3(sum, sum) > 1e-14 ? normalize3(sum) : flatN;
          }
        }
      }

      for (let i = 0; i <= sub; i++) {
        const rowB: Vec3[] = [];
        for (let j = 0; j <= sub - i; j++) {
          const hiddenBack = gridHiddenBack[i]![j] ?? null;
          if (hiddenBack !== null) {
            rowB.push(hiddenBack);
          } else {
            const pFront = gridPos[i]![j]!;
            const localT = gridThick[i]![j]!;
            const nBackDir =
              clampedT <= 4 || !facet.visibleAtT5
                ? flatN
                : gridNorm[i]![j]!;
            rowB.push(
              vec3(
                pFront.x - nBackDir.x * localT,
                pFront.y - nBackDir.y * localT,
                pFront.z - nBackDir.z * localT,
              ),
            );
          }
        }
        gridBackPos.push(rowB);
      }

      const emitTri = (
        p0: Vec3,
        p1: Vec3,
        p2: Vec3,
        b0: Vec3,
        b1: Vec3,
        b2: Vec3,
        n0: Vec3,
        n1: Vec3,
        n2: Vec3,
        u0: Vec2,
        u1: Vec2,
        u2: Vec2,
        a0: number,
        a1: number,
        a2: number,
      ) => {
        const pts = [p0, p1, p2];
        const bPts = [b0, b1, b2];
        const triNs = [n0, n1, n2];
        const triUvs = [u0, u1, u2];
        const triAo = [a0, a1, a2];
        for (let k = 0; k < 3; k++) {
          const pk = pts[k]!;
          const bk = bPts[k]!;
          const nk = triNs[k]!;
          const uk = triUvs[k]!;
          const ak = triAo[k]!;
          const pBase = vCursor;
          positions[vCursor++] = pk.x;
          positions[vCursor++] = pk.y;
          positions[vCursor++] = pk.z;
          normals[pBase] = nk.x;
          normals[pBase + 1] = nk.y;
          normals[pBase + 2] = nk.z;
          frontColors[pBase] = ak;
          frontColors[pBase + 1] = ak;
          frontColors[pBase + 2] = ak;
          backPositions[pBase] = bk.x;
          backPositions[pBase + 1] = bk.y;
          backPositions[pBase + 2] = bk.z;
          backNormals[pBase] = nk.x;
          backNormals[pBase + 1] = nk.y;
          backNormals[pBase + 2] = nk.z;
          uvs[uvCursor++] = uk.x;
          uvs[uvCursor++] = uk.y;
        }
      };

      for (let i = 0; i < sub; i++) {
        for (let j = 0; j < sub - i; j++) {
          emitTri(
            gridPos[i]![j]!,
            gridPos[i + 1]![j]!,
            gridPos[i]![j + 1]!,
            gridBackPos[i]![j]!,
            gridBackPos[i + 1]![j]!,
            gridBackPos[i]![j + 1]!,
            gridNorm[i]![j]!,
            gridNorm[i + 1]![j]!,
            gridNorm[i]![j + 1]!,
            gridUv[i]![j]!,
            gridUv[i + 1]![j]!,
            gridUv[i]![j + 1]!,
            gridAo[i]![j]!,
            gridAo[i + 1]![j]!,
            gridAo[i]![j + 1]!,
          );
          if (i + j < sub - 1) {
            emitTri(
              gridPos[i + 1]![j]!,
              gridPos[i + 1]![j + 1]!,
              gridPos[i]![j + 1]!,
              gridBackPos[i + 1]![j]!,
              gridBackPos[i + 1]![j + 1]!,
              gridBackPos[i]![j + 1]!,
              gridNorm[i + 1]![j]!,
              gridNorm[i + 1]![j + 1]!,
              gridNorm[i]![j + 1]!,
              gridUv[i + 1]![j]!,
              gridUv[i + 1]![j + 1]!,
              gridUv[i]![j + 1]!,
              gridAo[i + 1]![j]!,
              gridAo[i + 1]![j + 1]!,
              gridAo[i]![j + 1]!,
            );
          }
        }
      }

      const lift = {
        x: outwardRef.x * 0.0005,
        y: outwardRef.y * 0.0005,
        z: outwardRef.z * 0.0005,
      };
      const pushSlit = (pa: Vec3, pb: Vec3) => {
        seamSlitCoords.push(
          pa.x + lift.x,
          pa.y + lift.y,
          pa.z + lift.z,
          pb.x + lift.x,
          pb.y + lift.y,
          pb.z + lift.z,
        );
      };

      const oppC = gridPos[0]![sub]!;
      const oppB = gridPos[sub]![0]!;
      const oppA = gridPos[0]![0]!;

      // Emit curved boundary segments + cardstock thickness walls along the 3 original facet edges
      for (let k = 0; k < sub; k++) {
        // Edge AB (j = 0, i = k -> k+1)
        const ab0 = gridPos[k]![0]!;
        const ab1 = gridPos[k + 1]![0]!;
        boundaryLinePositions[lineCursor++] = ab0.x;
        boundaryLinePositions[lineCursor++] = ab0.y;
        boundaryLinePositions[lineCursor++] = ab0.z;
        boundaryLinePositions[lineCursor++] = ab1.x;
        boundaryLinePositions[lineCursor++] = ab1.y;
        boundaryLinePositions[lineCursor++] = ab1.z;
        if (slitAB) pushSlit(ab0, ab1);
        if (thickAB) {
          appendBeveledThicknessEdge(
            edgePosCoords,
            edgeNormCoords,
            ab0,
            ab1,
            gridBackPos[k]![0]!,
            gridBackPos[k + 1]![0]!,
            gridNorm[k]![0]!,
            gridNorm[k + 1]![0]!,
            oppC,
          );
        }

        // Edge AC (i = 0, j = k -> k+1)
        const ac0 = gridPos[0]![k]!;
        const ac1 = gridPos[0]![k + 1]!;
        boundaryLinePositions[lineCursor++] = ac0.x;
        boundaryLinePositions[lineCursor++] = ac0.y;
        boundaryLinePositions[lineCursor++] = ac0.z;
        boundaryLinePositions[lineCursor++] = ac1.x;
        boundaryLinePositions[lineCursor++] = ac1.y;
        boundaryLinePositions[lineCursor++] = ac1.z;
        if (slitCA) pushSlit(ac0, ac1);
        if (thickCA) {
          appendBeveledThicknessEdge(
            edgePosCoords,
            edgeNormCoords,
            ac0,
            ac1,
            gridBackPos[0]![k]!,
            gridBackPos[0]![k + 1]!,
            gridNorm[0]![k]!,
            gridNorm[0]![k + 1]!,
            oppB,
          );
        }

        // Edge BC (i = k, j = sub - k -> i = k+1, j = sub - k - 1)
        const bc0 = gridPos[k]![sub - k]!;
        const bc1 = gridPos[k + 1]![sub - k - 1]!;
        boundaryLinePositions[lineCursor++] = bc0.x;
        boundaryLinePositions[lineCursor++] = bc0.y;
        boundaryLinePositions[lineCursor++] = bc0.z;
        boundaryLinePositions[lineCursor++] = bc1.x;
        boundaryLinePositions[lineCursor++] = bc1.y;
        boundaryLinePositions[lineCursor++] = bc1.z;
        if (slitBC) pushSlit(bc0, bc1);
        if (thickBC) {
          appendBeveledThicknessEdge(
            edgePosCoords,
            edgeNormCoords,
            bc0,
            bc1,
            gridBackPos[k]![sub - k]!,
            gridBackPos[k + 1]![sub - k - 1]!,
            gridNorm[k]![sub - k]!,
            gridNorm[k + 1]![sub - k - 1]!,
            oppA,
          );
        }
      }
    }
  }

  return {
    t: clampedT,
    inflationMode,
    explodeLayers,
    subdivisions: sub,
    positions,
    normals,
    uvs,
    frontColors,
    backPositions,
    backNormals,
    edgePositions: new Float32Array(edgePosCoords),
    edgeNormals: new Float32Array(edgeNormCoords),
    boundaryLinePositions,
    seamSlitLinePositions: new Float32Array(seamSlitCoords),
    frontPolarity,
    facets,
  };
}
