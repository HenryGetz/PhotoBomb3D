import React, { useEffect, useRef } from 'react';
import type { CubeTextureFaces } from '../baker/index.ts';
import type { CubeFaceId, RgbaBuffer } from '../origami/index.ts';
import {
  WaterbombViewerController,
  type SceneInteractionCallbacks,
  type SceneOptions,
} from './WaterbombScene.ts';

interface WaterbombViewportProps {
  readonly sheet: RgbaBuffer | null;
  readonly referenceFaces: CubeTextureFaces | null;
  readonly diffHeatmapFaces: CubeTextureFaces | null;
  readonly options: SceneOptions;
  readonly interactions?: SceneInteractionCallbacks;
  readonly onControllerReady?: (ctrl: WaterbombViewerController | null) => void;
}

export const WaterbombViewport: React.FC<WaterbombViewportProps> = ({
  sheet,
  referenceFaces,
  diffHeatmapFaces,
  options,
  interactions,
  onControllerReady,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const ctrlRef = useRef<WaterbombViewerController | null>(null);
  const onReadyRef = useRef(onControllerReady);
  onReadyRef.current = onControllerReady;
  const interactionsRef = useRef(interactions);
  interactionsRef.current = interactions;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const ctrl = new WaterbombViewerController(el, {
      onSelectTargetFace: (f) => interactionsRef.current?.onSelectTargetFace?.(f),
      onSelectPhysicalSlot: (s) => interactionsRef.current?.onSelectPhysicalSlot?.(s),
      onHoverTargetFace: (f) => interactionsRef.current?.onHoverTargetFace?.(f),
      onHoverPhysicalSlot: (s) => interactionsRef.current?.onHoverPhysicalSlot?.(s),
    });
    ctrlRef.current = ctrl;
    onReadyRef.current?.(ctrl);

    const ro = new ResizeObserver(() => ctrl.resize());
    ro.observe(el);

    return () => {
      ro.disconnect();
      onReadyRef.current?.(null);
      ctrl.dispose();
      ctrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (sheet && ctrlRef.current) {
      ctrlRef.current.setSheetTexture(sheet, options.samplingMode);
    }
  }, [sheet, options.samplingMode]);

  useEffect(() => {
    if (referenceFaces && ctrlRef.current) {
      ctrlRef.current.setReferenceFaces(referenceFaces, options.samplingMode);
    }
  }, [referenceFaces, options.samplingMode]);

  useEffect(() => {
    if (ctrlRef.current) {
      ctrlRef.current.setDiffHeatmapFaces(diffHeatmapFaces);
    }
  }, [diffHeatmapFaces]);

  useEffect(() => {
    if (ctrlRef.current) {
      ctrlRef.current.updateSceneOptions(options);
    }
  }, [options]);

  return (
    <div
      ref={hostRef}
      data-testid="webgl-viewport"
      style={{ width: '100%', height: '100%', position: 'relative' }}
    />
  );
};

export type CaptureWebGLFacesFn = (faceSize?: number) => Record<CubeFaceId, Uint8ClampedArray>;
