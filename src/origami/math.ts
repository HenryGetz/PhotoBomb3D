import type { Vec2, Vec3 } from './types.ts';

export function vec2(x: number, y: number): Vec2 {
  return { x, y };
}

export function vec3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale3(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function length3(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function normalize3(a: Vec3): Vec3 {
  const len = length3(a);
  if (len < 1e-12) return { x: 0, y: 0, z: 0 };
  return { x: a.x / len, y: a.y / len, z: a.z / len };
}

export function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

/** Rodrigues' rotation formula around axis passing through origin */
export function rotatePointAroundAxis(
  point: Vec3,
  origin: Vec3,
  unitAxis: Vec3,
  angleRad: number,
): Vec3 {
  if (Math.abs(angleRad) < 1e-12) return point;
  const p = sub3(point, origin);
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const kDotP = dot3(unitAxis, p);
  const kCrossP = cross3(unitAxis, p);
  return {
    x: origin.x + p.x * cosA + kCrossP.x * sinA + unitAxis.x * kDotP * (1 - cosA),
    y: origin.y + p.y * cosA + kCrossP.y * sinA + unitAxis.y * kDotP * (1 - cosA),
    z: origin.z + p.z * cosA + kCrossP.z * sinA + unitAxis.z * kDotP * (1 - cosA),
  };
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

export function cross2D(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

export function pointInTriangle2D(
  px: number,
  py: number,
  a: Vec2,
  b: Vec2,
  c: Vec2,
  eps = 1e-7,
): { inside: boolean; w0: number; w1: number; w2: number } {
  const v0x = c.x - a.x;
  const v0y = c.y - a.y;
  const v1x = b.x - a.x;
  const v1y = b.y - a.y;
  const v2x = px - a.x;
  const v2y = py - a.y;
  const d00 = v0x * v0x + v0y * v0y;
  const d01 = v0x * v1x + v0y * v1y;
  const d11 = v1x * v1x + v1y * v1y;
  const d20 = v2x * v0x + v2y * v0y;
  const d21 = v2x * v1x + v2y * v1y;
  const denom = d00 * d11 - d01 * d01;
  if (Math.abs(denom) < 1e-16) {
    return { inside: false, w0: 0, w1: 0, w2: 0 };
  }
  const inv = 1 / denom;
  const w2 = (d11 * d20 - d01 * d21) * inv;
  const w1 = (d00 * d21 - d01 * d20) * inv;
  const w0 = 1 - w1 - w2;
  const inside = w0 >= -eps && w1 >= -eps && w2 >= -eps;
  return { inside, w0, w1, w2 };
}
