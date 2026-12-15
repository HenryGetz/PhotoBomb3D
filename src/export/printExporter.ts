/// <reference types="vite/client" />
import { PDFDocument, StandardFonts, rgb, type PDFPage } from 'pdf-lib';
import type { SamplingMode } from '../baker/index.ts';
import { WATERBOMB_GRAPH, type RgbaBuffer } from '../origami/index.ts';
import {
  buildExteriorCornerCropMarks,
  getCreaseStrokeStyle,
  type CreaseGuideStyle,
} from './creaseOverlay.ts';

export type PaperFormat = 'letter' | 'a4';

export interface PrintLayoutSpec {
  readonly paper: PaperFormat;
  readonly pageWidthPts: number;
  readonly pageHeightPts: number;
  readonly marginPts: number;
  readonly squarePts: number;
  readonly squareX: number;
  readonly squareY: number;
  readonly sheetMm: number;
  readonly sheetIn: number;
  readonly cubeEdgeMm: number;
  readonly cubeEdgeIn: number;
}

export interface PdfExportOptions {
  readonly paper: PaperFormat;
  readonly dpi: 300 | 600;
  readonly marginMm: number;
  readonly creaseStyle: CreaseGuideStyle;
  readonly creaseOpacity: number;
  readonly includeDuplexBackGuide: boolean;
  readonly includeFooterInstructions: boolean;
  readonly title?: string;
}

const PT_PER_MM = 72 / 25.4;

export function computePrintLayout(
  paper: PaperFormat,
  marginMm: number,
  includeFooterInstructions: boolean,
): PrintLayoutSpec {
  const pageWidthPts = paper === 'letter' ? 612 : 595.28;
  const pageHeightPts = paper === 'letter' ? 792 : 841.89;
  const marginPts = Math.max(6, marginMm * PT_PER_MM);
  const footerPts = includeFooterInstructions ? 116 : 0;

  const availW = pageWidthPts - 2 * marginPts;
  const availH = pageHeightPts - 2 * marginPts - footerPts;
  const squarePts = Math.max(72, Math.min(availW, availH));
  const squareX = (pageWidthPts - squarePts) * 0.5;
  // Flush against the top safe margin so unused paper height sits cleanly beneath the square.
  const squareY = pageHeightPts - marginPts - squarePts;

  const sheetIn = squarePts / 72;
  const sheetMm = squarePts / PT_PER_MM;

  return {
    paper,
    pageWidthPts,
    pageHeightPts,
    marginPts,
    squarePts,
    squareX,
    squareY,
    sheetMm,
    sheetIn,
    cubeEdgeMm: sheetMm / 4,
    cubeEdgeIn: sheetIn / 4,
  };
}

function drawExteriorCropMarksOnPdfPage(
  page: PDFPage,
  layout: PrintLayoutSpec,
): void {
  const gap = Math.min(1.5 * PT_PER_MM, Math.max(2, layout.marginPts * 0.25));
  const tickLen = Math.min(3.5 * PT_PER_MM, Math.max(4, layout.marginPts * 0.55));
  const marks = buildExteriorCornerCropMarks(
    layout.squareX,
    layout.squareY,
    layout.squarePts,
    gap,
    tickLen,
  );
  for (const m of marks) {
    page.drawLine({
      start: { x: m.x1, y: m.y1 },
      end: { x: m.x2, y: m.y2 },
      thickness: 0.55,
      color: rgb(0.62, 0.64, 0.68),
      opacity: 0.9,
    });
  }
}

function drawCreasesOnPdfPage(
  page: PDFPage,
  layout: PrintLayoutSpec,
  style: CreaseGuideStyle,
  opacity: number,
  mirrorHorizontal: boolean,
): void {
  const { squareX, squareY, squarePts } = layout;

  drawExteriorCropMarksOnPdfPage(page, layout);

  if (style === 'none') {
    return;
  }

  if (style === 'ticks') {
    const tickOut = 8;
    for (let i = 1; i <= 7; i++) {
      const f = i * 0.125 * squarePts;
      page.drawLine({ start: { x: squareX + f, y: squareY }, end: { x: squareX + f, y: squareY - tickOut }, thickness: 0.65, color: rgb(0.35, 0.37, 0.42), opacity });
      page.drawLine({ start: { x: squareX + f, y: squareY + squarePts }, end: { x: squareX + f, y: squareY + squarePts + tickOut }, thickness: 0.65, color: rgb(0.35, 0.37, 0.42), opacity });
      page.drawLine({ start: { x: squareX, y: squareY + f }, end: { x: squareX - tickOut, y: squareY + f }, thickness: 0.65, color: rgb(0.35, 0.37, 0.42), opacity });
      page.drawLine({ start: { x: squareX + squarePts, y: squareY + f }, end: { x: squareX + squarePts + tickOut, y: squareY + f }, thickness: 0.65, color: rgb(0.35, 0.37, 0.42), opacity });
    }
    return;
  }

  for (const cr of WATERBOMB_GRAPH.creases) {
    if (cr.category === 'boundary') continue;
    const ux1 = mirrorHorizontal ? 1 - cr.a.x : cr.a.x;
    const ux2 = mirrorHorizontal ? 1 - cr.b.x : cr.b.x;
    const st = getCreaseStrokeStyle(cr.category, style, mirrorHorizontal);
    page.drawLine({
      start: { x: squareX + ux1 * squarePts, y: squareY + cr.a.y * squarePts },
      end: { x: squareX + ux2 * squarePts, y: squareY + cr.b.y * squarePts },
      thickness: 0.85 * st.widthFactor,
      color: rgb(st.colorRgb[0], st.colorRgb[1], st.colorRgb[2]),
      opacity,
      dashArray: st.dashArray.length > 0 ? st.dashArray : undefined,
    });
  }
}

export async function generateWaterbombPdf(
  sheetImageBytes: Uint8Array,
  options: PdfExportOptions,
): Promise<{ pdfBytes: Uint8Array; layout: PrintLayoutSpec }> {
  const layout = computePrintLayout(
    options.paper,
    options.marginMm,
    options.includeFooterInstructions,
  );
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const isJpeg =
    sheetImageBytes.length >= 2 && sheetImageBytes[0] === 0xff && sheetImageBytes[1] === 0xd8;
  const img = isJpeg ? await doc.embedJpg(sheetImageBytes) : await doc.embedPng(sheetImageBytes);

  const page1 = doc.addPage([layout.pageWidthPts, layout.pageHeightPts]);
  page1.drawImage(img, {
    x: layout.squareX,
    y: layout.squareY,
    width: layout.squarePts,
    height: layout.squarePts,
  });

  drawCreasesOnPdfPage(
    page1,
    layout,
    options.creaseStyle,
    options.creaseOpacity,
    false,
  );

  if (options.includeFooterInstructions) {
    const prefix = options.title ? `${options.title}  |  ` : '';
    const dimLabel = `${prefix}Sheet: ${layout.sheetIn.toFixed(2)} in (${layout.sheetMm.toFixed(1)} mm)  |  Cube Edge s = L/4: ${layout.cubeEdgeIn.toFixed(2)} in (${layout.cubeEdgeMm.toFixed(1)} mm)  |  ${options.dpi} DPI`;
    page1.drawText(dimLabel, {
      x: layout.squareX,
      y: layout.squareY - 18,
      size: 8.2,
      font: fontBold,
      color: rgb(0.15, 0.18, 0.22),
    });

    const steps = [
      '1. Cut out the outer square cleanly using the corner crop marks.',
      '2. Pre-crease both long diagonals (colored side OUT), unfold, then collapse horizontal midline inward into a 4-flap triangle (Waterbomb Base).',
      '3. Fold all 4 outer base corners up to the top apex along the long-dashed lines to form a diamond.',
      '4. Fold all 4 left/right diamond points inward to the vertical centerline along the dot-dashed lines.',
      '5. Fold the 4 top loose tips down along the dotted lines and tuck securely inside the adjacent pockets. Blow gently into the bottom opening to inflate.',
    ];
    let y = layout.squareY - 34;
    for (const line of steps) {
      page1.drawText(line, {
        x: layout.squareX,
        y,
        size: 7.4,
        font,
        color: rgb(0.24, 0.27, 0.32),
      });
      y -= 13;
    }
  }

  // Optional Page 2: Horizontally mirrored Duplex Back-Side Fold Guide (top-flush registration)
  if (options.includeDuplexBackGuide) {
    const page2 = doc.addPage([layout.pageWidthPts, layout.pageHeightPts]);
    drawCreasesOnPdfPage(page2, layout, 'full', 0.9, true);
    page2.drawText(
      'DUPLEX BACK-SIDE FOLD GUIDE (PAGE 2 — Horizontally Mirrored; Print 2-Sided Flip on Long Edge)',
      {
        x: layout.squareX,
        y: layout.squareY - 18,
        size: 8.8,
        font: fontBold,
        color: rgb(0.12, 0.14, 0.18),
      },
    );
    page2.drawText(
      'Back-Side Polarity Legend: Orange Solid = Valley from Back (Mountain from Printed Front)  |  Blue Dashed = Mountain from Back (Valley from Printed Front)',
      {
        x: layout.squareX,
        y: layout.squareY - 32,
        size: 7.5,
        font,
        color: rgb(0.24, 0.27, 0.32),
      },
    );
  }

  const pdfBytes = await doc.save();
  return { pdfBytes, layout };
}

function createImageDataFromBuffer(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  buf: RgbaBuffer,
): ImageData {
  const pixels = new Uint8ClampedArray(buf.data);
  if (typeof ImageData !== 'undefined') {
    return new ImageData(pixels, buf.width, buf.height);
  }
  const imgData = ctx.createImageData(buf.width, buf.height);
  imgData.data.set(pixels);
  return imgData;
}

function releaseCanvasMemory(canvas: { width: number; height: number }): void {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Browser helper: encode RgbaBuffer to PNG or JPEG Blob via OffscreenCanvas or HTMLCanvasElement,
 * releasing temporary canvas backing memory right after encoding finishes.
 */
export async function encodeRgbaToRasterBlob(
  buf: RgbaBuffer,
  mime: 'image/png' | 'image/jpeg',
  quality = 0.96,
  samplingMode: SamplingMode = 'smooth',
): Promise<Blob> {
  if (buf.width <= 0 || buf.height <= 0) {
    throw new RangeError(`Invalid RGBA buffer dimensions: ${buf.width}x${buf.height}`);
  }

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(buf.width, buf.height);
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Failed to acquire 2D OffscreenCanvas context');
      }
      ctx.imageSmoothingEnabled = samplingMode === 'smooth';
      ctx.putImageData(createImageDataFromBuffer(ctx, buf), 0, 0);
      return await canvas.convertToBlob(
        mime === 'image/jpeg' ? { type: mime, quality } : { type: mime },
      );
    } finally {
      releaseCanvasMemory(canvas);
    }
  }

  if (typeof document === 'undefined') {
    throw new Error('Canvas raster encoding requires OffscreenCanvas or DOM document');
  }

  const canvas = document.createElement('canvas');
  canvas.width = buf.width;
  canvas.height = buf.height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D canvas context');
    }
    ctx.imageSmoothingEnabled = samplingMode === 'smooth';
    ctx.putImageData(createImageDataFromBuffer(ctx, buf), 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) {
            resolve(b);
          } else {
            reject(new Error(`Canvas toBlob returned null for ${mime}`));
          }
        },
        mime,
        mime === 'image/jpeg' ? quality : undefined,
      );
    });
  } finally {
    releaseCanvasMemory(canvas);
  }
}

/** Browser helper: encode RgbaBuffer to PNG or JPEG Uint8Array via OffscreenCanvas or HTMLCanvasElement */
export async function encodeRgbaToRasterBytes(
  buf: RgbaBuffer,
  mime: 'image/png' | 'image/jpeg',
  quality = 0.92,
  samplingMode: SamplingMode = 'smooth',
): Promise<Uint8Array> {
  const blob = await encodeRgbaToRasterBlob(buf, mime, quality, samplingMode);
  return new Uint8Array(await blob.arrayBuffer());
}

/** Browser helper: encode RgbaBuffer to PNG Uint8Array via OffscreenCanvas or HTMLCanvasElement */
export async function encodeRgbaToPngBytes(
  buf: RgbaBuffer,
  samplingMode: SamplingMode = 'smooth',
): Promise<Uint8Array> {
  return encodeRgbaToRasterBytes(buf, 'image/png', undefined, samplingMode);
}

/**
 * Resolves a relative public asset path (e.g. 'presets/dayton-dodge-cube.jpg') against Vite BASE_URL,
 * handling './', '/photobomb3d/', and '/' cleanly without leading double slashes.
 */
export function resolveStaticAssetUrl(relativePath: string, baseUrl?: string): string {
  if (/^(?:https?:|data:|blob:)/i.test(relativePath)) {
    return relativePath;
  }

  const rawBase =
    baseUrl ??
    (typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.BASE_URL
      : undefined) ??
    './';

  let normalizedBase = (rawBase || './').trim();
  if (!normalizedBase || normalizedBase === '.') {
    normalizedBase = './';
  }
  normalizedBase = normalizedBase
    .replace(/^\/\/+/, '/')
    .replace(/([^:]\/)\/+/g, '$1');
  if (!normalizedBase.endsWith('/')) {
    normalizedBase += '/';
  }

  const cleanPath = relativePath.replace(/^(?:\.\/|\/)+/, '');
  return `${normalizedBase}${cleanPath}`;
}

/**
 * Returns the maximum recommended client texture dimension: 1024 on mobile/touch/narrow viewports
 * to stay comfortably within iOS Safari memory limits, and 2048 on desktop.
 */
export function getMaxClientTextureDim(
  viewportWidth?: number,
  isCoarsePointer?: boolean,
): number {
  const resolvedWidth =
    viewportWidth ??
    (typeof window !== 'undefined' && typeof window.innerWidth === 'number'
      ? window.innerWidth
      : 1440);
  const resolvedCoarse =
    isCoarsePointer ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? Boolean(window.matchMedia('(pointer: coarse)')?.matches)
      : false);
  return (Number.isFinite(resolvedWidth) && resolvedWidth < 768) || resolvedCoarse ? 1024 : 2048;
}

function downscaleRgbaNearest(buf: RgbaBuffer, dstWidth: number, dstHeight: number): RgbaBuffer {
  const srcW = buf.width;
  const srcH = buf.height;
  const src = buf.data;
  const dst = new Uint8ClampedArray(dstWidth * dstHeight * 4);

  for (let dy = 0; dy < dstHeight; dy++) {
    const sy = Math.min(srcH - 1, Math.floor(((dy + 0.5) * srcH) / dstHeight));
    const rowSrcOffset = sy * srcW;
    const rowDstOffset = dy * dstWidth;
    for (let dx = 0; dx < dstWidth; dx++) {
      const sx = Math.min(srcW - 1, Math.floor(((dx + 0.5) * srcW) / dstWidth));
      const si = (rowSrcOffset + sx) * 4;
      const di = (rowDstOffset + dx) * 4;
      dst[di] = src[si]!;
      dst[di + 1] = src[si + 1]!;
      dst[di + 2] = src[si + 2]!;
      dst[di + 3] = src[si + 3]!;
    }
  }
  return { width: dstWidth, height: dstHeight, data: dst };
}

function downscaleRgbaSmooth(buf: RgbaBuffer, dstWidth: number, dstHeight: number): RgbaBuffer {
  const srcW = buf.width;
  const srcH = buf.height;
  const src = buf.data;
  const dst = new Uint8ClampedArray(dstWidth * dstHeight * 4);

  for (let dy = 0; dy < dstHeight; dy++) {
    const fy0 = (dy * srcH) / dstHeight;
    const fy1 = ((dy + 1) * srcH) / dstHeight;
    const y0 = Math.floor(fy0);
    const y1 = Math.min(srcH - 1, Math.ceil(fy1) - 1);

    for (let dx = 0; dx < dstWidth; dx++) {
      const fx0 = (dx * srcW) / dstWidth;
      const fx1 = ((dx + 1) * srcW) / dstWidth;
      const x0 = Math.floor(fx0);
      const x1 = Math.min(srcW - 1, Math.ceil(fx1) - 1);

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let weightSum = 0;

      for (let sy = y0; sy <= y1; sy++) {
        const wy = Math.min(fy1, sy + 1) - Math.max(fy0, sy);
        if (wy <= 0) continue;
        const rowOffset = sy * srcW;
        for (let sx = x0; sx <= x1; sx++) {
          const wx = Math.min(fx1, sx + 1) - Math.max(fx0, sx);
          if (wx <= 0) continue;
          const w = wx * wy;
          const si = (rowOffset + sx) * 4;
          r += src[si]! * w;
          g += src[si + 1]! * w;
          b += src[si + 2]! * w;
          a += src[si + 3]! * w;
          weightSum += w;
        }
      }

      const di = (dy * dstWidth + dx) * 4;
      if (weightSum > 0) {
        const inv = 1 / weightSum;
        dst[di] = Math.round(r * inv);
        dst[di + 1] = Math.round(g * inv);
        dst[di + 2] = Math.round(b * inv);
        dst[di + 3] = Math.round(a * inv);
      }
    }
  }
  return { width: dstWidth, height: dstHeight, data: dst };
}

/**
 * Caps oversized RGBA images (e.g. 12MP iPhone camera roll photos) to <= maxDim along the longest side
 * using nearest-neighbor ('pixel') or area-averaged ('smooth') resampling in pure typed arrays.
 */
export function downscaleRgbaIfNeeded(
  buf: RgbaBuffer,
  maxDim: number,
  samplingMode: SamplingMode = 'smooth',
): RgbaBuffer {
  if (!Number.isFinite(maxDim) || maxDim < 1) {
    throw new RangeError(`maxDim must be a positive finite number, got ${maxDim}`);
  }
  const cappedMax = Math.floor(maxDim);
  const longest = Math.max(buf.width, buf.height);
  if (longest <= cappedMax || buf.width <= 0 || buf.height <= 0) {
    return buf;
  }

  const scale = cappedMax / longest;
  const dstWidth = Math.max(1, Math.min(cappedMax, Math.round(buf.width * scale)));
  const dstHeight = Math.max(1, Math.min(cappedMax, Math.round(buf.height * scale)));

  return samplingMode === 'pixel'
    ? downscaleRgbaNearest(buf, dstWidth, dstHeight)
    : downscaleRgbaSmooth(buf, dstWidth, dstHeight);
}

function isMobileTouchEnvironment(): boolean {
  const hasNarrowViewport =
    typeof window !== 'undefined' &&
    typeof window.innerWidth === 'number' &&
    Number.isFinite(window.innerWidth) &&
    window.innerWidth < 768;

  const hasCoarsePointer =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    Boolean(window.matchMedia('(pointer: coarse)')?.matches);

  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent ?? '') : '';
  const isMobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const isIpadOsDesktopMode =
    typeof navigator !== 'undefined' &&
    /Macintosh/i.test(ua) &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1;

  return hasNarrowViewport || hasCoarsePointer || isMobileUa || isIpadOsDesktopMode;
}

/**
 * Returns true when running in a mobile/touch environment whose native Web Share API
 * supports sharing the given File (enabling iOS Share Sheet AirPrint and Save to Files).
 */
export function isMobileShareSupported(file: File): boolean {
  if (!isMobileTouchEnvironment()) {
    return false;
  }
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return false;
  }
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

function inferMimeFromFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined') {
    throw new Error('Blob download fallback requires a DOM document');
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  const parent = document.body ?? document.documentElement;
  parent?.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}

/**
 * Exports a Blob via the native Web Share Sheet (AirPrint / Save to Files) on supported mobile/touch
 * devices, returning 'cancelled' on AbortError and falling back to <a download> on desktop.
 */
export async function exportOrShareBlob(
  blob: Blob,
  filename: string,
  shareTitle?: string,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (typeof File !== 'undefined') {
    const file = new File([blob], filename, {
      type: blob.type || inferMimeFromFilename(filename),
    });
    if (isMobileShareSupported(file)) {
      try {
        await navigator.share({
          files: [file],
          title: shareTitle ?? 'PhotoBomb3D Print Sheet',
        });
        return 'shared';
      } catch (err) {
        if (isAbortError(err)) {
          return 'cancelled';
        }
      }
    }
  }

  triggerBlobDownload(blob, filename);
  return 'downloaded';
}
