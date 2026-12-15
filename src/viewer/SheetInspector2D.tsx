import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  WATERBOMB_GRAPH,
  isPhysicalOpenSlitEdge,
  type CubeFaceId,
  type FacetRegionRole,
  type RgbaBuffer,
} from '../origami/index.ts';
import type {
  PaperSlotSeamType,
  PhysicalSlotAssignment,
  SamplingMode,
} from '../baker/index.ts';
import {
  buildExteriorCornerCropMarks,
  computePrintLayout,
  getCreaseStrokeStyle,
  type CreaseGuideStyle,
  type PaperFormat,
  type PrintLayoutSpec,
} from '../export/index.ts';
import './sheetPrint2d.css';

export interface FlatSheetDiagnosticsPanelProps {
  readonly sheetLabel?: string;
  readonly slotAssignments?: readonly PhysicalSlotAssignment[];
}

export interface SheetInspector2DProps {
  readonly sheet: RgbaBuffer | null;
  readonly creaseStyle: CreaseGuideStyle;
  readonly creaseOpacity: number;
  readonly showUvOverlay: boolean;
  readonly showSeamMap?: boolean;
  readonly slotAssignments?: readonly PhysicalSlotAssignment[];
  readonly sheetLabel?: string;
  readonly layoutSpec?: PrintLayoutSpec;
  readonly paperFormat?: PaperFormat;
  readonly dpi?: 300 | 600;
  readonly samplingMode?: SamplingMode;
  readonly includeDuplexBackGuide?: boolean;
  readonly includeFooterInstructions?: boolean;
  readonly showInspectPanel?: boolean;
  readonly sheetTitle?: string;
}

const ROLE_OVERLAY_RGBA: Record<FacetRegionRole, string> = {
  top: 'rgba(40, 200, 142, 0.36)',
  left: 'rgba(148, 92, 235, 0.36)',
  right: 'rgba(56, 148, 245, 0.36)',
  bottom: 'rgba(118, 132, 158, 0.36)',
  side_center: 'rgba(245, 108, 72, 0.38)',
  side_flap: 'rgba(250, 184, 51, 0.38)',
  side_hidden_center: 'rgba(140, 62, 62, 0.25)',
  side_wing: 'rgba(90, 90, 105, 0.22)',
  pocket_outer: 'rgba(72, 82, 108, 0.22)',
  pocket_inner: 'rgba(62, 66, 86, 0.2)',
  tucked_tip: 'rgba(194, 198, 214, 0.25)',
  tucked_corner: 'rgba(218, 114, 166, 0.35)',
};

const SEAM_BADGE_COLOR: Record<PaperSlotSeamType, string> = {
  seamless: '#34d399',
  pocket: '#fb7185',
  blowhole: '#94a3b8',
};

interface ZoneLabelAnchor {
  readonly physicalSlot: CubeFaceId;
  readonly u: number;
  readonly v: number;
  readonly fallbackLabel: string;
}

const SHEET_ZONE_ANCHORS: readonly ZoneLabelAnchor[] = [
  { physicalSlot: 'top', u: 0.5, v: 0.5, fallbackLabel: 'POLE · 0 SLITS' },
  { physicalSlot: 'left', u: 0.25, v: 0.5, fallbackLabel: 'SIDE L · 0 SLITS' },
  { physicalSlot: 'right', u: 0.75, v: 0.5, fallbackLabel: 'SIDE R · 0 SLITS' },
  { physicalSlot: 'back', u: 0.5, v: 0.72, fallbackLabel: 'POCKET B' },
  { physicalSlot: 'front', u: 0.5, v: 0.28, fallbackLabel: 'POCKET F' },
  { physicalSlot: 'bottom', u: 0.0625, v: 0.5, fallbackLabel: 'HOLE' },
  { physicalSlot: 'bottom', u: 0.9375, v: 0.5, fallbackLabel: 'HOLE' },
];

const FOLDING_STEPS: readonly string[] = [
  '1. Cut out the outer square cleanly using the corner crop marks.',
  '2. Pre-crease both long diagonals (colored side OUT), unfold, then collapse horizontal midline inward into a 4-flap triangle (Waterbomb Base).',
  '3. Fold all 4 outer base corners up to the top apex along the long-dashed lines to form a diamond.',
  '4. Fold all 4 left/right diamond points inward to the vertical centerline along the dot-dashed lines.',
  '5. Fold the 4 top loose tips down along the dotted lines and tuck securely inside the adjacent pockets. Blow gently into the bottom opening to inflate.',
];

const UV_REGION_KEY_ITEMS: ReadonlyArray<{ readonly color: string; readonly label: string }> = [
  { color: '#fb7185', label: 'Open Paper Slit / Pocket Mouth' },
  { color: '#28c88e', label: 'Top Pole (+Y) [3/8, 5/8]²' },
  { color: '#945ceb', label: 'Left Face (-X) [1/8, 3/8]' },
  { color: '#3894f5', label: 'Right Face (+X) [5/8, 7/8]' },
  { color: '#76849e', label: 'Blowhole Split (-Y) [0,1/8]+[7/8,1]' },
  { color: '#f56c48', label: 'Composite Center Triangle' },
  { color: '#fab833', label: 'Pocket Flap Overlays' },
  { color: '#da72a6', label: 'Underlay Pocket Corner' },
  { color: '#48526c', label: 'Tucked / Hidden Paper' },
];

function drawBakedSheetSquare(
  ctx: CanvasRenderingContext2D,
  sheet: RgbaBuffer,
  samplingMode: SamplingMode,
  sqX: number,
  sqTopY: number,
  sqSize: number,
): void {
  const off = document.createElement('canvas');
  off.width = sheet.width;
  off.height = sheet.height;
  try {
    const offCtx = off.getContext('2d');
    if (!offCtx) return;
    offCtx.putImageData(
      new ImageData(new Uint8ClampedArray(sheet.data), sheet.width, sheet.height),
      0,
      0,
    );
    ctx.save();
    ctx.imageSmoothingEnabled = samplingMode !== 'pixel';
    if (ctx.imageSmoothingEnabled) {
      ctx.imageSmoothingQuality = 'high';
    }
    ctx.drawImage(off, sqX, sqTopY, sqSize, sqSize);
    ctx.restore();
  } finally {
    off.width = 0;
    off.height = 0;
  }
}

function drawUvRoleOverlay(
  ctx: CanvasRenderingContext2D,
  sqX: number,
  sqTopY: number,
  sqSize: number,
  mirrorHorizontal: boolean,
): void {
  const mapU = (u: number): number => (mirrorHorizontal ? 1 - u : u);
  const strokeW = Math.max(0.7, (0.7 * sqSize) / 560);
  ctx.save();
  ctx.strokeStyle = mirrorHorizontal ? 'rgba(24,24,27,0.22)' : 'rgba(255,255,255,0.22)';
  ctx.lineWidth = strokeW;
  for (const f of WATERBOMB_GRAPH.facets) {
    ctx.beginPath();
    ctx.moveTo(sqX + mapU(f.uvs[0].x) * sqSize, sqTopY + (1 - f.uvs[0].y) * sqSize);
    ctx.lineTo(sqX + mapU(f.uvs[1].x) * sqSize, sqTopY + (1 - f.uvs[1].y) * sqSize);
    ctx.lineTo(sqX + mapU(f.uvs[2].x) * sqSize, sqTopY + (1 - f.uvs[2].y) * sqSize);
    ctx.closePath();
    ctx.fillStyle = ROLE_OVERLAY_RGBA[f.role];
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawSeamSlitOverlay(
  ctx: CanvasRenderingContext2D,
  sqX: number,
  sqTopY: number,
  sqSize: number,
  mirrorHorizontal: boolean,
): void {
  const mapU = (u: number): number => (mirrorHorizontal ? 1 - u : u);
  const drawnEdges = new Set<string>();
  const segments: Array<readonly [number, number, number, number]> = [];
  for (const f of WATERBOMB_GRAPH.facets) {
    if (!f.visibleAtT5) continue;
    const pairs = [
      [f.uvs[0], f.uvs[1]],
      [f.uvs[1], f.uvs[2]],
      [f.uvs[2], f.uvs[0]],
    ] as const;
    for (const [ua, ub] of pairs) {
      if (!isPhysicalOpenSlitEdge(f, ua, ub)) continue;
      const ax = ua.x.toFixed(4);
      const ay = ua.y.toFixed(4);
      const bx = ub.x.toFixed(4);
      const by = ub.y.toFixed(4);
      const key =
        ax < bx || (ax === bx && ay <= by) ? `${ax},${ay}-${bx},${by}` : `${bx},${by}-${ax},${ay}`;
      if (drawnEdges.has(key)) continue;
      drawnEdges.add(key);
      segments.push([
        sqX + mapU(ua.x) * sqSize,
        sqTopY + (1 - ua.y) * sqSize,
        sqX + mapU(ub.x) * sqSize,
        sqTopY + (1 - ub.y) * sqSize,
      ]);
    }
  }

  if (segments.length === 0) return;

  const scaleRatio = sqSize / 560;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const [x0, y0, x1, y1] of segments) {
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
  }
  ctx.strokeStyle = 'rgba(9, 9, 11, 0.8)';
  ctx.lineWidth = 4.6 * scaleRatio;
  ctx.stroke();

  ctx.strokeStyle = '#fb7185';
  ctx.lineWidth = 2.2 * scaleRatio;
  ctx.stroke();
  ctx.restore();
}

function drawExteriorCropMarks2D(
  ctx: CanvasRenderingContext2D,
  layout: PrintLayoutSpec,
  sqX: number,
  sqTopY: number,
  sqSize: number,
): void {
  const ptScale = sqSize / layout.squarePts;
  const ptPerMm = 72 / 25.4;
  const gapPts = Math.min(1.5 * ptPerMm, Math.max(2, layout.marginPts * 0.25));
  const tickLenPts = Math.min(3.5 * ptPerMm, Math.max(4, layout.marginPts * 0.55));
  const marks = buildExteriorCornerCropMarks(
    sqX,
    sqTopY,
    sqSize,
    gapPts * ptScale,
    tickLenPts * ptScale,
  );
  ctx.save();
  ctx.strokeStyle = 'rgba(158, 163, 173, 0.9)';
  ctx.lineWidth = Math.max(1, 0.55 * ptScale);
  ctx.beginPath();
  for (const m of marks) {
    ctx.moveTo(m.x1, m.y1);
    ctx.lineTo(m.x2, m.y2);
  }
  ctx.stroke();
  ctx.restore();
}

function drawVectorCreases(
  ctx: CanvasRenderingContext2D,
  layout: PrintLayoutSpec,
  style: CreaseGuideStyle,
  opacity: number,
  mirrorHorizontal: boolean,
  sqX: number,
  sqTopY: number,
  sqSize: number,
): void {
  const ptScale = sqSize / layout.squarePts;

  drawExteriorCropMarks2D(ctx, layout, sqX, sqTopY, sqSize);

  if (style === 'none') {
    return;
  }

  if (style === 'ticks') {
    const tickOut = 8 * ptScale;
    ctx.save();
    ctx.strokeStyle = `rgba(90, 95, 108, ${opacity})`;
    ctx.lineWidth = Math.max(1, 0.65 * ptScale);
    for (let i = 1; i <= 7; i++) {
      const f = i * 0.125 * sqSize;
      ctx.beginPath();
      // Top edge outward tick
      ctx.moveTo(sqX + f, sqTopY);
      ctx.lineTo(sqX + f, sqTopY - tickOut);
      // Bottom edge outward tick
      ctx.moveTo(sqX + f, sqTopY + sqSize);
      ctx.lineTo(sqX + f, sqTopY + sqSize + tickOut);
      // Left edge outward tick
      ctx.moveTo(sqX, sqTopY + f);
      ctx.lineTo(sqX - tickOut, sqTopY + f);
      // Right edge outward tick
      ctx.moveTo(sqX + sqSize, sqTopY + f);
      ctx.lineTo(sqX + sqSize + tickOut, sqTopY + f);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  for (const cr of WATERBOMB_GRAPH.creases) {
    if (cr.category === 'boundary') continue;
    const ux1 = mirrorHorizontal ? 1 - cr.a.x : cr.a.x;
    const ux2 = mirrorHorizontal ? 1 - cr.b.x : cr.b.x;
    const st = getCreaseStrokeStyle(cr.category, style, mirrorHorizontal);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(sqX + ux1 * sqSize, sqTopY + (1 - cr.a.y) * sqSize);
    ctx.lineTo(sqX + ux2 * sqSize, sqTopY + (1 - cr.b.y) * sqSize);
    const r = Math.round(st.colorRgb[0] * 255);
    const g = Math.round(st.colorRgb[1] * 255);
    const b = Math.round(st.colorRgb[2] * 255);
    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${opacity})`;
    ctx.lineWidth = Math.max(1, 0.85 * st.widthFactor * ptScale);
    ctx.setLineDash(st.dashArray.map((d) => d * ptScale));
    ctx.stroke();
    ctx.restore();
  }
}

function drawZonePlacementBadges(
  ctx: CanvasRenderingContext2D,
  slotAssignments: readonly PhysicalSlotAssignment[] | undefined,
  sqX: number,
  sqTopY: number,
  sqSize: number,
  mirrorHorizontal: boolean,
): void {
  const mapU = (u: number): number => (mirrorHorizontal ? 1 - u : u);
  const slotMap = new Map<CubeFaceId, PhysicalSlotAssignment>();
  for (const s of slotAssignments ?? []) {
    slotMap.set(s.physicalSlot, s);
  }

  const scaleRatio = sqSize / 560;
  ctx.save();
  ctx.font = `600 ${(10 * scaleRatio).toFixed(2)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  for (const zone of SHEET_ZONE_ANCHORS) {
    const assign = slotMap.get(zone.physicalSlot);
    const tag =
      zone.physicalSlot === 'bottom'
        ? `${assign ? assign.targetFace.slice(0, 3).toUpperCase() : 'BTM'}·HOLE`
        : assign
          ? `${assign.targetFace.toUpperCase()} · ${assign.seamType === 'seamless' ? '0 SLITS' : 'X-SLIT'}`
          : zone.fallbackLabel;
    const accent = assign ? SEAM_BADGE_COLOR[assign.seamType] : '#e4e4e7';
    const cx = sqX + mapU(zone.u) * sqSize;
    const cy = sqTopY + (1 - zone.v) * sqSize;
    const padX = 6 * scaleRatio;
    const textW = ctx.measureText(tag).width;
    const pillW = textW + padX * 2;
    const pillH = 18 * scaleRatio;
    ctx.fillStyle = 'rgba(9, 9, 11, 0.82)';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2 * scaleRatio;
    ctx.beginPath();
    ctx.roundRect(cx - pillW / 2, cy - pillH / 2, pillW, pillH, 4 * scaleRatio);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f4f4f5';
    ctx.fillText(tag, cx, cy + 0.5 * scaleRatio);
  }
  ctx.restore();
}

function formatDimensionsSummary(layout: PrintLayoutSpec, dpi: 300 | 600): string {
  if (layout.paper === 'a4') {
    return `A4 · ${Math.round(layout.sheetMm)}mm print · ${Math.round(layout.cubeEdgeMm)}mm cube · ${dpi} DPI`;
  }
  return `US Letter · ${layout.sheetIn.toFixed(1)}" print · ${layout.cubeEdgeIn.toFixed(1)}" cube · ${dpi} DPI`;
}

/**
 * Diagnostics inspector panel showing sheet dimensions, physical paper slot assignments,
 * and seam / UV region legend. Exported for Diagnostics popovers and optional inspect sidebar.
 */
export const FlatSheetDiagnosticsPanel: React.FC<FlatSheetDiagnosticsPanelProps> = ({
  sheetLabel,
  slotAssignments,
}) => (
  <div className="legend-panel sheet-diagnostics-panel" data-testid="flat-sheet-diagnostics-panel">
    <div className="section-title">Flat-Sheet Inspector</div>
    {sheetLabel && (
      <div style={{ color: 'var(--text-muted)', fontFamily: 'var(--mono)' }}>{sheetLabel}</div>
    )}

    {slotAssignments && slotAssignments.length > 0 && (
      <>
        <div className="section-title" style={{ marginTop: 6 }}>
          Physical Paper Placement
        </div>
        <div className="sheet-slot-list">
          {slotAssignments.map((slot) => (
            <div key={slot.physicalSlot} className="sheet-slot-row">
              <div className="sheet-slot-left">
                <span
                  className="legend-swatch"
                  style={{ background: SEAM_BADGE_COLOR[slot.seamType], width: 8, height: 8 }}
                />
                <span className="sheet-slot-label" title={slot.seamDescription}>
                  {slot.physicalLabel}
                </span>
              </div>
              <span className="sheet-slot-face">
                {slot.targetFace.toUpperCase()}
                {slot.rotationLabel !== '0°' ? ` ${slot.rotationLabel}` : ''}
              </span>
            </div>
          ))}
        </div>
      </>
    )}

    <div className="section-title" style={{ marginTop: 6 }}>
      Seam &amp; UV Region Key
    </div>
    {UV_REGION_KEY_ITEMS.map((item) => (
      <div key={item.label} className="legend-item">
        <span className="legend-swatch" style={{ background: item.color }} />
        <span>{item.label}</span>
      </div>
    ))}
  </div>
);

/**
 * True-to-paper 2D print preview centered on a dark studio backdrop, supporting Fit / 100% zoom,
 * optional Front / Duplex Back Guide toggle, and optional diagnostics inspect sidebar.
 */
export const SheetInspector2D: React.FC<SheetInspector2DProps> = ({
  sheet,
  creaseStyle,
  creaseOpacity,
  showUvOverlay,
  showSeamMap = false,
  slotAssignments,
  sheetLabel = '',
  layoutSpec,
  paperFormat = 'letter',
  dpi = 300,
  samplingMode = 'smooth',
  includeDuplexBackGuide = false,
  includeFooterInstructions = false,
  showInspectPanel = false,
  sheetTitle = 'PhotoBomb3D — Print & Fold Sheet',
}) => {
  const stageScrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [viewSide, setViewSide] = useState<'front' | 'back'>('front');
  const [zoomMode, setZoomMode] = useState<'fit' | 'actual'>('fit');
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 820, h: 720 });

  const isBackGuide = Boolean(includeDuplexBackGuide && viewSide === 'back');

  useEffect(() => {
    if (!includeDuplexBackGuide && viewSide !== 'front') {
      setViewSide('front');
    }
  }, [includeDuplexBackGuide, viewSide]);

  const resolvedLayout = useMemo<PrintLayoutSpec>(() => {
    if (layoutSpec) return layoutSpec;
    return computePrintLayout(paperFormat, 6.35, includeFooterInstructions);
  }, [layoutSpec, paperFormat, includeFooterInstructions]);

  const resolvedSheetLabel = useMemo(() => {
    if (sheetLabel) return sheetLabel;
    return `${resolvedLayout.sheetIn.toFixed(2)} in × ${resolvedLayout.sheetIn.toFixed(2)} in (${resolvedLayout.sheetMm.toFixed(1)} mm) · Cube ${resolvedLayout.cubeEdgeMm.toFixed(1)} mm`;
  }, [sheetLabel, resolvedLayout]);

  const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

  useIsoLayoutEffect(() => {
    const el = stageScrollRef.current;
    if (!el) return;

    const updateSize = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setStageSize((prev) =>
          prev.w === el.clientWidth && prev.h === el.clientHeight
            ? prev
            : { w: el.clientWidth, h: el.clientHeight },
        );
      }
    };

    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [showInspectPanel]);

  const { pageDisplayW, pageDisplayH, pageScale } = useMemo(() => {
    const { pageWidthPts, pageHeightPts } = resolvedLayout;
    const aspect = pageWidthPts / pageHeightPts;

    if (zoomMode === 'actual') {
      const actualScale = 96 / 72;
      const w = Math.round(pageWidthPts * actualScale);
      const h = Math.round(w / aspect);
      return { pageDisplayW: w, pageDisplayH: h, pageScale: w / pageWidthPts };
    }

    const isNarrow = stageSize.w < 640;
    const padX = isNarrow ? 28 : 56;
    const padTop = isNarrow ? 16 : 28;
    const padBottom = isNarrow ? 114 : 88;

    const availW = Math.max(180, stageSize.w - padX);
    const availH = Math.max(220, stageSize.h - padTop - padBottom);
    const fitScale = Math.min(availW / pageWidthPts, availH / pageHeightPts);
    const w = Math.max(160, Math.floor(pageWidthPts * fitScale));
    const h = Math.round(w / aspect);
    return { pageDisplayW: w, pageDisplayH: h, pageScale: w / pageWidthPts };
  }, [resolvedLayout, stageSize, zoomMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const canvasScale = zoomMode === 'actual' ? 2.5 : 2.0;
    const canvasW = Math.round(resolvedLayout.pageWidthPts * canvasScale);
    const canvasH = Math.round(resolvedLayout.pageHeightPts * canvasScale);
    if (canvas.width !== canvasW) canvas.width = canvasW;
    if (canvas.height !== canvasH) canvas.height = canvasH;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Paper sheet base
    ctx.fillStyle = '#faf9f6';
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Exact normalized physical square geometry matching computePrintLayout (PDF Y is bottom-up)
    const sqX = (resolvedLayout.squareX / resolvedLayout.pageWidthPts) * canvasW;
    const sqSize = (resolvedLayout.squarePts / resolvedLayout.pageWidthPts) * canvasW;
    const sqTopY =
      ((resolvedLayout.pageHeightPts - resolvedLayout.squareY - resolvedLayout.squarePts) /
        resolvedLayout.pageHeightPts) *
      canvasH;

    if (!isBackGuide) {
      if (sheet) {
        drawBakedSheetSquare(ctx, sheet, samplingMode, sqX, sqTopY, sqSize);
      } else {
        ctx.fillStyle = 'rgba(31, 36, 45, 0.04)';
        ctx.fillRect(sqX, sqTopY, sqSize, sqSize);
      }
    }

    if (showUvOverlay) {
      drawUvRoleOverlay(ctx, sqX, sqTopY, sqSize, isBackGuide);
    }

    if (showSeamMap) {
      drawSeamSlitOverlay(ctx, sqX, sqTopY, sqSize, isBackGuide);
    }

    drawVectorCreases(
      ctx,
      resolvedLayout,
      isBackGuide ? 'full' : creaseStyle,
      isBackGuide ? 0.9 : creaseOpacity,
      isBackGuide,
      sqX,
      sqTopY,
      sqSize,
    );

    if (showSeamMap || showUvOverlay) {
      drawZonePlacementBadges(ctx, slotAssignments, sqX, sqTopY, sqSize, isBackGuide);
    }
  }, [
    sheet,
    resolvedLayout,
    creaseStyle,
    creaseOpacity,
    showUvOverlay,
    showSeamMap,
    slotAssignments,
    samplingMode,
    isBackGuide,
    zoomMode,
  ]);

  const squareLeftPct = (resolvedLayout.squareX / resolvedLayout.pageWidthPts) * 100;
  const squareWidthPct = (resolvedLayout.squarePts / resolvedLayout.pageWidthPts) * 100;
  const squareBottomFromTopPct =
    ((resolvedLayout.pageHeightPts - resolvedLayout.squareY) / resolvedLayout.pageHeightPts) * 100;
  const marginBottomPct = (resolvedLayout.marginPts / resolvedLayout.pageHeightPts) * 100;

  const summaryText = formatDimensionsSummary(resolvedLayout, dpi);
  const showFooterOnPage = isBackGuide || includeFooterInstructions;

  return (
    <div className="sheet-print-stage" data-testid="sheet-inspector-2d">
      <div className="sheet-preview-pane">
        <div ref={stageScrollRef} className="sheet-stage-scroll">
          <div className="sheet-stage-inner">
            <div
              className="sheet-paper-page"
              data-testid="sheet-paper-page"
              data-paper={resolvedLayout.paper}
              data-side={isBackGuide ? 'back' : 'front'}
              style={{ width: pageDisplayW, height: pageDisplayH }}
            >
              <canvas ref={canvasRef} className="sheet-paper-canvas" />

              {showFooterOnPage && (
                <div
                  className="sheet-paper-footer"
                  style={{
                    left: `${squareLeftPct}%`,
                    width: `${squareWidthPct}%`,
                    top: `${squareBottomFromTopPct}%`,
                    bottom: `${Math.max(1.2, marginBottomPct * 0.55)}%`,
                    paddingTop: `${Math.max(5, 11 * pageScale)}px`,
                    gap: `${Math.max(2, 4 * pageScale)}px`,
                  }}
                >
                  {isBackGuide ? (
                    <>
                      <div
                        className="sheet-paper-title"
                        style={{
                          fontSize: `${8.6 * pageScale}px`,
                        }}
                      >
                        DUPLEX BACK-SIDE FOLD GUIDE (PAGE 2 — Horizontally Mirrored; Print 2-Sided Flip on Long Edge)
                      </div>
                      <div
                        className="sheet-paper-polarity"
                        data-testid="sheet-back-polarity-legend"
                        style={{
                          fontSize: `${7.3 * pageScale}px`,
                          gap: `${Math.max(4, 8 * pageScale)}px`,
                        }}
                      >
                        <span style={{ fontWeight: 700, color: '#1f242d' }}>
                          Back-Side Polarity Legend:
                        </span>
                        <span
                          className="sheet-polarity-item"
                          style={{ gap: `${Math.max(3, 5 * pageScale)}px` }}
                        >
                          <span
                            className="sheet-polarity-swatch-solid"
                            style={{
                              width: `${Math.max(8, 14 * pageScale)}px`,
                              height: `${Math.max(1.5, 2 * pageScale)}px`,
                            }}
                          />
                          <span>Orange Solid = Valley from Back (Mountain from Printed Front)</span>
                        </span>
                        <span
                          className="sheet-polarity-item"
                          style={{ gap: `${Math.max(3, 5 * pageScale)}px` }}
                        >
                          <span
                            className="sheet-polarity-swatch-dashed"
                            style={{
                              width: `${Math.max(8, 14 * pageScale)}px`,
                              borderTopWidth: `${Math.max(1.5, 2 * pageScale)}px`,
                            }}
                          />
                          <span>Blue Dashed = Mountain from Back (Valley from Printed Front)</span>
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div
                        className="sheet-paper-dims"
                        style={{ fontSize: `${8.0 * pageScale}px` }}
                      >
                        {sheetTitle && sheetTitle !== 'PhotoBomb3D — Print & Fold Sheet'
                          ? `${sheetTitle} \u00A0|\u00A0 `
                          : ''}
                        Sheet: {resolvedLayout.sheetIn.toFixed(2)} in (
                        {resolvedLayout.sheetMm.toFixed(1)} mm) &nbsp;|&nbsp; Cube Edge s = L/4:{' '}
                        {resolvedLayout.cubeEdgeIn.toFixed(2)} in (
                        {resolvedLayout.cubeEdgeMm.toFixed(1)} mm) &nbsp;|&nbsp; {dpi} DPI
                      </div>
                      <ol
                        className="sheet-paper-steps"
                        style={{
                          fontSize: `${6.7 * pageScale}px`,
                          gap: `${Math.max(1, 2.2 * pageScale)}px`,
                        }}
                      >
                        {FOLDING_STEPS.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ol>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div
          className="sheet-floating-pill"
          data-testid="sheet-floating-pill"
          role="toolbar"
          aria-label="Print sheet preview controls"
        >
          <span className="sheet-pill-summary" data-testid="sheet-dimensions-summary">
            {summaryText}
          </span>

          <span className="sheet-pill-divider" aria-hidden="true" />

          <div className="sheet-pill-controls">
            {includeDuplexBackGuide && (
              <div className="sheet-pill-segmented" role="group" aria-label="Sheet side">
                <button
                  type="button"
                  className={`sheet-pill-seg-btn ${!isBackGuide ? 'is-active' : ''}`}
                  aria-pressed={!isBackGuide}
                  data-testid="sheet-side-front"
                  onClick={() => setViewSide('front')}
                >
                  Front
                </button>
                <button
                  type="button"
                  className={`sheet-pill-seg-btn ${isBackGuide ? 'is-active' : ''}`}
                  aria-pressed={isBackGuide}
                  data-testid="sheet-side-back"
                  onClick={() => setViewSide('back')}
                >
                  Back Guide
                </button>
              </div>
            )}

            <div className="sheet-pill-segmented" role="group" aria-label="Paper zoom">
              <button
                type="button"
                className={`sheet-pill-seg-btn ${zoomMode === 'fit' ? 'is-active' : ''}`}
                aria-pressed={zoomMode === 'fit'}
                data-testid="sheet-zoom-fit"
                onClick={() => setZoomMode('fit')}
              >
                Fit
              </button>
              <button
                type="button"
                className={`sheet-pill-seg-btn ${zoomMode === 'actual' ? 'is-active' : ''}`}
                aria-pressed={zoomMode === 'actual'}
                data-testid="sheet-zoom-100"
                onClick={() => setZoomMode('actual')}
              >
                100%
              </button>
            </div>
          </div>
        </div>
      </div>

      {showInspectPanel && (
        <aside className="sheet-inspect-sidebar" data-testid="sheet-inspect-sidebar">
          <FlatSheetDiagnosticsPanel
            sheetLabel={resolvedSheetLabel}
            slotAssignments={slotAssignments}
          />
        </aside>
      )}
    </div>
  );
};
