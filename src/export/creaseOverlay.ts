import { WATERBOMB_GRAPH, type CreaseCategory, type CreaseSegment } from '../origami/index.ts';

export type CreaseGuideStyle = 'none' | 'ticks' | 'subtle' | 'full';

export interface CreaseRenderOptions {
  readonly style: CreaseGuideStyle;
  readonly opacity: number; // 0..1
  readonly mirrorHorizontal?: boolean;
  readonly showLegend?: boolean;
}

export function getCreaseStrokeStyle(
  cat: CreaseCategory,
  style: CreaseGuideStyle,
  mirrorMode = false,
): { dashArray: number[]; colorRgb: [number, number, number]; widthFactor: number } {
  if (cat === 'boundary') {
    return { dashArray: [], colorRgb: [0.08, 0.09, 0.11], widthFactor: 1.4 };
  }
  if (style === 'subtle') {
    switch (cat) {
      case 'diagonal':
        return { dashArray: [], colorRgb: [0.15, 0.16, 0.18], widthFactor: 0.9 };
      case 'diamond_fold':
        return { dashArray: [8, 5], colorRgb: [0.18, 0.2, 0.24], widthFactor: 0.85 };
      case 'pocket_fold':
        return { dashArray: [7, 3, 2, 3], colorRgb: [0.18, 0.2, 0.24], widthFactor: 0.85 };
      case 'tuck_fold':
        return { dashArray: [2, 3], colorRgb: [0.18, 0.2, 0.24], widthFactor: 0.85 };
      case 'inflation_crease':
        return { dashArray: [2, 4], colorRgb: [0.4, 0.42, 0.46], widthFactor: 0.55 };
    }
  }
  // Full instructional taxonomy (or duplex back-side fold guide)
  const mountainCol: [number, number, number] = [0.88, 0.34, 0.06];
  const valleyCol: [number, number, number] = [0.1, 0.45, 0.85];
  switch (cat) {
    case 'diagonal':
      return { dashArray: [], colorRgb: mirrorMode ? valleyCol : mountainCol, widthFactor: 1.1 };
    case 'diamond_fold':
      return { dashArray: [10, 6], colorRgb: mirrorMode ? mountainCol : valleyCol, widthFactor: 1.05 };
    case 'pocket_fold':
      return { dashArray: [8, 3, 2, 3], colorRgb: mirrorMode ? mountainCol : valleyCol, widthFactor: 1.05 };
    case 'tuck_fold':
      return { dashArray: [2, 4], colorRgb: mirrorMode ? mountainCol : valleyCol, widthFactor: 1.0 };
    case 'inflation_crease':
      return { dashArray: [3, 5], colorRgb: [0.55, 0.58, 0.62], widthFactor: 0.65 };
  }
}

export function buildVectorCreaseSvg(
  sizePx = 1000,
  options: CreaseRenderOptions = { style: 'full', opacity: 0.85 },
  embeddedArtworkDataUrl?: string,
): string {
  const lines: string[] = [];
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${sizePx} ${sizePx}">`,
  );
  if (embeddedArtworkDataUrl) {
    lines.push(
      `  <image href="${embeddedArtworkDataUrl}" x="0" y="0" width="${sizePx}" height="${sizePx}" />`,
    );
  } else {
    lines.push(`  <rect x="0" y="0" width="${sizePx}" height="${sizePx}" fill="none" />`);
  }

  const mapPt = (u: number, v: number): [number, number] => {
    const mu = options.mirrorHorizontal ? 1 - u : u;
    return [+(mu * sizePx).toFixed(2), +((1 - v) * sizePx).toFixed(2)];
  };

  if (options.style === 'ticks') {
    const tickLen = +(sizePx * 0.025).toFixed(2);
    const sw = Math.max(1.2, sizePx / 600);
    lines.push(`  <g stroke="#18181b" stroke-opacity="${options.opacity}" stroke-width="${sw}">`);
    for (let i = 1; i <= 7; i++) {
      const f = +(i * 0.125 * sizePx).toFixed(2);
      lines.push(`    <line x1="${f}" y1="0" x2="${f}" y2="${tickLen}" />`);
      lines.push(`    <line x1="${f}" y1="${sizePx}" x2="${f}" y2="${sizePx - tickLen}" />`);
      lines.push(`    <line x1="0" y1="${f}" x2="${tickLen}" y2="${f}" />`);
      lines.push(`    <line x1="${sizePx}" y1="${f}" x2="${sizePx - tickLen}" y2="${f}" />`);
    }
    lines.push('  </g>');
  } else if (options.style !== 'none') {
    const baseStroke = Math.max(1.0, sizePx / 650);
    const scaleDash = sizePx / 500;
    for (const cr of WATERBOMB_GRAPH.creases) {
      if (cr.category === 'boundary') continue;
      const [x1, y1] = mapPt(cr.a.x, cr.a.y);
      const [x2, y2] = mapPt(cr.b.x, cr.b.y);
      const st = getCreaseStrokeStyle(cr.category, options.style, !!options.mirrorHorizontal);
      const r = Math.round(st.colorRgb[0] * 255);
      const g = Math.round(st.colorRgb[1] * 255);
      const b = Math.round(st.colorRgb[2] * 255);
      const dashAttr =
        st.dashArray.length > 0
          ? ` stroke-dasharray="${st.dashArray.map((d) => +(d * scaleDash).toFixed(2)).join(' ')}"`
          : '';
      lines.push(
        `  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgb(${r},${g},${b})" stroke-opacity="${options.opacity}" stroke-width="${+(baseStroke * st.widthFactor).toFixed(2)}"${dashAttr} />`,
      );
    }
  }

  lines.push('</svg>');
  return lines.join('\n');
}

export interface CropMarkSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

/**
 * Generates 8 exterior corner crop-mark hairline segments placed strictly outside the printable
 * square [squareX, squareX + squareSize] x [squareY, squareY + squareSize].
 */
export function buildExteriorCornerCropMarks(
  squareX: number,
  squareY: number,
  squareSize: number,
  gap: number,
  tickLength: number,
): readonly CropMarkSegment[] {
  const x0 = squareX;
  const x1 = squareX + squareSize;
  const y0 = squareY;
  const y1 = squareY + squareSize;
  return [
    { x1: x0 - gap - tickLength, y1: y0, x2: x0 - gap, y2: y0 },
    { x1: x0, y1: y0 - gap - tickLength, x2: x0, y2: y0 - gap },
    { x1: x1 + gap, y1: y0, x2: x1 + gap + tickLength, y2: y0 },
    { x1: x1, y1: y0 - gap - tickLength, x2: x1, y2: y0 - gap },
    { x1: x0 - gap - tickLength, y1: y1, x2: x0 - gap, y2: y1 },
    { x1: x0, y1: y1 + gap, x2: x0, y2: y1 + gap + tickLength },
    { x1: x1 + gap, y1: y1, x2: x1 + gap + tickLength, y2: y1 },
    { x1: x1, y1: y1 + gap, x2: x1, y2: y1 + gap + tickLength },
  ];
}

export function getFilteredCreases(style: CreaseGuideStyle): readonly CreaseSegment[] {
  if (style === 'none' || style === 'ticks') {
    return [];
  }
  return WATERBOMB_GRAPH.creases.filter((c) => c.category !== 'boundary');
}
