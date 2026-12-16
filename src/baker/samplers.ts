import {
  CUBE_FACE_FRAMES,
  CUBE_FACE_IDS,
  CUBE_HALF_SIZE,
  dot3,
  normalize3,
  type CubeFaceId,
  type RgbaBuffer,
  type Vec3,
} from '../origami/index.ts';

export type SamplingMode = 'pixel' | 'smooth';

export type CubeTextureFaces = Record<CubeFaceId, RgbaBuffer>;

export type PoleRollDeg = 0 | 90 | 180 | 270;

export type PaperSlotSeamType = 'seamless' | 'pocket' | 'blowhole';

export interface PhysicalSlotAssignment {
  readonly physicalSlot: CubeFaceId;
  readonly physicalLabel: string;
  readonly seamType: PaperSlotSeamType;
  readonly seamDescription: string;
  readonly targetFace: CubeFaceId;
  readonly rotationLabel: string;
}

export interface EquirectangularRotation {
  readonly yawDeg: number;
  readonly pitchDeg: number;
  readonly rollDeg: number;
}

export type TargetTextureSource =
  | {
      readonly mode: 'cube';
      readonly faces: CubeTextureFaces;
      readonly blowholeFace?: CubeFaceId;
      /** Rolls cube 0/90/180/270 deg around physical pole axis to choose Seamless vs Pocketed walls */
      readonly poleRollDeg?: PoleRollDeg;
      /** Nearest-neighbor ('pixel') vs Catmull-Rom bicubic ('smooth') sampling */
      readonly samplingMode?: SamplingMode;
    }
  | {
      readonly mode: 'equirectangular';
      readonly panorama: RgbaBuffer;
      readonly rotation?: EquirectangularRotation;
      readonly samplingMode?: SamplingMode;
    };

function cubicWeight(t: number): number {
  const a = -0.5;
  const x = Math.abs(t);
  if (x <= 1) {
    return (a + 2) * x * x * x - (a + 3) * x * x + 1;
  }
  if (x < 2) {
    return a * x * x * x - 5 * a * x * x + 8 * a * x - 4 * a;
  }
  return 0;
}

/**
 * Razor-sharp nearest-neighbor texture sampler for pixel art & Minecraft blocks.
 * (u, v) in [0, 1]^2 where u = left-to-right, v = bottom-to-top (row 0 is v = 1).
 */
export function sampleRgbaNearest(
  buf: RgbaBuffer,
  u: number,
  v: number,
  wrapU = false,
): [number, number, number, number] {
  const w = buf.width;
  const h = buf.height;
  const uClamped = wrapU ? ((u % 1) + 1) % 1 : Math.max(0, Math.min(1, u));
  const vClamped = Math.max(0, Math.min(1, v));
  let px = Math.floor(uClamped * w);
  if (wrapU) {
    px = ((px % w) + w) % w;
  } else {
    px = Math.max(0, Math.min(w - 1, px));
  }
  const py = Math.max(0, Math.min(h - 1, Math.floor((1 - vClamped) * h)));
  const idx = (py * w + px) * 4;
  return [
    buf.data[idx]!,
    buf.data[idx + 1]!,
    buf.data[idx + 2]!,
    buf.data[idx + 3]!,
  ];
}

/**
 * Fast bilinear sampler writing directly into `out` (zero allocations).
 * Used by cross-net slicing, preview bakes, and compiled target samplers.
 */
export function sampleRgbaBilinearInto(
  buf: RgbaBuffer,
  u: number,
  v: number,
  wrapU: boolean,
  out: Float64Array | number[],
): void {
  const w = buf.width;
  const h = buf.height;
  const data = buf.data;
  const uClamped = wrapU ? ((u % 1) + 1) % 1 : Math.max(0, Math.min(1, u));
  const vClamped = Math.max(0, Math.min(1, v));
  const gx = uClamped * w - 0.5;
  const gy = (1 - vClamped) * h - 0.5;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;

  let ix0: number;
  let ix1: number;
  if (wrapU) {
    ix0 = ((ix % w) + w) % w;
    ix1 = (((ix + 1) % w) + w) % w;
  } else {
    ix0 = Math.max(0, Math.min(w - 1, ix));
    ix1 = Math.max(0, Math.min(w - 1, ix + 1));
  }
  const iy0 = Math.max(0, Math.min(h - 1, iy));
  const iy1 = Math.max(0, Math.min(h - 1, iy + 1));
  const i00 = (iy0 * w + ix0) * 4;
  const i10 = (iy0 * w + ix1) * 4;
  const i01 = (iy1 * w + ix0) * 4;
  const i11 = (iy1 * w + ix1) * 4;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  out[0] = Math.round(
    data[i00]! * w00 + data[i10]! * w10 + data[i01]! * w01 + data[i11]! * w11,
  );
  out[1] = Math.round(
    data[i00 + 1]! * w00 + data[i10 + 1]! * w10 + data[i01 + 1]! * w01 + data[i11 + 1]! * w11,
  );
  out[2] = Math.round(
    data[i00 + 2]! * w00 + data[i10 + 2]! * w10 + data[i01 + 2]! * w01 + data[i11 + 2]! * w11,
  );
  out[3] = Math.round(
    data[i00 + 3]! * w00 + data[i10 + 3]! * w10 + data[i01 + 3]! * w01 + data[i11 + 3]! * w11,
  );
}

export function sampleRgbaBilinear(
  buf: RgbaBuffer,
  u: number,
  v: number,
  wrapU = false,
): [number, number, number, number] {
  const out: [number, number, number, number] = [0, 0, 0, 0];
  sampleRgbaBilinearInto(buf, u, v, wrapU, out);
  return out;
}

function sampleNearestInto(
  buf: RgbaBuffer,
  u: number,
  v: number,
  wrapU: boolean,
  out: Float64Array | number[],
): void {
  const w = buf.width;
  const h = buf.height;
  const data = buf.data;
  const uClamped = wrapU ? ((u % 1) + 1) % 1 : Math.max(0, Math.min(1, u));
  const vClamped = Math.max(0, Math.min(1, v));
  let px = Math.floor(uClamped * w);
  if (wrapU) {
    px = ((px % w) + w) % w;
  } else {
    px = Math.max(0, Math.min(w - 1, px));
  }
  const py = Math.max(0, Math.min(h - 1, Math.floor((1 - vClamped) * h)));
  const idx = (py * w + px) * 4;
  out[0] = data[idx]!;
  out[1] = data[idx + 1]!;
  out[2] = data[idx + 2]!;
  out[3] = data[idx + 3]!;
}

/** Scalar Catmull-Rom bicubic sampler writing directly into `out` (no tuple/object allocations). */
function sampleBicubicInto(
  buf: RgbaBuffer,
  u: number,
  v: number,
  wrapU: boolean,
  out: Float64Array | number[],
): void {
  const w = buf.width;
  const h = buf.height;
  const data = buf.data;
  const uClamped = wrapU ? ((u % 1) + 1) % 1 : Math.max(0, Math.min(1, u));
  const vClamped = Math.max(0, Math.min(1, v));
  const gx = uClamped * w - 0.5;
  const gy = (1 - vClamped) * h - 0.5;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;

  const wxm1 = cubicWeight(-1 - fx);
  const wx0 = cubicWeight(-fx);
  const wxp1 = cubicWeight(1 - fx);
  const wxp2 = cubicWeight(2 - fx);

  let px0: number;
  let px1: number;
  let px2: number;
  let px3: number;
  if (wrapU) {
    px0 = (((ix - 1) % w) + w) % w;
    px1 = ((ix % w) + w) % w;
    px2 = (((ix + 1) % w) + w) % w;
    px3 = (((ix + 2) % w) + w) % w;
  } else {
    px0 = Math.max(0, Math.min(w - 1, ix - 1));
    px1 = Math.max(0, Math.min(w - 1, ix));
    px2 = Math.max(0, Math.min(w - 1, ix + 1));
    px3 = Math.max(0, Math.min(w - 1, ix + 2));
  }

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let aSum = 0;
  for (let m = -1; m <= 2; m++) {
    const wy = cubicWeight(m - fy);
    const py = Math.max(0, Math.min(h - 1, iy + m));
    const rowBase = py * w;
    const i0 = (rowBase + px0) * 4;
    const i1 = (rowBase + px1) * 4;
    const i2 = (rowBase + px2) * 4;
    const i3 = (rowBase + px3) * 4;
    rSum +=
      (data[i0]! * wxm1 + data[i1]! * wx0 + data[i2]! * wxp1 + data[i3]! * wxp2) * wy;
    gSum +=
      (data[i0 + 1]! * wxm1 +
        data[i1 + 1]! * wx0 +
        data[i2 + 1]! * wxp1 +
        data[i3 + 1]! * wxp2) *
      wy;
    bSum +=
      (data[i0 + 2]! * wxm1 +
        data[i1 + 2]! * wx0 +
        data[i2 + 2]! * wxp1 +
        data[i3 + 2]! * wxp2) *
      wy;
    aSum +=
      (data[i0 + 3]! * wxm1 +
        data[i1 + 3]! * wx0 +
        data[i2 + 3]! * wxp1 +
        data[i3 + 3]! * wxp2) *
      wy;
  }
  out[0] = Math.max(0, Math.min(255, Math.round(rSum)));
  out[1] = Math.max(0, Math.min(255, Math.round(gSum)));
  out[2] = Math.max(0, Math.min(255, Math.round(bSum)));
  out[3] = Math.max(0, Math.min(255, Math.round(aSum)));
}

/**
 * High-quality Catmull-Rom bicubic texture sampler.
 * (u, v) in [0, 1]^2 where u = left-to-right, v = bottom-to-top (row 0 is v = 1).
 */
export function sampleRgbaBicubic(
  buf: RgbaBuffer,
  u: number,
  v: number,
  wrapU = false,
): [number, number, number, number] {
  const w = buf.width;
  const h = buf.height;
  const data = buf.data;

  const uClamped = wrapU ? ((u % 1) + 1) % 1 : Math.max(0, Math.min(1, u));
  const vClamped = Math.max(0, Math.min(1, v));

  const gx = wrapU ? uClamped * w - 0.5 : uClamped * w - 0.5;
  const gy = (1 - vClamped) * h - 0.5;

  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let aSum = 0;

  for (let m = -1; m <= 2; m++) {
    const wy = cubicWeight(m - fy);
    const py = Math.max(0, Math.min(h - 1, iy + m));
    for (let n = -1; n <= 2; n++) {
      const wx = cubicWeight(n - fx);
      const weight = wx * wy;
      let px = ix + n;
      if (wrapU) {
        px = ((px % w) + w) % w;
      } else {
        px = Math.max(0, Math.min(w - 1, px));
      }
      const idx = (py * w + px) * 4;
      rSum += data[idx]! * weight;
      gSum += data[idx + 1]! * weight;
      bSum += data[idx + 2]! * weight;
      aSum += data[idx + 3]! * weight;
    }
  }

  return [
    Math.max(0, Math.min(255, Math.round(rSum))),
    Math.max(0, Math.min(255, Math.round(gSum))),
    Math.max(0, Math.min(255, Math.round(bSum))),
    Math.max(0, Math.min(255, Math.round(aSum))),
  ];
}

/**
 * Rotates physical cube point P (where -Y is blowhole) to target cube coordinates
 * so that the chosen blowholeFace aligns with -Y (det = +1).
 */
export function rotatePointForBlowhole(p: Vec3, blowholeFace: CubeFaceId): Vec3 {
  switch (blowholeFace) {
    case 'bottom':
      return p;
    case 'top':
      return { x: p.x, y: -p.y, z: -p.z };
    case 'front':
      return { x: p.x, y: p.z, z: -p.y };
    case 'back':
      return { x: p.x, y: -p.z, z: p.y };
    case 'left':
      return { x: p.y, y: -p.x, z: p.z };
    case 'right':
      return { x: -p.y, y: p.x, z: p.z };
  }
}

export function rotateEulerDeg(p: Vec3, rot?: EquirectangularRotation): Vec3 {
  if (!rot) return p;
  const { yawDeg, pitchDeg, rollDeg } = rot;
  if (yawDeg === 0 && pitchDeg === 0 && rollDeg === 0) return p;

  const toRad = Math.PI / 180;
  const y = yawDeg * toRad;
  const x = pitchDeg * toRad;
  const z = rollDeg * toRad;

  // Apply roll (Z), then pitch (X), then yaw (Y)
  const cz = Math.cos(z);
  const sz = Math.sin(z);
  const x1 = p.x * cz - p.y * sz;
  const y1 = p.x * sz + p.y * cz;
  const z1 = p.z;

  const cx = Math.cos(x);
  const sx = Math.sin(x);
  const x2 = x1;
  const y2 = y1 * cx - z1 * sx;
  const z2 = y1 * sx + z1 * cx;

  const cy = Math.cos(y);
  const sy = Math.sin(y);
  return {
    x: x2 * cy + z2 * sy,
    y: y2,
    z: -x2 * sy + z2 * cy,
  };
}

/**
 * Rotates physical cube point P (where -Y is blowhole) around physical Y axis by poleRollDeg,
 * then maps -Y to blowholeFace in target cube coordinates (det = +1).
 */
export function rotatePointForOrientation(
  p: Vec3,
  blowholeFace: CubeFaceId,
  poleRollDeg: PoleRollDeg = 0,
): Vec3 {
  let rolled = p;
  if (poleRollDeg === 90) {
    rolled = { x: p.z, y: p.y, z: -p.x };
  } else if (poleRollDeg === 180) {
    rolled = { x: -p.x, y: p.y, z: -p.z };
  } else if (poleRollDeg === 270) {
    rolled = { x: -p.z, y: p.y, z: p.x };
  }
  return rotatePointForBlowhole(rolled, blowholeFace);
}

const PHYSICAL_SLOT_META: ReadonlyArray<{
  readonly slot: CubeFaceId;
  readonly label: string;
  readonly seamType: PaperSlotSeamType;
  readonly description: string;
}> = [
  {
    slot: 'top',
    label: 'Closed Pole (+Y)',
    seamType: 'seamless',
    description: 'Center square [3/8,5/8]² · 0 cuts (internal X crease only)',
  },
  {
    slot: 'left',
    label: 'Side Wall L (−X)',
    seamType: 'seamless',
    description: 'Single solid square · 0 pocket slits',
  },
  {
    slot: 'right',
    label: 'Side Wall R (+X)',
    seamType: 'seamless',
    description: 'Single solid square · 0 pocket slits',
  },
  {
    slot: 'front',
    label: 'Pocket Wall A (+Z)',
    seamType: 'pocket',
    description: 'Center vertical slit + diagonal pocket tuck flaps',
  },
  {
    slot: 'back',
    label: 'Pocket Wall B (−Z)',
    seamType: 'pocket',
    description: 'Center vertical slit + diagonal pocket tuck flaps',
  },
  {
    slot: 'bottom',
    label: 'Blowhole Pole (−Y)',
    seamType: 'blowhole',
    description: 'Two split strips + center inflation blowhole',
  },
];

/**
 * Returns the exact 6 physical paper slot assignments for any (blowholeFace, poleRollDeg) orientation,
 * derived directly from rotatePointForOrientation.
 */
export function describePaperPlacement(
  blowholeFace: CubeFaceId = 'bottom',
  poleRollDeg: PoleRollDeg = 0,
): PhysicalSlotAssignment[] {
  return PHYSICAL_SLOT_META.map((meta) => {
    const pFrame = CUBE_FACE_FRAMES[meta.slot];
    const nTarget = rotatePointForOrientation(pFrame.normal, blowholeFace, poleRollDeg);
    let targetFace: CubeFaceId = 'front';
    let bestDot = -Infinity;
    for (const faceId of CUBE_FACE_IDS) {
      const d = dot3(nTarget, CUBE_FACE_FRAMES[faceId].normal);
      if (d > bestDot) {
        bestDot = d;
        targetFace = faceId;
      }
    }
    const tFrame = CUBE_FACE_FRAMES[targetFace];
    const vMapped = rotatePointForOrientation(pFrame.tangentV, blowholeFace, poleRollDeg);
    const dv = dot3(vMapped, tFrame.tangentV);
    const du = dot3(vMapped, tFrame.tangentU);
    let rotationLabel = 'Upright';
    if (Math.abs(dv - 1) < 0.1) rotationLabel = 'Upright';
    else if (Math.abs(dv + 1) < 0.1) rotationLabel = '180°';
    else if (Math.abs(du - 1) < 0.1) rotationLabel = '90° CCW';
    else if (Math.abs(du + 1) < 0.1) rotationLabel = '90° CW';

    return {
      physicalSlot: meta.slot,
      physicalLabel: meta.label,
      seamType: meta.seamType,
      seamDescription: meta.description,
      targetFace,
      rotationLabel,
    };
  });
}

export type CubeOrientationStep = 'pitch_up' | 'pitch_down' | 'turn_left' | 'turn_right' | 'roll_cw';

const ALL_POLE_ROLLS: readonly PoleRollDeg[] = [0, 90, 180, 270];

function applyLocalStep(p: Vec3, move: CubeOrientationStep): Vec3 {
  switch (move) {
    case 'pitch_up':
      return { x: p.x, y: -p.z, z: p.y };
    case 'pitch_down':
      return { x: p.x, y: p.z, z: -p.y };
    case 'turn_left':
      return { x: p.z, y: p.y, z: -p.x };
    case 'turn_right':
      return { x: -p.z, y: p.y, z: p.x };
    case 'roll_cw':
      return { x: -p.y, y: p.x, z: p.z };
  }
}

function sameVec3(a: Vec3, b: Vec3): boolean {
  return Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4 && Math.abs(a.z - b.z) < 1e-4;
}

/**
 * Steps any (blowholeFace, poleRollDeg) orientation by one 90-degree spatial cube rotation
 * (e.g. 'pitch_up' moves the physical Front artwork up onto the Closed Top Pole).
 */
export function stepCubeOrientation(
  blowholeFace: CubeFaceId,
  poleRollDeg: PoleRollDeg,
  move: CubeOrientationStep,
): { blowholeFace: CubeFaceId; poleRollDeg: PoleRollDeg } {
  const ex = rotatePointForOrientation(applyLocalStep({ x: 1, y: 0, z: 0 }, move), blowholeFace, poleRollDeg);
  const ey = rotatePointForOrientation(applyLocalStep({ x: 0, y: 1, z: 0 }, move), blowholeFace, poleRollDeg);
  const ez = rotatePointForOrientation(applyLocalStep({ x: 0, y: 0, z: 1 }, move), blowholeFace, poleRollDeg);

  for (const b of CUBE_FACE_IDS) {
    for (const r of ALL_POLE_ROLLS) {
      if (
        sameVec3(rotatePointForOrientation({ x: 1, y: 0, z: 0 }, b, r), ex) &&
        sameVec3(rotatePointForOrientation({ x: 0, y: 1, z: 0 }, b, r), ey) &&
        sameVec3(rotatePointForOrientation({ x: 0, y: 0, z: 1 }, b, r), ez)
      ) {
        return { blowholeFace: b, poleRollDeg: r };
      }
    }
  }
  return { blowholeFace, poleRollDeg };
}

/**
 * Finds the cleanest upright (blowholeFace, poleRollDeg) putting `targetFace` into `physicalSlot`.
 */
export function findOrientationForSlotTarget(
  targetFace: CubeFaceId,
  physicalSlot: CubeFaceId,
): { blowholeFace: CubeFaceId; poleRollDeg: PoleRollDeg } {
  let best = { blowholeFace: 'bottom' as CubeFaceId, poleRollDeg: 0 as PoleRollDeg };
  let bestScore = -Infinity;
  for (const b of CUBE_FACE_IDS) {
    for (const r of ALL_POLE_ROLLS) {
      const slots = describePaperPlacement(b, r);
      const hit = slots.find((s) => s.physicalSlot === physicalSlot && s.targetFace === targetFace);
      if (!hit) continue;
      let score = hit.rotationLabel === 'Upright' ? 100 : hit.rotationLabel === '180°' ? 10 : 40;
      if (b === 'bottom') score += 25;
      const topSlot = slots.find((s) => s.physicalSlot === 'top');
      if (topSlot?.targetFace === 'top') score += 10;
      if (score > bestScore) {
        bestScore = score;
        best = { blowholeFace: b, poleRollDeg: r };
      }
    }
  }
  return best;
}

const ROTATION_ORDER: readonly string[] = ['Upright', '90° CW', '180°', '90° CCW'];

/**
 * Cycles through the 4 cube orientations keeping `targetFace` pinned on `physicalSlot`,
 * spinning which neighboring faces sit on the pocketed vs seamless walls.
 */
export function cycleOrientationForSlotTarget(
  targetFace: CubeFaceId,
  physicalSlot: CubeFaceId,
  currentBlowhole: CubeFaceId,
  currentRoll: PoleRollDeg,
): { blowholeFace: CubeFaceId; poleRollDeg: PoleRollDeg } {
  const candidates: Array<{
    blowholeFace: CubeFaceId;
    poleRollDeg: PoleRollDeg;
    rotLabel: string;
  }> = [];
  for (const b of CUBE_FACE_IDS) {
    for (const r of ALL_POLE_ROLLS) {
      const hit = describePaperPlacement(b, r).find(
        (s) => s.physicalSlot === physicalSlot && s.targetFace === targetFace,
      );
      if (hit) {
        candidates.push({ blowholeFace: b, poleRollDeg: r, rotLabel: hit.rotationLabel });
      }
    }
  }
  if (candidates.length === 0) {
    return { blowholeFace: currentBlowhole, poleRollDeg: currentRoll };
  }
  candidates.sort(
    (a, b) => ROTATION_ORDER.indexOf(a.rotLabel) - ROTATION_ORDER.indexOf(b.rotLabel),
  );
  const idx = candidates.findIndex(
    (c) => c.blowholeFace === currentBlowhole && c.poleRollDeg === currentRoll,
  );
  const next = candidates[(idx + 1) % candidates.length]!;
  return { blowholeFace: next.blowholeFace, poleRollDeg: next.poleRollDeg };
}

const OPPOSITE_FACE: Record<CubeFaceId, CubeFaceId> = {
  top: 'bottom',
  bottom: 'top',
  front: 'back',
  back: 'front',
  left: 'right',
  right: 'left',
};

/** Returns the opposite face on the 3D cube. */
export function getOppositeFace(face: CubeFaceId): CubeFaceId {
  return OPPOSITE_FACE[face];
}

/** Returns true when two cube faces share an edge (neither identical nor opposite). */
export function isAdjacentFace(a: CubeFaceId, b: CubeFaceId): boolean {
  return a !== b && OPPOSITE_FACE[a] !== b;
}

/**
 * Finds the rigid SO(3) orientation putting `blowholeFace` at the blowhole pole (-Y)
 * and an adjacent `frontTargetFace` on the seam-free Right wall (+X).
 * Falls back to `findOrientationForSlotTarget(frontTargetFace, 'right')` if non-adjacent.
 */
export function findOrientationForBlowholeAndFront(
  blowholeFace: CubeFaceId,
  frontTargetFace: CubeFaceId,
): { blowholeFace: CubeFaceId; poleRollDeg: PoleRollDeg } {
  if (!isAdjacentFace(blowholeFace, frontTargetFace)) {
    return findOrientationForSlotTarget(frontTargetFace, 'right');
  }
  const frontNormal = CUBE_FACE_FRAMES[frontTargetFace].normal;
  for (const r of ALL_POLE_ROLLS) {
    if (sameVec3(rotatePointForOrientation({ x: 1, y: 0, z: 0 }, blowholeFace, r), frontNormal)) {
      return { blowholeFace, poleRollDeg: r };
    }
  }
  return findOrientationForSlotTarget(frontTargetFace, 'right');
}

/**
 * Checks whether the current rigid cube orientation places `frontTargetFace`
 * on a seamless physical slot (Top +Y, Side Wall L -X, or Side Wall R +X).
 */
export function syncKeepFrontSeamFree(
  blowholeFace: CubeFaceId,
  poleRollDeg: PoleRollDeg,
  frontTargetFace: CubeFaceId = 'front',
): boolean {
  const slot = describePaperPlacement(blowholeFace, poleRollDeg).find(
    (s) => s.targetFace === frontTargetFace,
  );
  return slot?.seamType === 'seamless';
}

/** Projects a 3D point on the inflated cube [-h, +h]^3 onto the target texture */
export function sampleTargetTextureAt3D(
  pWorld: Vec3,
  source: TargetTextureSource,
  outwardNormalHint?: Vec3,
): [number, number, number, number] {
  if (source.mode === 'equirectangular') {
    const rotated = rotateEulerDeg(pWorld, source.rotation);
    const dir = normalize3(rotated);
    const lat = Math.asin(Math.max(-1, Math.min(1, dir.y)));
    const lon = Math.atan2(dir.x, dir.z); // 0 at +Z, +pi/2 at +X, +-pi at -Z, -pi/2 at -X
    const u = lon / (2 * Math.PI) + 0.5;
    const v = lat / Math.PI + 0.5;
    return source.samplingMode === 'pixel'
      ? sampleRgbaNearest(source.panorama, u, v, true)
      : sampleRgbaBicubic(source.panorama, u, v, true);
  }

  const blowhole = source.blowholeFace ?? 'bottom';
  const poleRoll = source.poleRollDeg ?? 0;
  const pTarget = rotatePointForOrientation(pWorld, blowhole, poleRoll);
  const nTarget = outwardNormalHint ? rotatePointForOrientation(outwardNormalHint, blowhole, poleRoll) : null;

  // Pick dominant cube face (preferring outwardNormalHint when on a cube edge/corner)
  let bestFace: CubeFaceId = 'front';
  if (nTarget) {
    let bestDot = -Infinity;
    for (const faceId of CUBE_FACE_IDS) {
      const d = dot3(nTarget, CUBE_FACE_FRAMES[faceId].normal);
      if (d > bestDot) {
        bestDot = d;
        bestFace = faceId;
      }
    }
  } else {
    const ax = Math.abs(pTarget.x);
    const ay = Math.abs(pTarget.y);
    const az = Math.abs(pTarget.z);
    if (ay >= ax && ay >= az) bestFace = pTarget.y >= 0 ? 'top' : 'bottom';
    else if (ax >= ay && ax >= az) bestFace = pTarget.x >= 0 ? 'right' : 'left';
    else bestFace = pTarget.z >= 0 ? 'front' : 'back';
  }

  const frame = CUBE_FACE_FRAMES[bestFace];
  const fu = (dot3(pTarget, frame.tangentU) / CUBE_HALF_SIZE + 1) * 0.5;
  const fv = (dot3(pTarget, frame.tangentV) / CUBE_HALF_SIZE + 1) * 0.5;
  return source.samplingMode === 'pixel'
    ? sampleRgbaNearest(source.faces[bestFace], fu, fv, false)
    : sampleRgbaBicubic(source.faces[bestFace], fu, fv, false);
}

export interface CompiledTargetSamplerOptions {
  /**
   * 'fast' swaps smooth Catmull-Rom bicubic for scalar bilinear (4x fewer taps, visually
   * equivalent for live 3D/2D previews). Pixel-mode sampling always stays nearest-neighbor.
   */
  readonly interpolation?: 'default' | 'fast';
}

/** Allocation-free compiled sampler for the active target texture. */
export interface CompiledTargetSampler {
  /** Resolves which target cube face an outward physical cube normal points at. */
  readonly resolveFaceForNormal: (normal: Vec3) => CubeFaceId;
  /**
   * Samples the target at physical 3D point (x, y, z) into `out[0..3]`.
   * `precomputedFace` avoids repeated face selection in cube mode when supplied.
   */
  readonly sampleInto: (
    x: number,
    y: number,
    z: number,
    out: Float64Array | number[],
    precomputedFace: CubeFaceId | null,
  ) => void;
}

export function compileTargetSampler(
  source: TargetTextureSource,
  options?: CompiledTargetSamplerOptions,
): CompiledTargetSampler {
  const useFastBilinear =
    source.samplingMode !== 'pixel' && options?.interpolation === 'fast';

  if (source.mode === 'equirectangular') {
    // Compose roll (Z) -> pitch (X) -> yaw (Y) into a 3x3 rotation matrix once.
    const rot = source.rotation;
    let rxx = 1;
    let rxy = 0;
    let rxz = 0;
    let ryx = 0;
    let ryy = 1;
    let ryz = 0;
    let rzx = 0;
    let rzy = 0;
    let rzz = 1;
    if (rot && (rot.yawDeg !== 0 || rot.pitchDeg !== 0 || rot.rollDeg !== 0)) {
      const ex = rotateEulerDeg({ x: 1, y: 0, z: 0 }, rot);
      const ey = rotateEulerDeg({ x: 0, y: 1, z: 0 }, rot);
      const ez = rotateEulerDeg({ x: 0, y: 0, z: 1 }, rot);
      rxx = ex.x; rxy = ex.y; rxz = ex.z;
      ryx = ey.x; ryy = ey.y; ryz = ey.z;
      rzx = ez.x; rzy = ez.y; rzz = ez.z;
    }
    const panorama = source.panorama;
    const isPixel = source.samplingMode === 'pixel';
    const twoPi = Math.PI * 2;
    const invPi = 1 / Math.PI;

    return {
      resolveFaceForNormal: () => 'front',
      sampleInto: (x, y, z, out) => {
        const tx = rxx * x + ryx * y + rzx * z;
        const ty = rxy * x + ryy * y + rzy * z;
        const tz = rxz * x + ryz * y + rzz * z;
        const r = Math.sqrt(tx * tx + ty * ty + tz * tz);
        let lat = 0;
        if (r > 1e-12) {
          const ny = ty / r;
          lat = Math.asin(ny > 1 ? 1 : ny < -1 ? -1 : ny);
        }
        const u = Math.atan2(tx, tz) / twoPi + 0.5;
        const v = lat * invPi + 0.5;
        if (isPixel) {
          sampleNearestInto(panorama, u, v, true, out);
        } else if (useFastBilinear) {
          sampleRgbaBilinearInto(panorama, u, v, true, out);
        } else {
          sampleBicubicInto(panorama, u, v, true, out);
        }
      },
    };
  }

  // Compose rotatePointForOrientation (pole roll + blowhole mapping) into a matrix once.
  const blowhole = source.blowholeFace ?? 'bottom';
  const poleRoll = source.poleRollDeg ?? 0;
  const mx = rotatePointForOrientation({ x: 1, y: 0, z: 0 }, blowhole, poleRoll);
  const my = rotatePointForOrientation({ x: 0, y: 1, z: 0 }, blowhole, poleRoll);
  const mz = rotatePointForOrientation({ x: 0, y: 0, z: 1 }, blowhole, poleRoll);
  const m00 = mx.x; const m01 = mx.y; const m02 = mx.z;
  const m10 = my.x; const m11 = my.y; const m12 = my.z;
  const m20 = mz.x; const m21 = mz.y; const m22 = mz.z;
  const faces = source.faces;
  const isPixel = source.samplingMode === 'pixel';

  const dominate = (tx: number, ty: number, tz: number): CubeFaceId => {
    const ax = Math.abs(tx);
    const ay = Math.abs(ty);
    const az = Math.abs(tz);
    if (ay >= ax && ay >= az) return ty >= 0 ? 'top' : 'bottom';
    if (ax >= ay && ax >= az) return tx >= 0 ? 'right' : 'left';
    return tz >= 0 ? 'front' : 'back';
  };

  const resolveFaceForNormal = (normal: Vec3): CubeFaceId => {
    const tx = m00 * normal.x + m10 * normal.y + m20 * normal.z;
    const ty = m01 * normal.x + m11 * normal.y + m21 * normal.z;
    const tz = m02 * normal.x + m12 * normal.y + m22 * normal.z;
    return dominate(tx, ty, tz);
  };

  return {
    resolveFaceForNormal,
    sampleInto: (x, y, z, out, precomputedFace) => {
      const tx = m00 * x + m10 * y + m20 * z;
      const ty = m01 * x + m11 * y + m21 * z;
      const tz = m02 * x + m12 * y + m22 * z;
      const faceId = precomputedFace ?? dominate(tx, ty, tz);
      const frame = CUBE_FACE_FRAMES[faceId];
      const fu =
        ((tx * frame.tangentU.x + ty * frame.tangentU.y + tz * frame.tangentU.z) /
          CUBE_HALF_SIZE +
          1) *
        0.5;
      const fv =
        ((tx * frame.tangentV.x + ty * frame.tangentV.y + tz * frame.tangentV.z) /
          CUBE_HALF_SIZE +
          1) *
        0.5;
      const tex = faces[faceId];
      if (isPixel) {
        sampleNearestInto(tex, fu, fv, false, out);
      } else if (useFastBilinear) {
        sampleRgbaBilinearInto(tex, fu, fv, false, out);
      } else {
        sampleBicubicInto(tex, fu, fv, false, out);
      }
    },
  };
}
