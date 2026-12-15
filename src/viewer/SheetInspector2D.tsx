import React, { useEffect, useRef } from 'react';
import {
  WATERBOMB_GRAPH,
  isPhysicalOpenSlitEdge,
  type CubeFaceId,
  type FacetRegionRole,
  type RgbaBuffer,
} from '../origami/index.ts';
import type { PaperSlotSeamType, PhysicalSlotAssignment } from '../baker/index.ts';
import { getCreaseStrokeStyle, type CreaseGuideStyle } from '../export/index.ts';

interface SheetInspector2DProps {
  readonly sheet: RgbaBuffer | null;
  readonly creaseStyle: CreaseGuideStyle;
  readonly creaseOpacity: number;
  readonly showUvOverlay: boolean;
  readonly showSeamMap?: boolean;
  readonly slotAssignments?: readonly PhysicalSlotAssignment[];
  readonly sheetLabel: string;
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

export const SheetInspector2D: React.FC<SheetInspector2DProps> = ({
  sheet,
  creaseStyle,
  creaseOpacity,
  showUvOverlay,
  showSeamMap = false,
  slotAssignments,
  sheetLabel,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sheet) return;
    const displaySize = 560;
    canvas.width = displaySize;
    canvas.height = displaySize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Draw baked texture scaled cleanly
    const off = document.createElement('canvas');
    off.width = sheet.width;
    off.height = sheet.height;
    const offCtx = off.getContext('2d');
    if (!offCtx) return;
    offCtx.putImageData(
      new ImageData(new Uint8ClampedArray(sheet.data), sheet.width, sheet.height),
      0,
      0,
    );
    ctx.clearRect(0, 0, displaySize, displaySize);
    ctx.drawImage(off, 0, 0, displaySize, displaySize);

    // Optional UV polygon role overlay
    if (showUvOverlay) {
      for (const f of WATERBOMB_GRAPH.facets) {
        ctx.beginPath();
        ctx.moveTo(f.uvs[0].x * displaySize, (1 - f.uvs[0].y) * displaySize);
        ctx.lineTo(f.uvs[1].x * displaySize, (1 - f.uvs[1].y) * displaySize);
        ctx.lineTo(f.uvs[2].x * displaySize, (1 - f.uvs[2].y) * displaySize);
        ctx.closePath();
        ctx.fillStyle = ROLE_OVERLAY_RGBA[f.role];
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    }

    // Optional physical open-slit / pocket-mouth seam overlay
    if (showSeamMap) {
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
          const key = ax < bx || (ax === bx && ay <= by) ? `${ax},${ay}-${bx},${by}` : `${bx},${by}-${ax},${ay}`;
          if (drawnEdges.has(key)) continue;
          drawnEdges.add(key);
          segments.push([
            ua.x * displaySize,
            (1 - ua.y) * displaySize,
            ub.x * displaySize,
            (1 - ub.y) * displaySize,
          ]);
        }
      }

      if (segments.length > 0) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (const [x0, y0, x1, y1] of segments) {
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
        }
        ctx.strokeStyle = 'rgba(9, 9, 11, 0.8)';
        ctx.lineWidth = 4.6;
        ctx.stroke();

        ctx.strokeStyle = '#fb7185';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Crease guide overlay
    if (creaseStyle === 'ticks') {
      const tick = 14;
      ctx.save();
      ctx.strokeStyle = `rgba(24, 24, 27, ${creaseOpacity})`;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(0.5, 0.5, displaySize - 1, displaySize - 1);
      for (let i = 1; i <= 7; i++) {
        const p = i * 0.125 * displaySize;
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, tick);
        ctx.moveTo(p, displaySize);
        ctx.lineTo(p, displaySize - tick);
        ctx.moveTo(0, p);
        ctx.lineTo(tick, p);
        ctx.moveTo(displaySize, p);
        ctx.lineTo(displaySize - tick, p);
        ctx.stroke();
      }
      ctx.restore();
    } else if (creaseStyle !== 'none') {
      for (const cr of WATERBOMB_GRAPH.creases) {
        const st = getCreaseStrokeStyle(cr.category, creaseStyle, false);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cr.a.x * displaySize, (1 - cr.a.y) * displaySize);
        ctx.lineTo(cr.b.x * displaySize, (1 - cr.b.y) * displaySize);
        const r = Math.round(st.colorRgb[0] * 255);
        const g = Math.round(st.colorRgb[1] * 255);
        const b = Math.round(st.colorRgb[2] * 255);
        ctx.strokeStyle = `rgba(${r},${g},${b},${cr.category === 'boundary' ? 1 : creaseOpacity})`;
        ctx.lineWidth = 1.2 * st.widthFactor;
        ctx.setLineDash(st.dashArray);
        ctx.stroke();
        ctx.restore();
      }
    } else {
      ctx.strokeStyle = 'rgba(24,24,27,0.75)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(0.5, 0.5, displaySize - 1, displaySize - 1);
    }

    // Placement badges showing which input face maps to each physical zone
    if (showSeamMap || showUvOverlay) {
      const slotMap = new Map<CubeFaceId, PhysicalSlotAssignment>();
      for (const s of slotAssignments ?? []) {
        slotMap.set(s.physicalSlot, s);
      }
      ctx.save();
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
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
        const cx = zone.u * displaySize;
        const cy = (1 - zone.v) * displaySize;
        const padX = 6;
        const textW = ctx.measureText(tag).width;
        const pillW = textW + padX * 2;
        const pillH = 18;
        ctx.fillStyle = 'rgba(9, 9, 11, 0.82)';
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(cx - pillW / 2, cy - pillH / 2, pillW, pillH, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f4f4f5';
        ctx.fillText(tag, cx, cy + 0.5);
      }
      ctx.restore();
    }
  }, [sheet, creaseStyle, creaseOpacity, showUvOverlay, showSeamMap, slotAssignments]);

  return (
    <div className="sheet-inspector">
      <div className="sheet-canvas-wrap">
        <canvas ref={canvasRef} style={{ display: 'block', maxWidth: '100%', height: 'auto' }} />
      </div>
      <div className="legend-panel" style={{ width: 256 }}>
        <div className="section-title">Flat-Sheet Inspector</div>
        <div style={{ color: 'var(--text-muted)', fontFamily: 'var(--mono)' }}>{sheetLabel}</div>

        {slotAssignments && slotAssignments.length > 0 && (
          <>
            <div className="section-title" style={{ marginTop: 6 }}>
              Physical Paper Placement
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {slotAssignments.map((slot) => (
                <div
                  key={slot.physicalSlot}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    padding: '3px 6px',
                    borderRadius: 4,
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                    <span
                      className="legend-swatch"
                      style={{ background: SEAM_BADGE_COLOR[slot.seamType], width: 8, height: 8 }}
                    />
                    <span
                      style={{
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                      title={slot.seamDescription}
                    >
                      {slot.physicalLabel}
                    </span>
                  </div>
                  <span style={{ fontFamily: 'var(--mono)', fontWeight: 600, color: '#f4f4f5' }}>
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
        <div className="legend-item">
          <span className="legend-swatch" style={{ background: '#fb7185' }} />
          <span>Open Paper Slit / Pocket Mouth</span>
        </div>
        <div className="legend-item">
          <span className="legend-swatch" style={{ background: '#28c88e' }} />
          <span>Top Pole (+Y) [3/8, 5/8]²</span>
        </div>
        <div className="legend-item">
          <span className="legend-swatch" style={{ background: '#945ceb' }} />
          <span>Left Face (-X) [1/8, 3/8]</span>
        </div>
        <div className="legend-item">
          <span className="legend-swatch" style={{ background: '#3894f5' }} />
          <span>Right Face (+X) [5/8, 7/8]</span>
        </div>
        <div className="legend-item">
          <span className="legend-swatch" style={{ background: '#76849e' }} />
          <span>Blowhole Split (-Y) [0,1/8]+[7/8,1]</span>
        </div>
        <div className="legend-item">
          <span className="legend-swatch" style={{ background: '#f56c48' }} />
          <span>Composite Center Triangle</span>
        </div>
        <div className="legend-item">
          <span className="legend-swatch" style={{ background: '#fab833' }} />
          <span>Pocket Flap Overlays</span>
        </div>
        <div className="legend-item">
          <span className="legend-swatch" style={{ background: '#da72a6' }} />
          <span>Underlay Pocket Corner</span>
        </div>
        <div className="legend-item">
          <span className="legend-swatch" style={{ background: '#48526c' }} />
          <span>Tucked / Hidden Paper</span>
        </div>
      </div>
    </div>
  );
};
