import type { CubeFaceId, RgbaBuffer } from '../origami/index.ts';
import { sampleRgbaBicubic, sampleRgbaBilinearInto, sampleRgbaNearest, type CubeTextureFaces, type SamplingMode } from '../baker/index.ts';

export type CrossNetLayout = '4x3' | '3x4';

export interface CrossNetOptions {
  readonly layout?: 'auto' | CrossNetLayout;
  /** Percentage of each cell width/height trimmed from borders to avoid grid-line bleed (default 0.25%) */
  readonly insetPct?: number;
  readonly offsetX?: number;
  readonly offsetY?: number;
  readonly scale?: number;
  /** 'bilinear' is faster for interactive preset extraction; default 'bicubic' preserves fidelity. */
  readonly interpolation?: 'bicubic' | 'bilinear';
}

export interface FaceTransformOptions {
  readonly rotateDeg: 0 | 90 | 180 | 270;
  readonly flipH: boolean;
  readonly flipV: boolean;
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
}

export const DEFAULT_FACE_TRANSFORM: FaceTransformOptions = {
  rotateDeg: 0,
  flipH: false,
  flipV: false,
  zoom: 1,
  panX: 0,
  panY: 0,
};

export function detectCrossNetLayout(net: RgbaBuffer): CrossNetLayout {
  if (net.width >= net.height) return '4x3';
  return '3x4';
}

export function extractCrossNetFaces(
  net: RgbaBuffer,
  options?: CrossNetOptions,
): CubeTextureFaces {
  const layout =
    !options?.layout || options.layout === 'auto'
      ? detectCrossNetLayout(net)
      : options.layout;
  const insetPct = options?.insetPct ?? 0.25;
  const insetFrac = Math.max(0, Math.min(0.1, insetPct / 100));
  const offsetX = options?.offsetX ?? 0;
  const offsetY = options?.offsetY ?? 0;
  const scale = options?.scale ?? 1;
  const useBilinear = options?.interpolation === 'bilinear';

  const cols = layout === '4x3' ? 4 : 3;
  const rows = layout === '4x3' ? 3 : 4;
  const cellW = (net.width * scale) / cols;
  const cellH = (net.height * scale) / rows;
  const outSize = Math.max(64, Math.min(512, Math.round(Math.min(cellW, cellH))));

  const cellMap: Record<CubeFaceId, { col: number; row: number; rot180?: boolean }> =
    layout === '4x3'
      ? {
          top: { col: 1, row: 0 },
          left: { col: 0, row: 1 },
          front: { col: 1, row: 1 },
          right: { col: 2, row: 1 },
          back: { col: 3, row: 1 },
          bottom: { col: 1, row: 2 },
        }
      : {
          top: { col: 1, row: 0 },
          left: { col: 0, row: 1 },
          front: { col: 1, row: 1 },
          right: { col: 2, row: 1 },
          bottom: { col: 1, row: 2 },
          back: { col: 1, row: 3, rot180: true },
        };

  const faces = {} as CubeTextureFaces;
  const sampleOut: [number, number, number, number] = [0, 0, 0, 0];
  for (const faceId of ['top', 'bottom', 'front', 'back', 'left', 'right'] as const) {
    const spec = cellMap[faceId];
    const out = new Uint8ClampedArray(outSize * outSize * 4);
    const xStart = offsetX * net.width + spec.col * cellW;
    const yStart = offsetY * net.height + spec.row * cellH;

    for (let r = 0; r < outSize; r++) {
      const fy = (r + 0.5) / outSize;
      const ly = insetFrac + fy * (1 - 2 * insetFrac);
      const srcY = yStart + (spec.rot180 ? 1 - ly : ly) * cellH;
      const vNorm = 1 - srcY / net.height;

      for (let c = 0; c < outSize; c++) {
        const fx = (c + 0.5) / outSize;
        const lx = insetFrac + fx * (1 - 2 * insetFrac);
        const srcX = xStart + (spec.rot180 ? 1 - lx : lx) * cellW;
        const uNorm = srcX / net.width;

        const idx = (r * outSize + c) * 4;
        if (useBilinear) {
          sampleRgbaBilinearInto(net, uNorm, vNorm, false, sampleOut);
          out[idx] = sampleOut[0];
          out[idx + 1] = sampleOut[1];
          out[idx + 2] = sampleOut[2];
          out[idx + 3] = sampleOut[3];
        } else {
          const [cr, cg, cb, ca] = sampleRgbaBicubic(net, uNorm, vNorm, false);
          out[idx] = cr;
          out[idx + 1] = cg;
          out[idx + 2] = cb;
          out[idx + 3] = ca;
        }
      }
    }
    faces[faceId] = { width: outSize, height: outSize, data: out };
  }

  return faces;
}

export function applyFaceTransform(
  src: RgbaBuffer,
  opts: FaceTransformOptions,
  targetSize?: number,
  samplingMode: SamplingMode = 'smooth',
): RgbaBuffer {
  const size = targetSize ?? Math.max(src.width, src.height);
  if (
    opts.rotateDeg === 0 &&
    !opts.flipH &&
    !opts.flipV &&
    Math.abs(opts.zoom - 1) < 1e-4 &&
    Math.abs(opts.panX) < 1e-4 &&
    Math.abs(opts.panY) < 1e-4 &&
    src.width === size &&
    src.height === size
  ) {
    return src;
  }

  const out = new Uint8ClampedArray(size * size * 4);
  const zoom = Math.max(0.25, opts.zoom);

  for (let r = 0; r < size; r++) {
    const vy = 1 - (r + 0.5) / size; // 0 bottom .. 1 top
    for (let c = 0; c < size; c++) {
      const ux = (c + 0.5) / size; // 0 left .. 1 right

      // Center around (0, 0), apply zoom & pan
      let px = (ux - 0.5) / zoom - opts.panX;
      let py = (vy - 0.5) / zoom - opts.panY;

      if (opts.flipH) px = -px;
      if (opts.flipV) py = -py;

      // Apply inverse rotation
      let rx = px;
      let ry = py;
      if (opts.rotateDeg === 90) {
        rx = -py;
        ry = px;
      } else if (opts.rotateDeg === 180) {
        rx = -px;
        ry = -py;
      } else if (opts.rotateDeg === 270) {
        rx = py;
        ry = -px;
      }

      const [cr, cg, cb, ca] =
        samplingMode === 'pixel'
          ? sampleRgbaNearest(src, rx + 0.5, ry + 0.5, false)
          : sampleRgbaBicubic(src, rx + 0.5, ry + 0.5, false);
      const idx = (r * size + c) * 4;
      out[idx] = cr;
      out[idx + 1] = cg;
      out[idx + 2] = cb;
      out[idx + 3] = ca;
    }
  }

  return { width: size, height: size, data: out };
}
