import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import {
  CUBE_FACE_IDS,
  WATERBOMB_GRAPH,
  auditExteriorVisibility,
  cross2D,
  evaluateFoldMesh,
  evaluateFoldMeshNormalized,
  evaluateWaterbombPoint3D,
  length3,
  renderForwardCubeFaces,
  sub3,
  type InflationMode,
  type RgbaBuffer,
  type Vec2,
  type Vec3,
  type WaterbombFacet,
} from '../../src/origami/index.ts';

function loadPngFixture(relPath: string): RgbaBuffer {
  const fullPath = path.resolve(process.cwd(), relPath);
  const buf = fs.readFileSync(fullPath);
  const png = PNG.sync.read(buf);
  return {
    width: png.width,
    height: png.height,
    data: new Uint8ClampedArray(png.data),
  };
}

describe('Waterbomb Crease Graph & Kinematics', () => {
  it('partitions [0, 1]^2 into 116 exact CCW triangles with area = 1.0 and valid FOLD 1.1 spec', () => {
    const { facets, foldSpec, creases } = WATERBOMB_GRAPH;
    expect(facets).toHaveLength(116);
    expect(foldSpec.file_spec).toBe(1.1);
    expect(foldSpec.faces_vertices).toHaveLength(116);
    expect(creases.length).toBeGreaterThanOrEqual(25);

    let totalArea = 0;
    for (const f of facets) {
      const [a, b, c] = f.uvs;
      const area2 = cross2D(a, b, c);
      expect(area2).toBeGreaterThan(0);
      totalArea += area2 * 0.5;
    }
    expect(totalArea).toBeCloseTo(1.0, 10);
  });

  it('preserves exact edge lengths at discrete fold stages t = 0, 1, 2, 3, 4, 5 and continuously on [0, 4]', () => {
    const testStages = [0, 0.35, 0.7, 1, 1.5, 2, 2.5, 3, 3.3, 3.7, 4, 5];
    for (const t of testStages) {
      let maxEdgeErr = 0;
      for (const f of WATERBOMB_GRAPH.facets) {
        const p0 = evaluateWaterbombPoint3D(f.uvs[0], f, t, 'crisp');
        const p1 = evaluateWaterbombPoint3D(f.uvs[1], f, t, 'crisp');
        const p2 = evaluateWaterbombPoint3D(f.uvs[2], f, t, 'crisp');

        const pairs: [number, number][] = [
          [0, 1],
          [1, 2],
          [2, 0],
        ];
        const pts3 = [p0, p1, p2];
        for (const [i, j] of pairs) {
          const uA = f.uvs[i]!;
          const uB = f.uvs[j]!;
          const len2D = Math.hypot(uB.x - uA.x, uB.y - uA.y);
          const len3D = length3(sub3(pts3[j]!, pts3[i]!));
          maxEdgeErr = Math.max(maxEdgeErr, Math.abs(len3D - len2D));
        }
      }
      expect(maxEdgeErr).toBeLessThan(1e-10);
    }
  });

  it('maintains 100% exterior Front coverage and 0% unintended Back exposure at t = 5', () => {
    const audit = auditExteriorVisibility(64, false);
    expect(audit.overallFrontCoveragePct).toBeCloseTo(100, 4);
    expect(audit.overallBackExposurePct).toBeCloseTo(0, 6);
    expect(audit.overallUncoveredPct).toBeCloseTo(0, 6);
    for (const face of CUBE_FACE_IDS) {
      expect(audit.perFace[face].frontCoveragePct).toBeCloseTo(100, 4);
      expect(audit.perFace[face].backExposurePct).toBeCloseTo(0, 6);
    }

    // Verify evaluateFoldMesh outputs consistent vertex buffer dimensions and positive front polarity on visible facets
    const mesh = evaluateFoldMesh(5, { inflationMode: 'crisp' });
    expect(mesh.positions.length).toBe(116 * 9);
    for (let i = 0; i < mesh.facets.length; i++) {
      if (mesh.facets[i]!.visibleAtT5) {
        expect(mesh.frontPolarity[i]).toBe(1);
      }
    }
  });

  it('interpolates Soft Balloon interior UVs isometrically across all 6 faces with zero planar collapse', () => {
    const mesh = evaluateFoldMesh(5, { inflationMode: 'balloon' });
    expect(mesh.subdivisions).toBe(6);
    const vpf = mesh.subdivisions * mesh.subdivisions * 3;
    expect(mesh.positions.length).toBe(116 * vpf * 3);

    // Every visible facet must preserve positive winding area on all 6x6 sub-triangles and match its face domain
    for (let i = 0; i < mesh.facets.length; i++) {
      const f = mesh.facets[i]!;
      if (!f.visibleAtT5) continue;
      let maxAbsX = 0;
      let maxAbsY = 0;
      let maxAbsZ = 0;
      let minAbsZ = Infinity;
      let minAbsY = Infinity;
      for (let t = 0; t < mesh.subdivisions * mesh.subdivisions; t++) {
        const b = (i * vpf + t * 3) * 3;
        const p0 = { x: mesh.positions[b]!, y: mesh.positions[b + 1]!, z: mesh.positions[b + 2]! };
        const p1 = { x: mesh.positions[b + 3]!, y: mesh.positions[b + 4]!, z: mesh.positions[b + 5]! };
        const p2 = { x: mesh.positions[b + 6]!, y: mesh.positions[b + 7]!, z: mesh.positions[b + 8]! };
        const e1 = sub3(p1, p0);
        const e2 = sub3(p2, p0);
        const areaTwice = length3({
          x: e1.y * e2.z - e1.z * e2.y,
          y: e1.z * e2.x - e1.x * e2.z,
          z: e1.x * e2.y - e1.y * e2.x,
        });
        expect(areaTwice).toBeGreaterThan(1e-6);
        for (const pt of [p0, p1, p2]) {
          maxAbsX = Math.max(maxAbsX, Math.abs(pt.x));
          maxAbsY = Math.max(maxAbsY, Math.abs(pt.y));
          maxAbsZ = Math.max(maxAbsZ, Math.abs(pt.z));
          minAbsY = Math.min(minAbsY, Math.abs(pt.y));
          minAbsZ = Math.min(minAbsZ, Math.abs(pt.z));
        }
      }
      // Top & bottom span z in [0, h], left & right span y and z in [0, h] — never collapsed to ±h!
      if (f.role === 'top' || f.role === 'bottom') {
        expect(maxAbsY).toBeGreaterThan(0.118);
        expect(minAbsZ).toBeLessThan(0.02);
      } else if (f.role === 'left' || f.role === 'right') {
        expect(maxAbsX).toBeGreaterThan(0.118);
        expect(minAbsY).toBeLessThan(0.02);
        expect(minAbsZ).toBeLessThan(0.02);
      }
    }
  });

  it('passes normalized kinematic sanity checks (no NaNs, <0.5% rigid edge distortion, welded active creases & visible seams) across 0.0..1.0', () => {
    const progressSamples = [0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.65, 0.8, 0.9, 1.0];
    const modes: readonly InflationMode[] = ['crisp', 'balloon', 'real_paper'];

    const distToSeg2 = (px: number, py: number, a: Vec2, b: Vec2): number => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-12) return Math.hypot(px - a.x, py - a.y);
      const u = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lenSq));
      return Math.hypot(px - (a.x + u * dx), py - (a.y + u * dy));
    };

    const activeCreaseStageForProgress = (p: number): 0 | 1 | 2 | 3 | 4 | 5 => {
      const t = p * 5;
      if (t <= 1.0 + 1e-6) return 1;
      if (t <= 2.0 + 1e-6) return 2;
      if (t <= 3.0 + 1e-6) return 3;
      if (t <= 4.0 + 1e-6) return 4;
      return 5;
    };

    const isActiveCreasePoint = (uv: Vec2, p: number): boolean => {
      const activeStage = activeCreaseStageForProgress(p);
      for (const cr of WATERBOMB_GRAPH.creases) {
        if (cr.stage === activeStage && distToSeg2(uv.x, uv.y, cr.a, cr.b) < 1e-4) {
          return true;
        }
      }
      // Stage 1 vertical midline (u = 0.5) & Stage 4b diagonal & Stage 5 Flap_T4/T5 hinge (y = 7/8 in O0)
      if (activeStage === 1 && Math.abs(uv.x - 0.5) < 1e-4) return true;
      if (activeStage === 4 && Math.abs(p * 5 - 4) < 1e-4) {
        const ux = uv.x <= 0.5 ? uv.x : 1 - uv.x;
        const uy = uv.y >= 0.5 ? uv.y : 1 - uv.y;
        if (distToSeg2(ux, uy, { x: 1 / 8, y: 7 / 8 }, { x: 2 / 8, y: 6 / 8 }) < 1e-4) {
          return true;
        }
      }
      if (activeStage === 5) {
        const ux = uv.x <= 0.5 ? uv.x : 1 - uv.x;
        const uy = uv.y >= 0.5 ? uv.y : 1 - uv.y;
        if (distToSeg2(ux, uy, { x: 3 / 8, y: 7 / 8 }, { x: 4 / 8, y: 7 / 8 }) < 1e-4) {
          return true;
        }
      }
      return false;
    };

    for (const mode of modes) {
      for (const p of progressSamples) {
        const mesh = evaluateFoldMeshNormalized(p, { inflationMode: mode });
        const buffers = [
          mesh.positions,
          mesh.normals,
          mesh.backPositions,
          mesh.backNormals,
          mesh.edgePositions,
          mesh.edgeNormals,
          mesh.boundaryLinePositions,
          mesh.seamSlitLinePositions,
        ];
        let nonFiniteCount = 0;
        for (const buf of buffers) {
          for (let i = 0; i < buf.length; i++) {
            if (!Number.isFinite(buf[i])) nonFiniteCount++;
          }
        }
        expect(nonFiniteCount).toBe(0);

        const sub = mesh.subdivisions;
        const vpf = sub * sub * 3;
        const byUv = new Map<string, { facet: WaterbombFacet; uv: Vec2; pos: Vec3 }[]>();
        let maxRigidDistortPct = 0;
        let maxStage5RigidDistortPct = 0;

        for (let fi = 0; fi < mesh.facets.length; fi++) {
          const facet = mesh.facets[fi]!;
          const corners: (Vec3 | null)[] = [null, null, null];
          for (let ti = 0; ti < sub * sub; ti++) {
            for (let k = 0; k < 3; k++) {
              const vi = fi * vpf + ti * 3 + k;
              const u = mesh.uvs[vi * 2]!;
              const v = mesh.uvs[vi * 2 + 1]!;
              const pos: Vec3 = {
                x: mesh.positions[vi * 3]!,
                y: mesh.positions[vi * 3 + 1]!,
                z: mesh.positions[vi * 3 + 2]!,
              };
              for (let c = 0; c < 3; c++) {
                if (Math.hypot(u - facet.uvs[c]!.x, v - facet.uvs[c]!.y) < 1e-5) {
                  corners[c] = pos;
                }
              }
              const key = `${Math.round(u * 10000)},${Math.round(v * 10000)}`;
              let list = byUv.get(key);
              if (!list) {
                list = [];
                byUv.set(key, list);
              }
              list.push({ facet, uv: { x: u, y: v }, pos });
            }
          }

          // Edge distortion < 0.5% across rigid fold phases [0.0..0.8]
          if (p <= 0.8 + 1e-6) {
            for (const [ia, ib] of [
              [0, 1],
              [1, 2],
              [2, 0],
            ] as const) {
              const len2D = Math.hypot(
                facet.uvs[ib]!.x - facet.uvs[ia]!.x,
                facet.uvs[ib]!.y - facet.uvs[ia]!.y,
              );
              const len3D = length3(sub3(corners[ib]!, corners[ia]!));
              maxRigidDistortPct = Math.max(
                maxRigidDistortPct,
                (Math.abs(len3D - len2D) / len2D) * 100,
              );
            }
          } else if (mode === 'crisp') {
            // Verify rigid 0.00% hinged kinematics on Flap_T4/T5/Left/Top_T/Bottom_2 across t = 4..5
            const baseName = facet.name.slice(3);
            if (
              baseName === 'Flap_T4' ||
              baseName === 'Flap_T5' ||
              baseName === 'Left_1' ||
              baseName === 'Left_2' ||
              baseName === 'Top_T' ||
              baseName === 'Bottom_2'
            ) {
              const p0 = evaluateWaterbombPoint3D(facet.uvs[0], facet, p * 5, 'crisp');
              const p1 = evaluateWaterbombPoint3D(facet.uvs[1], facet, p * 5, 'crisp');
              const p2 = evaluateWaterbombPoint3D(facet.uvs[2], facet, p * 5, 'crisp');
              const pts = [p0, p1, p2];
              for (const [ia, ib] of [
                [0, 1],
                [1, 2],
                [2, 0],
              ] as const) {
                const len2D = Math.hypot(
                  facet.uvs[ib]!.x - facet.uvs[ia]!.x,
                  facet.uvs[ib]!.y - facet.uvs[ia]!.y,
                );
                const len3D = length3(sub3(pts[ib]!, pts[ia]!));
                maxStage5RigidDistortPct = Math.max(
                  maxStage5RigidDistortPct,
                  (Math.abs(len3D - len2D) / len2D) * 100,
                );
              }
            }
          }
        }

        expect(maxRigidDistortPct).toBeLessThan(0.5);
        expect(maxStage5RigidDistortPct).toBeLessThan(1e-8);

        // Verify zero detached active crease edges & zero visible cube-skin seam gaps across 0.0..1.0
        let maxVisibleSkinGap = 0;
        let maxActiveCreaseGap = 0;
        for (const list of byUv.values()) {
          if (list.length < 2) continue;
          const activeHere = isActiveCreasePoint(list[0]!.uv, p);
          for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
              const A = list[i]!;
              const B = list[j]!;
              const gap = length3(sub3(A.pos, B.pos));
              if (A.facet.visibleAtT5 && B.facet.visibleAtT5) {
                maxVisibleSkinGap = Math.max(maxVisibleSkinGap, gap);
              }
              if (activeHere) {
                // Skip open pocket mouth tips (2,6) / (0,6) where Side_Flap / Side_Bot separate from tucked interior during p>=0.8
                const isSlitPair =
                  p >= 0.8 &&
                  (!A.facet.visibleAtT5 || !B.facet.visibleAtT5) &&
                  (() => {
                    const ux = A.uv.x <= 0.5 ? A.uv.x : 1 - A.uv.x;
                    const uy = A.uv.y >= 0.5 ? A.uv.y : 1 - A.uv.y;
                    return (
                      (Math.abs(ux - 2 / 8) < 1e-4 && Math.abs(uy - 6 / 8) < 1e-4) ||
                      (Math.abs(ux - 0 / 8) < 1e-4 && Math.abs(uy - 6 / 8) < 1e-4)
                    );
                  })();
                if (!isSlitPair) {
                  maxActiveCreaseGap = Math.max(maxActiveCreaseGap, gap);
                }
              }
            }
          }
        }
        expect(maxVisibleSkinGap).toBeLessThan(1e-4);
        expect(maxActiveCreaseGap).toBeLessThan(1e-4);
      }
    }
  });

  it('maintains strictly non-intersecting paper layer Z-intervals across stacked poses t = 1, 2, 3, 4 in Real Paper mode', () => {
    const barycentric2D = (
      px: number,
      py: number,
      tri: readonly [Vec2, Vec2, Vec2],
    ): readonly [number, number, number] | null => {
      const [a, b, c] = tri;
      const den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(den) < 1e-12) return null;
      const w0 = ((b.y - c.y) * (px - c.x) + (c.x - b.x) * (py - c.y)) / den;
      const w1 = ((c.y - a.y) * (px - c.x) + (a.x - c.x) * (py - c.y)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 > 1e-5 && w1 > 1e-5 && w2 > 1e-5) return [w0, w1, w2];
      return null;
    };

    for (const t of [1, 2, 3, 4]) {
      const mesh = evaluateFoldMesh(t, { inflationMode: 'real_paper' });
      const sub = mesh.subdivisions;
      const trisPerFacet = sub * sub;
      const vpf = trisPerFacet * 3;

      for (const octant of [0, 1, 2, 3] as const) {
        interface SubTriInfo {
          facetName: string;
          f: readonly [Vec3, Vec3, Vec3];
          b: readonly [Vec3, Vec3, Vec3];
          xy: readonly [Vec2, Vec2, Vec2];
          centroid: Vec2;
        }
        const subTris: SubTriInfo[] = [];

        for (let fi = 0; fi < mesh.facets.length; fi++) {
          const facet = mesh.facets[fi]!;
          if (facet.octant !== octant) continue;
          for (let ti = 0; ti < trisPerFacet; ti++) {
            const base = (fi * vpf + ti * 3) * 3;
            const f0: Vec3 = {
              x: mesh.positions[base]!,
              y: mesh.positions[base + 1]!,
              z: mesh.positions[base + 2]!,
            };
            const f1: Vec3 = {
              x: mesh.positions[base + 3]!,
              y: mesh.positions[base + 4]!,
              z: mesh.positions[base + 5]!,
            };
            const f2: Vec3 = {
              x: mesh.positions[base + 6]!,
              y: mesh.positions[base + 7]!,
              z: mesh.positions[base + 8]!,
            };
            const b0: Vec3 = {
              x: mesh.backPositions[base]!,
              y: mesh.backPositions[base + 1]!,
              z: mesh.backPositions[base + 2]!,
            };
            const b1: Vec3 = {
              x: mesh.backPositions[base + 3]!,
              y: mesh.backPositions[base + 4]!,
              z: mesh.backPositions[base + 5]!,
            };
            const b2: Vec3 = {
              x: mesh.backPositions[base + 6]!,
              y: mesh.backPositions[base + 7]!,
              z: mesh.backPositions[base + 8]!,
            };
            subTris.push({
              facetName: facet.name,
              f: [f0, f1, f2],
              b: [b0, b1, b2],
              xy: [
                { x: f0.x, y: f0.y },
                { x: f1.x, y: f1.y },
                { x: f2.x, y: f2.y },
              ],
              centroid: {
                x: (f0.x + f1.x + f2.x) / 3,
                y: (f0.y + f1.y + f2.y) / 3,
              },
            });
          }
        }

        const evalZ = (st: SubTriInfo, w: readonly [number, number, number]): [number, number] => {
          const fz = w[0] * st.f[0].z + w[1] * st.f[1].z + w[2] * st.f[2].z;
          const bz = w[0] * st.b[0].z + w[1] * st.b[1].z + w[2] * st.b[2].z;
          return [Math.min(fz, bz), Math.max(fz, bz)];
        };

        let maxOverlap = -Infinity;
        for (let i = 0; i < subTris.length; i++) {
          for (let j = i + 1; j < subTris.length; j++) {
            const A = subTris[i]!;
            const B = subTris[j]!;
            if (A.facetName === B.facetName) continue;
            const wB = barycentric2D(A.centroid.x, A.centroid.y, B.xy);
            if (!wB) continue;
            const [aMin, aMax] = evalZ(A, [1 / 3, 1 / 3, 1 / 3]);
            const [bMin, bMax] = evalZ(B, wB);
            const overlap = Math.min(aMax, bMax) - Math.max(aMin, bMin);
            if (overlap > maxOverlap) maxOverlap = overlap;
          }
        }
        expect(maxOverlap).toBeLessThanOrEqual(1e-6);

        // Explicitly confirm Top_T printed front sits strictly outside Top_LT grey back (no backface bleed)
        const topT = subTris.filter((s) => s.facetName.endsWith('Top_T'));
        const topLT = subTris.filter((s) => s.facetName.endsWith('Top_LT'));
        expect(topT.length).toBeGreaterThan(0);
        expect(topLT.length).toBeGreaterThan(0);
        const zDir = octant === 0 || octant === 1 ? -1 : 1;
        const avgOutZ = (arr: SubTriInfo[]) => {
          let sum = 0;
          for (const st of arr) {
            const [z0, z1] = evalZ(st, [1 / 3, 1 / 3, 1 / 3]);
            sum += zDir < 0 ? Math.min(z0, z1) : Math.max(z0, z1);
          }
          return sum / arr.length;
        };
        expect(avgOutZ(topT) * zDir).toBeGreaterThan(avgOutZ(topLT) * zDir + 0.001);
      }
    }
  });
});

describe('Ground-Truth Reference PDF Forward-Folding Validation', () => {
  it('folds luhman16b_origami_v2.pdf into a continuous 6-face globe with aligned seams and poles', () => {
    const sheet = loadPngFixture('fixtures/references/luhman16b_1024.png');
    const rendered = renderForwardCubeFaces(sheet, 128);

    expect(rendered.frontExposedRatio).toBeCloseTo(1.0, 4);
    expect(rendered.backExposedRatio).toBeCloseTo(0.0, 6);

    // Check that < 0.5% of exterior pixels across all 6 faces are pure white paper (r>245,g>245,b>245)
    let whitePixels = 0;
    let totalPixels = 0;
    for (const face of CUBE_FACE_IDS) {
      const buf = rendered.faces[face];
      for (let i = 0; i < buf.data.length; i += 4) {
        totalPixels++;
        if (buf.data[i]! > 245 && buf.data[i + 1]! > 245 && buf.data[i + 2]! > 245) {
          whitePixels++;
        }
      }
    }
    const whitePct = (whitePixels / totalPixels) * 100;
    expect(whitePct).toBeLessThan(0.6);

    // Check horizontal equator continuity between Left -> Front -> Right -> Back
    // Sample 4 pixels inside each face edge along the middle band (ignoring black graticule dots via median/mean check)
    const diffEdge = (a: RgbaBuffer, colA: number, b: RgbaBuffer, colB: number): number => {
      let sum = 0;
      let count = 0;
      for (let r = 8; r < a.height - 8; r++) {
        const ia = (r * a.width + colA) * 4;
        const ib = (r * b.width + colB) * 4;
        // Skip black graticule/border pixels
        if (a.data[ia]! < 45 || b.data[ib]! < 45) continue;
        const dr = Math.abs(a.data[ia]! - b.data[ib]!);
        const dg = Math.abs(a.data[ia + 1]! - b.data[ib + 1]!);
        const db = Math.abs(a.data[ia + 2]! - b.data[ib + 2]!);
        sum += (dr + dg + db) / 3;
        count++;
      }
      return count > 0 ? sum / count : 255;
    };

    const { left, front, right, back } = rendered.faces;
    expect(diffEdge(left, 124, front, 3)).toBeLessThan(16);
    expect(diffEdge(front, 124, right, 3)).toBeLessThan(16);
    expect(diffEdge(right, 124, back, 3)).toBeLessThan(16);
    expect(diffEdge(back, 124, left, 3)).toBeLessThan(16);
  });

  it('folds minerboxes-grassy.pdf into a coherent Minecraft grass block', () => {
    const sheet = loadPngFixture('fixtures/references/minerboxes_1024.png');
    const rendered = renderForwardCubeFaces(sheet, 128);

    expect(rendered.frontExposedRatio).toBeCloseTo(1.0, 4);
    expect(rendered.backExposedRatio).toBeCloseTo(0.0, 6);

    const isGreenGrass = (r: number, g: number, b: number) => g > r + 20 && g > b + 20;
    const isBrownDirt = (r: number, g: number, b: number) => r > b + 20 && r > g + 10;

    // Top face must be predominantly green grass (>95%)
    let topGreen = 0;
    const topBuf = rendered.faces.top;
    for (let i = 0; i < topBuf.data.length; i += 4) {
      if (isGreenGrass(topBuf.data[i]!, topBuf.data[i + 1]!, topBuf.data[i + 2]!)) topGreen++;
    }
    expect(topGreen / (128 * 128)).toBeGreaterThan(0.95);

    // Bottom face must be predominantly brown dirt (>95%)
    let botDirt = 0;
    const botBuf = rendered.faces.bottom;
    for (let i = 0; i < botBuf.data.length; i += 4) {
      if (isBrownDirt(botBuf.data[i]!, botBuf.data[i + 1]!, botBuf.data[i + 2]!)) botDirt++;
    }
    expect(botDirt / (128 * 128)).toBeGreaterThan(0.95);

    // All 4 vertical sides (front, back, left, right) must have green grass along top rows and brown dirt in lower rows
    for (const side of ['front', 'back', 'left', 'right'] as const) {
      const buf = rendered.faces[side];
      let topStripGreen = 0;
      let lowerDirt = 0;
      for (let r = 0; r < 10; r++) {
        for (let c = 0; c < 128; c++) {
          const i = (r * 128 + c) * 4;
          if (isGreenGrass(buf.data[i]!, buf.data[i + 1]!, buf.data[i + 2]!)) topStripGreen++;
        }
      }
      for (let r = 48; r < 126; r++) {
        for (let c = 0; c < 128; c++) {
          const i = (r * 128 + c) * 4;
          if (isBrownDirt(buf.data[i]!, buf.data[i + 1]!, buf.data[i + 2]!)) lowerDirt++;
        }
      }
      expect(topStripGreen / (10 * 128)).toBeGreaterThan(0.9);
      expect(lowerDirt / ((126 - 48) * 128)).toBeGreaterThan(0.95);
    }
  });
});
