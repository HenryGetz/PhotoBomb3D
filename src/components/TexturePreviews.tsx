import React, { useEffect, useRef } from 'react';
import type { RgbaBuffer } from '../origami/index.ts';
import { detectCrossNetLayout, type CrossNetLayout } from '../textures/index.ts';

export const FaceThumbnail: React.FC<{
  readonly buffer: RgbaBuffer;
  readonly size?: number;
}> = ({ buffer, size = 44 }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const off = document.createElement('canvas');
    off.width = buffer.width;
    off.height = buffer.height;
    off.getContext('2d')?.putImageData(
      new ImageData(new Uint8ClampedArray(buffer.data), buffer.width, buffer.height),
      0,
      0,
    );
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(off, 0, 0, size, size);
  }, [buffer, size]);

  return (
    <canvas
      ref={ref}
      style={{
        width: size,
        height: size,
        borderRadius: 4,
        border: '1px solid var(--border-strong)',
        flexShrink: 0,
      }}
    />
  );
};

export const CrossNetPreview: React.FC<{
  readonly buffer: RgbaBuffer;
  readonly layout: 'auto' | CrossNetLayout;
  readonly insetPct: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly scale: number;
}> = ({ buffer, layout, insetPct, offsetX, offsetY, scale }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const w = 310;
    const h = Math.max(90, Math.round((w * buffer.height) / Math.max(1, buffer.width)));
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return;

    const off = document.createElement('canvas');
    off.width = buffer.width;
    off.height = buffer.height;
    off.getContext('2d')?.putImageData(
      new ImageData(new Uint8ClampedArray(buffer.data), buffer.width, buffer.height),
      0,
      0,
    );
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(off, 0, 0, w, h);

    const eff = layout === 'auto' ? detectCrossNetLayout(buffer) : layout;
    const cols = eff === '4x3' ? 4 : 3;
    const rows = eff === '4x3' ? 3 : 4;
    const cw = (w * scale) / cols;
    const ch = (h * scale) / rows;
    const insetFrac = Math.max(0, Math.min(0.1, insetPct / 100));
    const x0 = offsetX * w;
    const y0 = offsetY * h;

    const cells: { label: string; c: number; r: number }[] =
      eff === '4x3'
        ? [
            { label: 'T', c: 1, r: 0 },
            { label: 'L', c: 0, r: 1 },
            { label: 'F', c: 1, r: 1 },
            { label: 'R', c: 2, r: 1 },
            { label: 'K', c: 3, r: 1 },
            { label: 'B', c: 1, r: 2 },
          ]
        : [
            { label: 'T', c: 1, r: 0 },
            { label: 'L', c: 0, r: 1 },
            { label: 'F', c: 1, r: 1 },
            { label: 'R', c: 2, r: 1 },
            { label: 'B', c: 1, r: 2 },
            { label: 'K', c: 1, r: 3 },
          ];

    ctx.strokeStyle = 'rgba(203, 176, 125, 0.9)';
    ctx.fillStyle = 'rgba(203, 176, 125, 0.9)';
    ctx.font = 'bold 11px monospace';
    for (const cell of cells) {
      const rx = x0 + (cell.c + insetFrac) * cw;
      const ry = y0 + (cell.r + insetFrac) * ch;
      const rw = cw * (1 - 2 * insetFrac);
      const rh = ch * (1 - 2 * insetFrac);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillText(cell.label, rx + 4, ry + 13);
    }
  }, [buffer, layout, insetPct, offsetX, offsetY, scale]);

  return (
    <canvas
      ref={ref}
      style={{
        width: '100%',
        height: 'auto',
        borderRadius: 5,
        border: '1px solid var(--border-strong)',
        display: 'block',
      }}
    />
  );
};
