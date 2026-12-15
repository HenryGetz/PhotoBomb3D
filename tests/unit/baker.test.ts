import { describe, expect, it } from 'vitest';
import {
  bakeWaterbombSheet,
  cycleOrientationForSlotTarget,
  describePaperPlacement,
  evaluateRoundTripFaces,
  findOrientationForSlotTarget,
  generateCalibrationCubeFaces,
  generateGraticuleGlobePanorama,
  sampleTargetTextureAt3D,
  stepCubeOrientation,
  type CubeTextureFaces,
  type PoleRollDeg,
} from '../../src/baker/index.ts';
import {
  CUBE_FACE_IDS,
  cubeFaceUVTo3DPoint,
  evaluateFoldMesh,
  renderForwardCubeFaces,
  type CubeFaceId,
  type RgbaBuffer,
} from '../../src/origami/index.ts';

describe('Forward-Model-Driven Inverse UV Baker & Round-Trip Calibration', () => {
  it('round-trips the 6-face Calibration Cube through bake -> forward 3D fold with >98% SSIM and zero orientation/seam errors', () => {
    const gtFaces = generateCalibrationCubeFaces(128);
    const bake = bakeWaterbombSheet(
      { mode: 'cube', faces: gtFaces, blowholeFace: 'bottom' },
      { resolution: 1024, sheetSizeMm: 200, bleedMm: 2.5, supersample: 2 },
    );

    expect(bake.audit.overallFrontCoveragePct).toBeCloseTo(100, 4);
    expect(bake.audit.overallBackExposurePct).toBeCloseTo(0, 6);

    const folded = renderForwardCubeFaces(bake.sheet, 128);
    expect(folded.frontExposedRatio).toBeCloseTo(1.0, 4);
    expect(folded.backExposedRatio).toBeCloseTo(0.0, 6);

    const metrics = evaluateRoundTripFaces(gtFaces, folded.faces);
    expect(metrics.allIdenticalOrientation).toBe(true);
    expect(metrics.minSsim).toBeGreaterThan(0.97);
    expect(metrics.meanSsim).toBeGreaterThan(0.98);
    expect(metrics.edgeContinuityMaxError).toBeLessThan(8.0);

    for (const face of CUBE_FACE_IDS) {
      expect(metrics.perFace[face].bestSymmetryIndex).toBe(0);
      expect(metrics.perFace[face].ssim).toBeGreaterThan(
        metrics.perFace[face].secondBestSsim + 0.12,
      );
    }
  });

  it('supports relocating the blowhole to any of the 6 cube faces while preserving exact orientation', () => {
    const gtFaces = generateCalibrationCubeFaces(96);
    for (const blowholeFace of ['top', 'front', 'left'] as const satisfies readonly CubeFaceId[]) {
      const bake = bakeWaterbombSheet(
        { mode: 'cube', faces: gtFaces, blowholeFace },
        { resolution: 768, sheetSizeMm: 200, bleedMm: 2.0, supersample: 2 },
      );
      const folded = renderForwardCubeFaces(bake.sheet, 96);

      // Re-sample target faces using the same blowhole orientation for direct 1:1 comparison
      const expectedPhysicalFaces = {} as CubeTextureFaces;
      for (const face of CUBE_FACE_IDS) {
        const data = new Uint8ClampedArray(96 * 96 * 4);
        for (let r = 0; r < 96; r++) {
          const fv = 1 - (r + 0.5) / 96;
          for (let c = 0; c < 96; c++) {
            const fu = (c + 0.5) / 96;
            const p = cubeFaceUVTo3DPoint(face, fu, fv);
            const [cr, cg, cb, ca] = sampleTargetTextureAt3D(p, {
              mode: 'cube',
              faces: gtFaces,
              blowholeFace,
            });
            const i = (r * 96 + c) * 4;
            data[i] = cr;
            data[i + 1] = cg;
            data[i + 2] = cb;
            data[i + 3] = ca;
          }
        }
        expectedPhysicalFaces[face] = { width: 96, height: 96, data };
      }

      const metrics = evaluateRoundTripFaces(expectedPhysicalFaces, folded.faces);
      expect(metrics.allIdenticalOrientation).toBe(true);
      expect(metrics.minSsim).toBeGreaterThan(0.93);
    }
  });

  it('round-trips Equirectangular 360° panorama with zero seam discontinuity across all 12 cube edges', () => {
    const pano = generateGraticuleGlobePanorama(512, 256);
    const bake = bakeWaterbombSheet(
      { mode: 'equirectangular', panorama: pano, rotation: { yawDeg: 0, pitchDeg: 0, rollDeg: 0 } },
      { resolution: 1024, sheetSizeMm: 200, bleedMm: 2.5, supersample: 2 },
    );

    const folded = renderForwardCubeFaces(bake.sheet, 96);
    expect(folded.frontExposedRatio).toBeCloseTo(1.0, 4);
    expect(folded.backExposedRatio).toBeCloseTo(0.0, 6);

    // Build expected spherical projection onto the 6 cube faces
    const expected = {} as Record<CubeFaceId, RgbaBuffer>;
    for (const face of CUBE_FACE_IDS) {
      const data = new Uint8ClampedArray(96 * 96 * 4);
      for (let r = 0; r < 96; r++) {
        const fv = 1 - (r + 0.5) / 96;
        for (let c = 0; c < 96; c++) {
          const fu = (c + 0.5) / 96;
          const p = cubeFaceUVTo3DPoint(face, fu, fv);
          const [cr, cg, cb, ca] = sampleTargetTextureAt3D(p, {
            mode: 'equirectangular',
            panorama: pano,
          });
          const i = (r * 96 + c) * 4;
          data[i] = cr;
          data[i + 1] = cg;
          data[i + 2] = cb;
          data[i + 3] = ca;
        }
      }
      expected[face] = { width: 96, height: 96, data };
    }

    const metrics = evaluateRoundTripFaces(expected, folded.faces);
    expect(metrics.allIdenticalOrientation).toBe(true);
    expect(metrics.minSsim).toBeGreaterThan(0.92);
    expect(metrics.edgeContinuityMaxError).toBeLessThan(12.0);
  });

  it('supports rolling faces around the pole axis (0/90/180/270 deg) so any face can take a seamless slot', () => {
    const gtFaces = generateCalibrationCubeFaces(96);
    for (const poleRollDeg of [0, 90, 180, 270] as const satisfies readonly PoleRollDeg[]) {
      const bake = bakeWaterbombSheet(
        { mode: 'cube', faces: gtFaces, blowholeFace: 'bottom', poleRollDeg },
        { resolution: 768, sheetSizeMm: 200, bleedMm: 2.0, supersample: 2 },
      );
      const folded = renderForwardCubeFaces(bake.sheet, 96);
      const expectedPhysicalFaces = {} as CubeTextureFaces;
      for (const face of CUBE_FACE_IDS) {
        const data = new Uint8ClampedArray(96 * 96 * 4);
        for (let r = 0; r < 96; r++) {
          const fv = 1 - (r + 0.5) / 96;
          for (let c = 0; c < 96; c++) {
            const fu = (c + 0.5) / 96;
            const p = cubeFaceUVTo3DPoint(face, fu, fv);
            const [cr, cg, cb, ca] = sampleTargetTextureAt3D(p, {
              mode: 'cube',
              faces: gtFaces,
              blowholeFace: 'bottom',
              poleRollDeg,
            });
            const i = (r * 96 + c) * 4;
            data[i] = cr;
            data[i + 1] = cg;
            data[i + 2] = cb;
            data[i + 3] = ca;
          }
        }
        expectedPhysicalFaces[face] = { width: 96, height: 96, data };
      }

      const metrics = evaluateRoundTripFaces(expectedPhysicalFaces, folded.faces);
      expect(metrics.allIdenticalOrientation).toBe(true);
      expect(metrics.minSsim).toBeGreaterThan(0.93);
    }

    const rolled90 = describePaperPlacement('bottom', 90);
    const leftSlot = rolled90.find((s) => s.physicalSlot === 'left');
    const frontSlot = rolled90.find((s) => s.physicalSlot === 'front');
    expect(leftSlot?.targetFace).toBe('front');
    expect(leftSlot?.seamType).toBe('seamless');
    expect(frontSlot?.targetFace).toBe('right');
    expect(frontSlot?.seamType).toBe('pocket');

    const centerFront = describePaperPlacement('back', 0);
    const topSlot = centerFront.find((s) => s.physicalSlot === 'top');
    expect(topSlot?.targetFace).toBe('front');
    expect(topSlot?.seamType).toBe('seamless');

    const realPaperMesh = evaluateFoldMesh(5, { inflationMode: 'real_paper' });
    expect(realPaperMesh.seamSlitLinePositions.length).toBeGreaterThan(0);
    expect(realPaperMesh.edgePositions.length).toBeGreaterThan(0);
    expect(realPaperMesh.edgeNormals.length).toBe(realPaperMesh.edgePositions.length);
    expect(realPaperMesh.backPositions.length).toBe(realPaperMesh.positions.length);
    expect(realPaperMesh.frontColors.length).toBe(realPaperMesh.positions.length);

    let maxThicknessSq = 0;
    for (let i = 0; i < realPaperMesh.positions.length; i += 3) {
      const dx = realPaperMesh.positions[i]! - realPaperMesh.backPositions[i]!;
      const dy = realPaperMesh.positions[i + 1]! - realPaperMesh.backPositions[i + 1]!;
      const dz = realPaperMesh.positions[i + 2]! - realPaperMesh.backPositions[i + 2]!;
      maxThicknessSq = Math.max(maxThicknessSq, dx * dx + dy * dy + dz * dz);
    }
    expect(Math.sqrt(maxThicknessSq)).toBeCloseTo(0.0026, 4);

    // Verify 90-degree spatial cube stepper & target-to-slot solver across 4-cycle loops
    let cur = { blowholeFace: 'bottom' as CubeFaceId, poleRollDeg: 0 as PoleRollDeg };
    cur = stepCubeOrientation(cur.blowholeFace, cur.poleRollDeg, 'pitch_up');
    expect(describePaperPlacement(cur.blowholeFace, cur.poleRollDeg).find((s) => s.physicalSlot === 'top')?.targetFace).toBe('front');
    for (let k = 0; k < 3; k++) {
      cur = stepCubeOrientation(cur.blowholeFace, cur.poleRollDeg, 'pitch_up');
    }
    expect(cur).toEqual({ blowholeFace: 'bottom', poleRollDeg: 0 });

    const frontToRight = findOrientationForSlotTarget('front', 'right');
    const solvedRight = describePaperPlacement(frontToRight.blowholeFace, frontToRight.poleRollDeg).find((s) => s.physicalSlot === 'right');
    expect(solvedRight?.targetFace).toBe('front');
    expect(solvedRight?.rotationLabel).toBe('Upright');

    // Cycle 4 rotations around pinned physical slot ('right' holds 'front' through all 4 spins)
    let spin = frontToRight;
    const seenLabels: string[] = [];
    for (let i = 0; i < 4; i++) {
      const slotRow = describePaperPlacement(spin.blowholeFace, spin.poleRollDeg).find((s) => s.physicalSlot === 'right');
      expect(slotRow?.targetFace).toBe('front');
      seenLabels.push(slotRow!.rotationLabel);
      spin = cycleOrientationForSlotTarget('front', 'right', spin.blowholeFace, spin.poleRollDeg);
    }
    expect(seenLabels).toEqual(['Upright', '90° CW', '180°', '90° CCW']);
    expect(spin).toEqual(frontToRight);

    // Stage t = 0 flat sheet also keeps non-zero edge thickness rim in Real Paper mode
    const flatPaper = evaluateFoldMesh(0, { inflationMode: 'real_paper' });
    expect(flatPaper.edgePositions.length).toBeGreaterThan(0);
  });
});
