import React, { useEffect, useRef } from 'react';
import type { CubeFaceId, RgbaBuffer } from '../origami/index.ts';
import type { CubeTextureFaces, PhysicalSlotAssignment } from '../baker/index.ts';

export interface MiniCubeNetProps {
  readonly faces: CubeTextureFaces;
  readonly slotAssignments?: readonly PhysicalSlotAssignment[];
  readonly selectedFace: CubeFaceId | null;
  readonly blowholeFace: CubeFaceId;
  readonly frontFace?: CubeFaceId;
  readonly onSelectFace: (face: CubeFaceId) => void;
}

const NET_CELLS: ReadonlyArray<{
  readonly face: CubeFaceId;
  readonly label: string;
  readonly col: number;
  readonly row: number;
}> = [
  { face: 'top', label: 'Top', col: 2, row: 1 },
  { face: 'left', label: 'Left', col: 1, row: 2 },
  { face: 'front', label: 'Front', col: 2, row: 2 },
  { face: 'right', label: 'Right', col: 3, row: 2 },
  { face: 'back', label: 'Back', col: 4, row: 2 },
  { face: 'bottom', label: 'Bottom', col: 2, row: 3 },
];

const THUMB_SIZE = 50;

const MiniFaceCanvas: React.FC<{ readonly buffer: RgbaBuffer }> = ({ buffer }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = THUMB_SIZE;
    canvas.height = THUMB_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const off = document.createElement('canvas');
    off.width = buffer.width;
    off.height = buffer.height;
    off.getContext('2d')?.putImageData(
      new ImageData(new Uint8ClampedArray(buffer.data), buffer.width, buffer.height),
      0,
      0,
    );

    ctx.clearRect(0, 0, THUMB_SIZE, THUMB_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, 0, 0, THUMB_SIZE, THUMB_SIZE);
  }, [buffer]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: '100%',
        height: '100%',
        display: 'block',
      }}
    />
  );
};

/**
 * Interactive 4x3 unfolded cube net showing per-face artwork thumbnails and
 * live seam / blowhole / front-surface indicators from `slotAssignments`.
 */
export const MiniCubeNet: React.FC<MiniCubeNetProps> = ({
  faces,
  slotAssignments,
  selectedFace,
  blowholeFace,
  frontFace = 'front',
  onSelectFace,
}) => {
  return (
    <div
      className="mini-net-grid"
      data-testid="mini-cube-net"
      role="group"
      aria-label="Cube face net"
    >
      {NET_CELLS.map((cell) => {
        const assignment = slotAssignments?.find((s) => s.targetFace === cell.face);
        const isSelected = selectedFace === cell.face;
        const isFront = cell.face === frontFace;
        const isBlowhole = cell.face === blowholeFace || assignment?.seamType === 'blowhole';
        const isPocketSeam = assignment?.seamType === 'pocket';

        const classes = [
          'mini-net-cell',
          isSelected ? 'is-selected' : '',
          isFront ? 'is-front' : '',
          isPocketSeam ? 'has-seam' : '',
          isBlowhole ? 'has-blowhole' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const seamNote = isBlowhole
          ? 'Blowhole face'
          : isPocketSeam
            ? 'Pocket seam crosses this face'
            : 'Seamless wall';

        return (
          <button
            key={cell.face}
            type="button"
            className={classes}
            style={{ gridColumn: cell.col, gridRow: cell.row }}
            onClick={() => onSelectFace(cell.face)}
            data-testid={`mini-net-face-${cell.face}`}
            aria-label={`Cube face ${cell.face}`}
            aria-pressed={isSelected}
            title={`${cell.label} face — ${seamNote}${isFront ? ' (Front)' : ''}`}
          >
            <MiniFaceCanvas buffer={faces[cell.face]} />
            {isPocketSeam && (
              <svg
                className="mini-net-seam-cue"
                viewBox="0 0 48 48"
                aria-hidden="true"
              >
                <line
                  x1="10"
                  y1="38"
                  x2="38"
                  y2="10"
                  stroke="rgba(17, 17, 18, 0.72)"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <line
                  x1="10"
                  y1="38"
                  x2="38"
                  y2="10"
                  stroke="rgba(212, 132, 106, 0.95)"
                  strokeWidth="1.5"
                  strokeDasharray="3 2.5"
                  strokeLinecap="round"
                />
              </svg>
            )}
            {isFront && <span className="mini-net-badge">FRONT</span>}
          </button>
        );
      })}
    </div>
  );
};
