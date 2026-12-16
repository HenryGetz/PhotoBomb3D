import { PDFDocument } from 'pdf-lib';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import {
  buildExteriorCornerCropMarks,
  buildVectorCreaseSvg,
  computePrintLayout,
  generateWaterbombPdf,
} from '../../src/export/index.ts';
import { bakeWaterbombSheet, generateCalibrationCubeFaces } from '../../src/baker/index.ts';

describe('Print-Ready Export Engine & Physical Scaling', () => {
  it('computes top-flush US Letter and A4 physical scaling with cube edge s = L / 4', () => {
    const letter = computePrintLayout('letter', 6.35, false);
    expect(letter.pageWidthPts).toBeCloseTo(612, 2);
    expect(letter.pageHeightPts).toBeCloseTo(792, 2);
    expect(letter.sheetIn).toBeCloseTo(8.0, 2);
    expect(letter.cubeEdgeIn).toBeCloseTo(2.0, 2);
    expect(letter.cubeEdgeMm).toBeCloseTo(letter.sheetMm / 4, 5);
    expect(letter.pageHeightPts - (letter.squareY + letter.squarePts)).toBeCloseTo(
      letter.marginPts,
      4,
    );

    const letterFooter = computePrintLayout('letter', 6.35, true);
    expect(letterFooter.sheetIn).toBeCloseTo(8.0, 2);
    expect(letterFooter.pageHeightPts - (letterFooter.squareY + letterFooter.squarePts)).toBeCloseTo(
      letterFooter.marginPts,
      4,
    );

    const a4 = computePrintLayout('a4', 6.35, true);
    expect(a4.pageWidthPts).toBeCloseTo(595.28, 2);
    expect(a4.pageHeightPts).toBeCloseTo(841.89, 2);
    expect(a4.cubeEdgeMm).toBeCloseTo(a4.sheetMm / 4, 5);
    expect(a4.pageHeightPts - (a4.squareY + a4.squarePts)).toBeCloseTo(a4.marginPts, 4);

    const marks = buildExteriorCornerCropMarks(
      letterFooter.squareX,
      letterFooter.squareY,
      letterFooter.squarePts,
      4,
      9,
    );
    expect(marks).toHaveLength(8);
    for (const seg of marks) {
      const outsideX =
        seg.x1 < letterFooter.squareX && seg.x2 < letterFooter.squareX
          ? true
          : seg.x1 > letterFooter.squareX + letterFooter.squarePts &&
              seg.x2 > letterFooter.squareX + letterFooter.squarePts
            ? true
            : false;
      const outsideY =
        seg.y1 < letterFooter.squareY && seg.y2 < letterFooter.squareY
          ? true
          : seg.y1 > letterFooter.squareY + letterFooter.squarePts &&
              seg.y2 > letterFooter.squareY + letterFooter.squarePts
            ? true
            : false;
      expect(outsideX || outsideY).toBe(true);
    }
  });

  it('generates valid single-page and 2-page duplex PDFs with embedded artwork and crease guides', async () => {
    const cal = generateCalibrationCubeFaces(64);
    const bake = bakeWaterbombSheet(
      { mode: 'cube', faces: cal, blowholeFace: 'bottom' },
      { resolution: 256, bleedMm: 2.0, supersample: 1 },
    );

    const png = new PNG({ width: bake.sheet.width, height: bake.sheet.height });
    png.data = Buffer.from(bake.sheet.data);
    const pngBytes = new Uint8Array(PNG.sync.write(png));

    const single = await generateWaterbombPdf(pngBytes, {
      paper: 'letter',
      dpi: 300,
      marginMm: 6.35,
      creaseStyle: 'ticks',
      creaseOpacity: 0.7,
      includeDuplexBackGuide: false,
      includeFooterInstructions: false,
    });
    expect(Buffer.from(single.pdfBytes.slice(0, 5)).toString()).toBe('%PDF-');
    const singleDoc = await PDFDocument.load(single.pdfBytes);
    expect(singleDoc.getPageCount()).toBe(1);
    // Default 1-page export keeps the page clean: no Page 2 guide, no instruction paragraphs.
    expect(singleDoc.getPage(0).getSize()).toMatchObject({ width: 612, height: 792 });

    const duplex = await generateWaterbombPdf(pngBytes, {
      paper: 'a4',
      dpi: 600,
      marginMm: 6.0,
      creaseStyle: 'full',
      creaseOpacity: 0.85,
      includeDuplexBackGuide: true,
      includeFooterInstructions: true,
    });
    const pdfStr = Buffer.from(duplex.pdfBytes).toString('latin1');
    expect(pdfStr.startsWith('%PDF-')).toBe(true);
    const duplexDoc = await PDFDocument.load(duplex.pdfBytes);
    expect(duplexDoc.getPageCount()).toBe(2);
    expect(duplex.pdfBytes.byteLength).toBeGreaterThan(single.pdfBytes.byteLength);
  });

  it('generates valid SVG vector crease overlay with full taxonomy and zero black outer rect', () => {
    const svg = buildVectorCreaseSvg(1000, { style: 'full', opacity: 0.8 });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('stroke-dasharray=');
    expect(svg).not.toContain('stroke="#18181b"');
    expect(svg).toContain('</svg>');
  });
});
