import { PDFDocument, StandardFonts, rgb, type PDFPage } from 'pdf-lib';
import { WATERBOMB_GRAPH, type RgbaBuffer } from '../origami/index.ts';
import { getCreaseStrokeStyle, type CreaseGuideStyle } from './creaseOverlay.ts';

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
  const footerPts = includeFooterInstructions ? 126 : 0;
  const headerPts = includeFooterInstructions ? 28 : 0;

  const availW = pageWidthPts - 2 * marginPts;
  const availH = pageHeightPts - 2 * marginPts - footerPts - headerPts;
  const squarePts = Math.max(72, Math.min(availW, availH));
  const squareX = (pageWidthPts - squarePts) * 0.5;
  const squareY = marginPts + footerPts + (availH - squarePts) * 0.5;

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

function drawCreasesOnPdfPage(
  page: PDFPage,
  layout: PrintLayoutSpec,
  style: CreaseGuideStyle,
  opacity: number,
  mirrorHorizontal: boolean,
): void {
  const { squareX, squareY, squarePts } = layout;

  if (style === 'none') {
    page.drawRectangle({
      x: squareX,
      y: squareY,
      width: squarePts,
      height: squarePts,
      borderColor: rgb(0.1, 0.1, 0.12),
      borderWidth: 0.75,
    });
    return;
  }

  if (style === 'ticks') {
    page.drawRectangle({
      x: squareX,
      y: squareY,
      width: squarePts,
      height: squarePts,
      borderColor: rgb(0.1, 0.1, 0.12),
      borderWidth: 0.8,
    });
    const tickOut = 8;
    for (let i = 1; i <= 7; i++) {
      const f = i * 0.125 * squarePts;
      page.drawLine({ start: { x: squareX + f, y: squareY }, end: { x: squareX + f, y: squareY - tickOut }, thickness: 0.65, color: rgb(0.15, 0.15, 0.18), opacity });
      page.drawLine({ start: { x: squareX + f, y: squareY + squarePts }, end: { x: squareX + f, y: squareY + squarePts + tickOut }, thickness: 0.65, color: rgb(0.15, 0.15, 0.18), opacity });
      page.drawLine({ start: { x: squareX, y: squareY + f }, end: { x: squareX - tickOut, y: squareY + f }, thickness: 0.65, color: rgb(0.15, 0.15, 0.18), opacity });
      page.drawLine({ start: { x: squareX + squarePts, y: squareY + f }, end: { x: squareX + squarePts + tickOut, y: squareY + f }, thickness: 0.65, color: rgb(0.15, 0.15, 0.18), opacity });
    }
    return;
  }

  for (const cr of WATERBOMB_GRAPH.creases) {
    const ux1 = mirrorHorizontal ? 1 - cr.a.x : cr.a.x;
    const ux2 = mirrorHorizontal ? 1 - cr.b.x : cr.b.x;
    const st = getCreaseStrokeStyle(cr.category, style, mirrorHorizontal);
    page.drawLine({
      start: { x: squareX + ux1 * squarePts, y: squareY + cr.a.y * squarePts },
      end: { x: squareX + ux2 * squarePts, y: squareY + cr.b.y * squarePts },
      thickness: 0.85 * st.widthFactor,
      color: rgb(st.colorRgb[0], st.colorRgb[1], st.colorRgb[2]),
      opacity: cr.category === 'boundary' ? 1 : opacity,
      dashArray: st.dashArray.length > 0 ? st.dashArray : undefined,
    });
  }
}

export async function generateWaterbombPdf(
  sheetPngBytes: Uint8Array,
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
  const img = await doc.embedPng(sheetPngBytes);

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
    const title = options.title ?? 'PhotoBomb3D — Print & Fold Sheet';
    page1.drawText(title, {
      x: layout.squareX,
      y: layout.squareY + layout.squarePts + 10,
      size: 11,
      font: fontBold,
      color: rgb(0.12, 0.14, 0.18),
    });
    const dimLabel = `Sheet: ${layout.sheetIn.toFixed(2)} in (${layout.sheetMm.toFixed(1)} mm)  |  Cube Edge s = L/4: ${layout.cubeEdgeIn.toFixed(2)} in (${layout.cubeEdgeMm.toFixed(1)} mm)  |  ${options.dpi} DPI`;
    page1.drawText(dimLabel, {
      x: layout.squareX,
      y: layout.marginPts + 102,
      size: 8.5,
      font: fontBold,
      color: rgb(0.15, 0.18, 0.22),
    });

    const steps = [
      '1. Cut out the outer square cleanly along the solid black border.',
      '2. Pre-crease both long diagonals (colored side OUT), unfold, then collapse horizontal midline inward into a 4-flap triangle (Waterbomb Base).',
      '3. Fold all 4 outer base corners up to the top apex along the long-dashed lines to form a diamond.',
      '4. Fold all 4 left/right diamond points inward to the vertical centerline along the dot-dashed lines.',
      '5. Fold the 4 top loose tips down along the dotted lines and tuck securely inside the adjacent pockets. Blow gently into the bottom opening to inflate.',
    ];
    let y = layout.marginPts + 86;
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

  // Optional Page 2: Horizontally mirrored Duplex Back-Side Fold Guide
  if (options.includeDuplexBackGuide) {
    const page2 = doc.addPage([layout.pageWidthPts, layout.pageHeightPts]);
    page2.drawText(
      'DUPLEX BACK-SIDE FOLD GUIDE (PAGE 2 — Horizontally Mirrored; Print 2-Sided Flip on Long Edge)',
      {
        x: layout.squareX,
        y: layout.squareY + layout.squarePts + 10,
        size: 9.2,
        font: fontBold,
        color: rgb(0.12, 0.14, 0.18),
      },
    );
    drawCreasesOnPdfPage(page2, layout, 'full', 0.9, true);
    page2.drawText(
      'Back-Side Polarity Legend: Orange Solid = Valley from Back (Mountain from Printed Front)  |  Blue Dashed = Mountain from Back (Valley from Printed Front)',
      {
        x: layout.squareX,
        y: layout.marginPts + 18,
        size: 7.5,
        font,
        color: rgb(0.24, 0.27, 0.32),
      },
    );
  }

  const pdfBytes = await doc.save();
  return { pdfBytes, layout };
}

/** Browser helper: encode RgbaBuffer to PNG Uint8Array via OffscreenCanvas or HTMLCanvasElement */
export async function encodeRgbaToPngBytes(buf: RgbaBuffer): Promise<Uint8Array> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(buf.width, buf.height);
    const ctx = canvas.getContext('2d')!;
    const imgData = new ImageData(new Uint8ClampedArray(buf.data), buf.width, buf.height);
    ctx.putImageData(imgData, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await blob.arrayBuffer());
  }
  const canvas = document.createElement('canvas');
  canvas.width = buf.width;
  canvas.height = buf.height;
  const ctx = canvas.getContext('2d')!;
  const imgData = new ImageData(new Uint8ClampedArray(buf.data), buf.width, buf.height);
  ctx.putImageData(imgData, 0, 0);
  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((b) => resolve(b!), 'image/png'),
  );
  return new Uint8Array(await blob.arrayBuffer());
}
