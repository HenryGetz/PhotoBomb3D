import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  FileText,
  Github,
  Image as ImageIcon,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Printer,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import {
  CUBE_FACE_IDS,
  FOLD_STAGES,
  auditExteriorVisibility,
  cubeFaceUVTo3DPoint,
  renderForwardCubeFaces,
  type CubeFaceId,
  type ExposureAuditReport,
  type InflationMode,
  type RgbaBuffer,
} from './origami/index.ts';
import {
  bakeWaterbombSheet,
  compileTargetSampler,
  cycleOrientationForSlotTarget,
  describePaperPlacement,
  evaluateRoundTripFaces,
  findOrientationForBlowholeAndFront,
  findOrientationForSlotTarget,
  generateCalibrationCubeFaces,
  generateGraticuleGlobePanorama,
  isAdjacentFace,
  stepCubeOrientation,
  syncKeepFrontSeamFree,
  type BakeResult,
  type CubeOrientationStep,
  type CubeTextureFaces,
  type EquirectangularRotation,
  type PhysicalSlotAssignment,
  type PoleRollDeg,
  type RoundTripVerificationReport,
  type SamplingMode,
  type TargetTextureSource,
} from './baker/index.ts';
import type { BakeWorkerRequest, BakeWorkerResponse } from './baker/bakeWorker.ts';
import { readCachedPresetBake, writeCachedPresetBake } from './baker/presetBakeCache.ts';
import { fetchCachedBinary } from './presets/assetCache.ts';
import {
  BUILTIN_PRESETS,
  FACE_CUBE_PROMPT,
  FACE_CUBE_PROMPT_HELP,
  SAMPLE_PRESET_GROUPS,
  generateClassicD6DieFaces,
  generateMarioBrickBlockFaces,
  generateMarioQuestionBlockFaces,
  generatePlanetFallbackPanorama,
  generateProceduralCraftingTableFaces,
  generateProceduralGrassCubeFaces,
  getBuiltinPresetMeta,
  getPlanetPresetMeta,
  isCuratedSamplePreset,
  loadMinecraftBlockFaces,
  loadPlanetPanorama,
  loadTechnobladeHeadFaces,
  parsePlanetPresetId,
  warmFeaturedMinecraftAssets,
  type MinecraftVersion,
  type PresetId,
} from './presets/index.ts';
import {
  DEFAULT_FACE_TRANSFORM,
  applyFaceTransform,
  extractCrossNetFaces,
  type CrossNetLayout,
  type FaceTransformOptions,
} from './textures/index.ts';
import {
  buildVectorCreaseSvg,
  computePrintLayout,
  downscaleRgbaIfNeeded,
  encodeRgbaToRasterBlob,
  encodeRgbaToRasterBytes,
  exportOrShareBlob,
  generateWaterbombPdf,
  getMaxClientTextureDim,
  resolveStaticAssetUrl,
  type CreaseGuideStyle,
  type PaperFormat,
} from './export/index.ts';
import {
  FlatSheetDiagnosticsPanel,
  SheetInspector2D,
  WaterbombViewport,
  type GuidedPreviewRole,
  type ViewportMode,
  type WaterbombViewerController,
} from './viewer/index.ts';
import { MiniCubeNet } from './components/MiniCubeNet.tsx';
import { CrossNetPreview, FaceThumbnail } from './components/TexturePreviews.tsx';
import { MinecraftBrowserModal } from './components/MinecraftBrowserModal.tsx';
import { yieldForPaintFrame } from './utils/paint.ts';

type InputTab = 'presets' | 'cross' | 'faces' | 'equirectangular';
type MobileSheetTab = 'artwork' | 'mapping' | 'print';
type MobileSheetSnap = 'collapsed' | 'half' | 'expanded';

function areFaceTransformsDefault(
  transforms: Record<CubeFaceId, FaceTransformOptions>,
): boolean {
  return CUBE_FACE_IDS.every((face) => {
    const t = transforms[face];
    return (
      t.rotateDeg === DEFAULT_FACE_TRANSFORM.rotateDeg &&
      t.flipH === DEFAULT_FACE_TRANSFORM.flipH &&
      t.flipV === DEFAULT_FACE_TRANSFORM.flipV &&
      t.zoom === DEFAULT_FACE_TRANSFORM.zoom &&
      t.panX === DEFAULT_FACE_TRANSFORM.panX &&
      t.panY === DEFAULT_FACE_TRANSFORM.panY
    );
  });
}

async function loadImageElementToRgba(url: string): Promise<RgbaBuffer> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    el.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D canvas context');
    ctx.drawImage(img, 0, 0);
    const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return {
      width: canvas.width,
      height: canvas.height,
      data: new Uint8ClampedArray(id.data),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

const presetImageMemoryCache = new Map<string, Promise<RgbaBuffer>>();
const presetCrossNetFacesCache = new Map<string, CubeTextureFaces>();
let faceCubeTrumpFacesPromise: Promise<CubeTextureFaces> | null = null;
let faceCubeWarmScheduled = false;

/**
 * Loads the six pre-sliced 512×512 face textures for the bundled Trump Face Cube.
 * Avoids decoding the full 2048×1536 cross net and resampling it on interaction.
 */
function loadFaceCubeTrumpPresetFaces(): Promise<CubeTextureFaces> {
  if (faceCubeTrumpFacesPromise) return faceCubeTrumpFacesPromise;
  faceCubeTrumpFacesPromise = Promise.all(
    CUBE_FACE_IDS.map(async (face) => {
      const faceBuf = await loadPresetImageAsset(`presets/face-cube-trump-faces/${face}.webp`);
      return [face, faceBuf] as const;
    }),
  )
    .then((entries) => Object.fromEntries(entries) as CubeTextureFaces)
    .catch((err: unknown) => {
      faceCubeTrumpFacesPromise = null;
      throw err;
    });
  return faceCubeTrumpFacesPromise;
}

function scheduleFaceCubeIdleWarm(): void {
  if (faceCubeWarmScheduled || typeof window === 'undefined') return;
  faceCubeWarmScheduled = true;
  const warm = () => {
    void loadFaceCubeTrumpPresetFaces().catch(() => undefined);
  };
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof w.requestIdleCallback === 'function') {
    w.requestIdleCallback(warm, { timeout: 2500 });
  } else {
    window.setTimeout(warm, 900);
  }
}

function extractCachedPresetCrossNetFaces(
  assetPath: string,
  buf: RgbaBuffer,
): CubeTextureFaces {
  const key = `${assetPath}|4x3|0.25`;
  const cached = presetCrossNetFacesCache.get(key);
  if (cached) return cached;
  const faces = extractCrossNetFaces(buf, {
    layout: '4x3',
    insetPct: 0.25,
    interpolation: 'bilinear',
  });
  presetCrossNetFacesCache.set(key, faces);
  return faces;
}

function presetImageMime(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  return 'image/jpeg';
}

/** Decodes bundled preset artwork once, persisting compressed bytes in the Cache API. */
function loadPresetImageAsset(assetPath: string): Promise<RgbaBuffer> {
  const url = resolveStaticAssetUrl(assetPath);
  const cached = presetImageMemoryCache.get(url);
  if (cached) return cached;
  const promise = (async () => {
    try {
      const bytes = await fetchCachedBinary(url);
      const blobUrl = URL.createObjectURL(new Blob([bytes], { type: presetImageMime(assetPath) }));
      try {
        return await loadImageElementToRgba(blobUrl);
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    } catch {
      return loadImageElementToRgba(url);
    }
  })().catch((err: unknown) => {
    presetImageMemoryCache.delete(url);
    throw err;
  });
  presetImageMemoryCache.set(url, promise);
  return promise;
}

async function fileToRgba(file: File): Promise<RgbaBuffer> {
  const url = URL.createObjectURL(file);
  try {
    const raw = await loadImageElementToRgba(url);
    return downscaleRgbaIfNeeded(raw, getMaxClientTextureDim(), 'smooth');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function buildDiffHeatmapFaces(
  gt: CubeTextureFaces,
  sim: CubeTextureFaces,
): CubeTextureFaces {
  const out = {} as CubeTextureFaces;
  for (const face of CUBE_FACE_IDS) {
    const a = gt[face];
    const b = sim[face];
    const w = a.width;
    const h = a.height;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      const err =
        (Math.abs(a.data[idx]! - b.data[idx]!) +
          Math.abs(a.data[idx + 1]! - b.data[idx + 1]!) +
          Math.abs(a.data[idx + 2]! - b.data[idx + 2]!)) /
        3;
      const norm = Math.min(1, err / 64);
      // Green (low error) -> Yellow -> Red (high error)
      data[idx] = Math.round(Math.min(255, norm * 2 * 255));
      data[idx + 1] = Math.round(Math.min(255, (1 - Math.max(0, norm - 0.5) * 2) * 220));
      data[idx + 2] = 40;
      data[idx + 3] = Math.round(80 + norm * 170);
    }
    out[face] = { width: w, height: h, data };
  }
  return out;
}

export const App: React.FC = () => {
  // Texture input state
  const [inputTab, setInputTab] = useState<InputTab>('presets');
  const [activePreset, setActivePreset] = useState<PresetId>('planet_earth');
  const [blowholeFace, setBlowholeFace] = useState<CubeFaceId>(
    () => findOrientationForSlotTarget('front', 'right').blowholeFace,
  );
  const [poleRollDeg, setPoleRollDeg] = useState<PoleRollDeg>(
    () => findOrientationForSlotTarget('front', 'right').poleRollDeg,
  );
  const [frontFace, setFrontFace] = useState<CubeFaceId>('front');
  const [keepFrontSeamFree, setKeepFrontSeamFree] = useState(true);

  // Minecraft browser & sampling state
  const [showMinecraftModal, setShowMinecraftModal] = useState(false);
  const [minecraftVersion, setMinecraftVersion] = useState<MinecraftVersion>('1.21.4');
  const [activeMinecraftBlock, setActiveMinecraftBlock] = useState<{
    id: string;
    name: string;
    version: MinecraftVersion;
    kind?: 'block' | 'head';
  } | null>(null);
  const [samplingModeOverride, setSamplingModeOverride] = useState<SamplingMode | null>(null);
  const [cdnRefreshTick, setCdnRefreshTick] = useState(0);

  // 6 individual faces + per-face transforms
  const [rawFaces, setRawFaces] = useState<CubeTextureFaces>(() =>
    generateMarioQuestionBlockFaces(256),
  );
  const [faceTransforms, setFaceTransforms] = useState<Record<CubeFaceId, FaceTransformOptions>>({
    top: { ...DEFAULT_FACE_TRANSFORM },
    bottom: { ...DEFAULT_FACE_TRANSFORM },
    front: { ...DEFAULT_FACE_TRANSFORM },
    back: { ...DEFAULT_FACE_TRANSFORM },
    left: { ...DEFAULT_FACE_TRANSFORM },
    right: { ...DEFAULT_FACE_TRANSFORM },
  });

  // Cross UV Net state
  const [crossNetRaw, setCrossNetRaw] = useState<RgbaBuffer | null>(null);
  const [crossLayout, setCrossLayout] = useState<'auto' | CrossNetLayout>('auto');
  const [crossInsetPct, setCrossInsetPct] = useState(0.25);
  const [crossOffsetX, setCrossOffsetX] = useState(0);
  const [crossOffsetY, setCrossOffsetY] = useState(0);
  const [crossScale, setCrossScale] = useState(1);

  // Equirectangular state
  const [panoRaw, setPanoRaw] = useState<RgbaBuffer | null>(null);
  const [panoRot, setPanoRot] = useState<EquirectangularRotation>(
    () => getPlanetPresetMeta('earth').defaultRotation,
  );

  // Direct flat-sheet override (for Ground-Truth PDF References)
  const [directSheetOverride, setDirectSheetOverride] = useState<RgbaBuffer | null>(null);

  // Simulator & Viewport state
  // Start flat; the first completed bake schedules the one-time intro fold to 5.
  const [foldT, setFoldT] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [inflationMode, setInflationMode] = useState<InflationMode>('real_paper');
  const [explodeLayers, setExplodeLayers] = useState(0);
  const [showUvOverlay, setShowUvOverlay] = useState(false);
  const [showCreases3D, setShowCreases3D] = useState(false);
  const [showSeamMap, setShowSeamMap] = useState(false);
  const [xrayMode, setXrayMode] = useState(false);
  const [showGrid3D, setShowGrid3D] = useState(false);
  const [showDiffHeatmap, setShowDiffHeatmap] = useState(false);
  const [viewportMode, setViewportMode] = useState<ViewportMode>('simulator');
  const [syncCompareCameras, setSyncCompareCameras] = useState(false);
  const [selectedTargetFace, setSelectedTargetFace] = useState<CubeFaceId | null>('front');
  const [selectedPhysicalSlot, setSelectedPhysicalSlot] = useState<CubeFaceId | null>(null);
  const [hoveredTargetFace, setHoveredTargetFace] = useState<CubeFaceId | null>(null);
  const [hoveredPhysicalSlot, setHoveredPhysicalSlot] = useState<CubeFaceId | null>(null);
  const [hoveredMiniNetFace, setHoveredMiniNetFace] = useState<CubeFaceId | null>(null);
  const [lastPickedPane, setLastPickedPane] = useState<'left' | 'right' | null>(null);

  // Guided 2-step face picker state
  const [guidedMapStep, setGuidedMapStep] = useState<null | 'blowhole' | 'front'>(null);
  const [guidedBlowholeFace, setGuidedBlowholeFace] = useState<CubeFaceId | null>(null);
  const [hoveredGuidedTarget, setHoveredGuidedTarget] = useState<CubeFaceId | null>(null);
  const guidedPrevFoldTRef = useRef<number | null>(null);

  // Progressive-disclosure popovers, drawers & drag-drop states
  const [showDiagnosticsPopover, setShowDiagnosticsPopover] = useState(false);
  const [showDiagnosticsSheetKey, setShowDiagnosticsSheetKey] = useState(false);
  const [showSheetInspectPanel, setShowSheetInspectPanel] = useState(false);
  const [showViewOptionsPopover, setShowViewOptionsPopover] = useState(false);
  const [showArtworkTuneDrawer, setShowArtworkTuneDrawer] = useState(false);
  const [showFaceMappingDetails, setShowFaceMappingDetails] = useState(false);
  const [showFaceFraming, setShowFaceFraming] = useState(false);
  const [showAdvancedPrint, setShowAdvancedPrint] = useState(false);
  const [isDraggingDropzone, setIsDraggingDropzone] = useState(false);
  const [isDraggingViewport, setIsDraggingViewport] = useState(false);
  const [uploadedLabel, setUploadedLabel] = useState<string | null>(null);

  // Responsive mobile studio layout & collapsible bottom sheet state
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : typeof window !== 'undefined'
        ? window.innerWidth < 768
        : false,
  );
  const [isCoarsePointer, setIsCoarsePointer] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? Boolean(window.matchMedia('(pointer: coarse)')?.matches)
      : false,
  );
  const [mobileSheetTab, setMobileSheetTab] = useState<MobileSheetTab>('artwork');
  const [mobileSheetSnap, setMobileSheetSnap] = useState<MobileSheetSnap>('half');
  const sheetDragStartYRef = useRef<number | null>(null);
  const ignoreSheetHandleClickRef = useRef(false);

  // Bake & Print Configuration
  const [paperFormat, setPaperFormat] = useState<PaperFormat>('letter');
  const [dpi, setDpi] = useState<300 | 600>(300);
  const [marginMm, setMarginMm] = useState(6.35);
  const [bleedMm, setBleedMm] = useState(2.5);
  const [previewSupersample, setPreviewSupersample] = useState<1 | 2>(1);
  const [creaseStyle, setCreaseStyle] = useState<CreaseGuideStyle>('none');
  const [creaseOpacity, setCreaseOpacity] = useState(0.75);
  const [includeDuplexBackGuide, setIncludeDuplexBackGuide] = useState(false);
  const [includeFooterInstructions, setIncludeFooterInstructions] = useState(false);

  // Computed outputs
  const [bakeResult, setBakeResult] = useState<BakeResult | null>(null);
  const [bakeCount, setBakeCount] = useState(0);
  const [isBaking, setIsBaking] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [exportToast, setExportToast] = useState<{ kind: 'saved' | 'error'; message: string } | null>(
    null,
  );
  const [assetLoadingLabel, setAssetLoadingLabel] = useState<string | null>(null);
  const [faceCubePromptCopied, setFaceCubePromptCopied] = useState(false);
  const [showFaceCubePromptHelp, setShowFaceCubePromptHelp] = useState(false);
  const exportToastTimerRef = useRef<number | null>(null);
  const faceCubePromptCopiedTimerRef = useRef<number | null>(null);
  const [verificationReport, setVerificationReport] = useState<RoundTripVerificationReport | null>(
    null,
  );
  const [diffHeatmapFaces, setDiffHeatmapFaces] = useState<CubeTextureFaces | null>(null);
  const [referenceFacesForCompare, setReferenceFacesForCompare] =
    useState<CubeTextureFaces | null>(null);
  const [alignedFacesForCompare, setAlignedFacesForCompare] =
    useState<CubeTextureFaces | null>(null);
  const [auditReport, setAuditReport] = useState<ExposureAuditReport>(() =>
    auditExteriorVisibility(64, false),
  );

  const viewerCtrlRef = useRef<WaterbombViewerController | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const bakeReqIdRef = useRef(0);
  const cdnUpgradeSeqRef = useRef(0);
  const presetLoadSeqRef = useRef(0);
  const foldTRef = useRef(foldT);
  const foldTweenRafRef = useRef<number | null>(null);
  const introPlayedRef = useRef(false);
  const bakeWaitersRef = useRef<Array<() => void>>([]);
  const assetLoadingTokenRef = useRef(0);
  const hasWarmedFeaturedRef = useRef(false);
  const latestCdnGuardRef = useRef({
    inputTab,
    activePreset,
    activeMinecraftBlock,
    directSheetOverride,
  });
  latestCdnGuardRef.current = {
    inputTab,
    activePreset,
    activeMinecraftBlock,
    directSheetOverride,
  };

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const mqCoarse = window.matchMedia('(pointer: coarse)');
    const onChange = () => setIsMobileViewport(mq.matches);
    const onCoarseChange = () => setIsCoarsePointer(mqCoarse.matches);
    onChange();
    onCoarseChange();
    mq.addEventListener('change', onChange);
    mqCoarse.addEventListener('change', onCoarseChange);
    return () => {
      mq.removeEventListener('change', onChange);
      mqCoarse.removeEventListener('change', onCoarseChange);
    };
  }, []);

  useEffect(() => {
    foldTRef.current = foldT;
  }, [foldT]);

  const isTouchOrMobile = isMobileViewport || isCoarsePointer;

  const cancelFoldTween = useCallback(() => {
    if (foldTweenRafRef.current !== null) {
      cancelAnimationFrame(foldTweenRafRef.current);
      foldTweenRafRef.current = null;
    }
  }, []);

  const setFoldTImmediate = useCallback(
    (value: number) => {
      cancelFoldTween();
      foldTRef.current = value;
      setFoldT(value);
    },
    [cancelFoldTween],
  );

  const animateFoldTo = useCallback(
    (target: number, durationOverride?: number) => {
      cancelFoldTween();
      const start = foldTRef.current;
      const delta = target - start;
      if (Math.abs(delta) < 0.001) {
        foldTRef.current = target;
        setFoldT(target);
        return;
      }
      const duration = durationOverride ?? Math.min(700, 260 + Math.abs(delta) * 95);
      const startTime = performance.now();
      const easeInOutCubic = (x: number) =>
        x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
      const step = (now: number) => {
        const progress = Math.min(1, (now - startTime) / duration);
        const value = start + delta * easeInOutCubic(progress);
        foldTRef.current = value;
        setFoldT(value);
        if (progress < 1) {
          foldTweenRafRef.current = requestAnimationFrame(step);
        } else {
          foldTweenRafRef.current = null;
          foldTRef.current = target;
          setFoldT(target);
        }
      };
      foldTweenRafRef.current = requestAnimationFrame(step);
    },
    [cancelFoldTween],
  );

  const waitForNextBakeComplete = useCallback(
    () =>
      new Promise<void>((resolve) => {
        bakeWaitersRef.current.push(resolve);
      }),
    [],
  );

  const resolveBakeWaiters = useCallback(() => {
    const waiters = bakeWaitersRef.current;
    bakeWaitersRef.current = [];
    for (const resolve of waiters) resolve();
  }, []);

  const beginAssetLoading = useCallback((label: string) => {
    const token = ++assetLoadingTokenRef.current;
    setAssetLoadingLabel(label);
    return token;
  }, []);

  const endAssetLoadingIfCurrent = useCallback((token: number) => {
    if (assetLoadingTokenRef.current === token) {
      setAssetLoadingLabel(null);
    }
  }, []);

  const cancelAssetLoading = useCallback(() => {
    assetLoadingTokenRef.current++;
    setAssetLoadingLabel(null);
  }, []);

  // Load the startup Earth globe (the default sample) once, keeping the viewport flat
  // and the studio spinner visible until the bundled 2:1 map is ready and baked.
  useEffect(() => {
    if (inputTab !== 'presets' || activePreset !== 'planet_earth' || panoRaw !== null) return;
    let cancelled = false;
    const loadSeq = ++presetLoadSeqRef.current;
    const planet = getPlanetPresetMeta('earth');
    setPanoRot(planet.defaultRotation);
    const token = beginAssetLoading(`Loading ${planet.label}...`);
    const finish = () => {
      if (!cancelled && loadSeq === presetLoadSeqRef.current) {
        endAssetLoadingIfCurrent(token);
      }
    };
    void (async () => {
      await yieldForPaintFrame();
      let buffer: RgbaBuffer | null = null;
      try {
        const loaded = await loadPlanetPanorama(planet, (path) => loadPresetImageAsset(path));
        buffer = loaded.buffer;
      } catch {
        buffer = generatePlanetFallbackPanorama(planet.id, 1024, 512);
      }
      if (cancelled || loadSeq !== presetLoadSeqRef.current) return;
      const bakeDone = waitForNextBakeComplete();
      setPanoRaw(buffer);
      await bakeDone;
      finish();
      scheduleFaceCubeIdleWarm();
    })();
    return () => {
      cancelled = true;
      endAssetLoadingIfCurrent(token);
    };
    // Intentionally omits panoRaw: setting it must not cancel the initial load/bake.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activePreset,
    inputTab,
    beginAssetLoading,
    endAssetLoadingIfCurrent,
    waitForNextBakeComplete,
  ]);

  useEffect(() => {
    return () => {
      if (exportToastTimerRef.current !== null) {
        window.clearTimeout(exportToastTimerRef.current);
      }
      if (faceCubePromptCopiedTimerRef.current !== null) {
        window.clearTimeout(faceCubePromptCopiedTimerRef.current);
      }
      if (foldTweenRafRef.current !== null) {
        cancelAnimationFrame(foldTweenRafRef.current);
        foldTweenRafRef.current = null;
      }
      resolveBakeWaiters();
    };
  }, [resolveBakeWaiters]);

  const previewBakeResolution = isMobileViewport ? 512 : 768;

  const autoSamplingMode = useMemo<SamplingMode>(() => {
    if (activeMinecraftBlock) return 'pixel';
    if (inputTab === 'presets') {
      return getBuiltinPresetMeta(activePreset).samplingMode;
    }
    return 'smooth';
  }, [activeMinecraftBlock, inputTab, activePreset]);

  const effectiveSamplingMode: SamplingMode = samplingModeOverride ?? autoSamplingMode;

  const activePresetIsEquirectangular =
    inputTab === 'presets' && getBuiltinPresetMeta(activePreset).kind === 'equirectangular';

  const printLayout = useMemo(
    () => computePrintLayout(paperFormat, marginMm, includeFooterInstructions),
    [paperFormat, marginMm, includeFooterInstructions],
  );

  const sheetPrintTitle = useMemo(() => {
    if (activeMinecraftBlock) return `PhotoBomb3D · ${activeMinecraftBlock.name}`;
    if (inputTab === 'presets') {
      return `PhotoBomb3D · ${getBuiltinPresetMeta(activePreset).label}`;
    }
    if (uploadedLabel) return `PhotoBomb3D · ${uploadedLabel}`;
    return 'PhotoBomb3D';
  }, [activeMinecraftBlock, inputTab, activePreset, uploadedLabel]);

  // Memoized 6-face artwork after per-face transforms (shared by MiniCubeNet and baker)
  const transformedFacesForNet = useMemo<CubeTextureFaces | null>(() => {
    if (directSheetOverride) return null;

    if (inputTab === 'equirectangular' || activePresetIsEquirectangular) {
      return null;
    }

    const baseFaces =
      inputTab === 'cross' && crossNetRaw
        ? extractCrossNetFaces(crossNetRaw, {
            layout: crossLayout,
            insetPct: crossInsetPct,
            offsetX: crossOffsetX,
            offsetY: crossOffsetY,
            scale: crossScale,
            interpolation: 'bilinear',
          })
        : rawFaces;

    // Fast path: untouched face framing needs no per-face resampling or 256px downscale.
    if (areFaceTransformsDefault(faceTransforms)) {
      return baseFaces;
    }

    const transformed = {} as CubeTextureFaces;
    for (const f of CUBE_FACE_IDS) {
      transformed[f] = applyFaceTransform(
        baseFaces[f],
        faceTransforms[f],
        256,
        effectiveSamplingMode,
      );
    }
    return transformed;
  }, [
    directSheetOverride,
    inputTab,
    activePresetIsEquirectangular,
    crossNetRaw,
    crossLayout,
    crossInsetPct,
    crossOffsetX,
    crossOffsetY,
    crossScale,
    rawFaces,
    faceTransforms,
    effectiveSamplingMode,
  ]);

  // Build active TargetTextureSource from current input mode
  const activeSource = useMemo<TargetTextureSource | null>(() => {
    if (directSheetOverride) return null;

    if (inputTab === 'equirectangular' || activePresetIsEquirectangular) {
      if (!panoRaw) return null;
      return {
        mode: 'equirectangular',
        panorama: panoRaw,
        rotation: panoRot,
        samplingMode: effectiveSamplingMode,
      };
    }

    if (!transformedFacesForNet) return null;
    return {
      mode: 'cube',
      faces: transformedFacesForNet,
      blowholeFace,
      poleRollDeg,
      samplingMode: effectiveSamplingMode,
    };
  }, [
    directSheetOverride,
    inputTab,
    activePresetIsEquirectangular,
    panoRaw,
    panoRot,
    transformedFacesForNet,
    blowholeFace,
    poleRollDeg,
    effectiveSamplingMode,
  ]);

  // Deterministic cache key for repeat preview bakes of curated presets.
  // Only matches untouched preset inputs at identical bake settings.
  const presetBakeCacheKey = useMemo<string | null>(() => {
    if (
      inputTab !== 'presets' ||
      activeMinecraftBlock !== null ||
      directSheetOverride !== null ||
      !activeSource
    ) {
      return null;
    }
    const meta = getBuiltinPresetMeta(activePreset);
    if (meta.kind === 'equirectangular') {
      if (activePreset === 'graticule_globe') return null;
      const planetId = parsePlanetPresetId(activePreset);
      if (!planetId) return null;
      const defaultRotation = getPlanetPresetMeta(planetId).defaultRotation;
      if (
        panoRot.yawDeg !== defaultRotation.yawDeg ||
        panoRot.pitchDeg !== defaultRotation.pitchDeg ||
        panoRot.rollDeg !== defaultRotation.rollDeg
      ) {
        return null;
      }
    } else if (!areFaceTransformsDefault(faceTransforms)) {
      return null;
    }

    return [
      'v=4',
      `preset=${activePreset}`,
      `res=${previewBakeResolution}`,
      `sheet=${printLayout.sheetMm.toFixed(4)}`,
      `bleed=${bleedMm}`,
      `ss=${previewSupersample}`,
      `bh=${blowholeFace}`,
      `roll=${poleRollDeg}`,
      `pano=${panoRot.yawDeg},${panoRot.pitchDeg},${panoRot.rollDeg}`,
      `sample=${effectiveSamplingMode}`,
      'fast=1',
    ].join('&');
  }, [
    inputTab,
    activePreset,
    activeMinecraftBlock,
    directSheetOverride,
    activeSource,
    faceTransforms,
    previewBakeResolution,
    printLayout.sheetMm,
    bleedMm,
    previewSupersample,
    blowholeFace,
    poleRollDeg,
    panoRot,
    effectiveSamplingMode,
  ]);

  const slotAssignments = useMemo(() => {
    if (!activeSource || activeSource.mode !== 'cube') return undefined;
    return describePaperPlacement(blowholeFace, poleRollDeg);
  }, [activeSource, blowholeFace, poleRollDeg]);

  const primaryFrontTargetFace = frontFace;

  // Preset loader — await async images before flipping activePreset so React batches cleanly
  const resetFaceTransforms = useCallback(
    () =>
      setFaceTransforms({
        top: { ...DEFAULT_FACE_TRANSFORM },
        bottom: { ...DEFAULT_FACE_TRANSFORM },
        front: { ...DEFAULT_FACE_TRANSFORM },
        back: { ...DEFAULT_FACE_TRANSFORM },
        left: { ...DEFAULT_FACE_TRANSFORM },
        right: { ...DEFAULT_FACE_TRANSFORM },
      }),
    [],
  );

  const applySeamlessFrontOrientation = useCallback(() => {
    const seamless = findOrientationForSlotTarget('front', 'right');
    setBlowholeFace(seamless.blowholeFace);
    setPoleRollDeg(seamless.poleRollDeg);
    setFrontFace('front');
    setKeepFrontSeamFree(true);
    setSelectedTargetFace('front');
    setSelectedPhysicalSlot(null);
  }, []);

  const clearGuidedState = useCallback(() => {
    setGuidedMapStep(null);
    setGuidedBlowholeFace(null);
    setHoveredGuidedTarget(null);
    guidedPrevFoldTRef.current = null;
  }, []);

  const selectPreset = useCallback(
    async (preset: PresetId) => {
      const seq = ++presetLoadSeqRef.current;
      cdnUpgradeSeqRef.current++;
      cancelFoldTween();
      setIsPlaying(false);
      cancelAssetLoading();
      setUploadedLabel(null);
      clearGuidedState();

      if (preset === 'minecraft_crafting_table') {
        setActiveMinecraftBlock(null);
        setSamplingModeOverride(null);
        setActivePreset(preset);
        setInputTab('presets');
        setDirectSheetOverride(null);
        setRawFaces(generateProceduralCraftingTableFaces(256));
        resetFaceTransforms();
        applySeamlessFrontOrientation();
        setCdnRefreshTick((t) => t + 1);
      } else if (preset === 'mario_question_block') {
        setActiveMinecraftBlock(null);
        setSamplingModeOverride(null);
        setActivePreset(preset);
        setInputTab('presets');
        setDirectSheetOverride(null);
        setRawFaces(generateMarioQuestionBlockFaces(256));
        resetFaceTransforms();
        applySeamlessFrontOrientation();
      } else if (preset === 'mario_brick_block') {
        setActiveMinecraftBlock(null);
        setSamplingModeOverride(null);
        setActivePreset(preset);
        setInputTab('presets');
        setDirectSheetOverride(null);
        setRawFaces(generateMarioBrickBlockFaces(256));
        resetFaceTransforms();
        applySeamlessFrontOrientation();
      } else if (preset === 'technoblade_head') {
        const token = beginAssetLoading("Loading Technoblade's Head...");
        await yieldForPaintFrame();
        try {
          const faces = await loadTechnobladeHeadFaces(256);
          if (seq !== presetLoadSeqRef.current) return;
          const bakeDone = waitForNextBakeComplete();
          setActiveMinecraftBlock(null);
          setSamplingModeOverride(null);
          setActivePreset(preset);
          setInputTab('presets');
          setDirectSheetOverride(null);
          setRawFaces(faces);
          resetFaceTransforms();
          applySeamlessFrontOrientation();
          await bakeDone;
          if (seq === presetLoadSeqRef.current) endAssetLoadingIfCurrent(token);
        } catch {
          if (seq === presetLoadSeqRef.current) endAssetLoadingIfCurrent(token);
        }
      } else if (preset === 'minecraft_grass_block') {
        setActiveMinecraftBlock(null);
        setSamplingModeOverride(null);
        setActivePreset(preset);
        setInputTab('presets');
        setDirectSheetOverride(null);
        setRawFaces(generateProceduralGrassCubeFaces(256));
        resetFaceTransforms();
        applySeamlessFrontOrientation();
        setCdnRefreshTick((t) => t + 1);
      } else if (preset === 'classic_d6_die') {
        setActiveMinecraftBlock(null);
        setSamplingModeOverride(null);
        setActivePreset(preset);
        setInputTab('presets');
        setDirectSheetOverride(null);
        setRawFaces(generateClassicD6DieFaces(256));
        resetFaceTransforms();
        applySeamlessFrontOrientation();
      } else if (preset === 'calibration') {
        setActiveMinecraftBlock(null);
        setSamplingModeOverride(null);
        setActivePreset(preset);
        setInputTab('presets');
        setDirectSheetOverride(null);
        setRawFaces(generateCalibrationCubeFaces(256));
        resetFaceTransforms();
        applySeamlessFrontOrientation();
      } else if (preset === 'graticule_globe') {
        setActiveMinecraftBlock(null);
        setSamplingModeOverride(null);
        setActivePreset(preset);
        setInputTab('presets');
        setDirectSheetOverride(null);
        setPanoRaw(generateGraticuleGlobePanorama(1024, 512));
        setPanoRot({ yawDeg: 0, pitchDeg: 0, rollDeg: 0 });
      } else if (preset === 'face_cube_trump') {
        const token = beginAssetLoading('Loading Face Cube...');
        await yieldForPaintFrame();
        try {
          const faces = await loadFaceCubeTrumpPresetFaces();
          if (seq !== presetLoadSeqRef.current) return;
          const bakeDone = waitForNextBakeComplete();
          setActiveMinecraftBlock(null);
          setSamplingModeOverride(null);
          setActivePreset(preset);
          setInputTab('presets');
          setDirectSheetOverride(null);
          setCrossNetRaw(null);
          setRawFaces(faces);
          resetFaceTransforms();
          applySeamlessFrontOrientation();
          await bakeDone;
          if (seq === presetLoadSeqRef.current) endAssetLoadingIfCurrent(token);
        } catch {
          if (seq === presetLoadSeqRef.current) endAssetLoadingIfCurrent(token);
        }
      } else if (preset === 'dayton_dodge') {
        const token = beginAssetLoading('Loading Dayton Cube...');
        await yieldForPaintFrame();
        try {
          const buf = await loadPresetImageAsset('presets/dayton-dodge-cube.webp');
          if (seq !== presetLoadSeqRef.current) return;
          const faces = extractCachedPresetCrossNetFaces('presets/dayton-dodge-cube.webp', buf);
          const bakeDone = waitForNextBakeComplete();
          setActiveMinecraftBlock(null);
          setSamplingModeOverride(null);
          setActivePreset(preset);
          setInputTab('presets');
          setDirectSheetOverride(null);
          setCrossNetRaw(buf);
          setRawFaces(faces);
          resetFaceTransforms();
          applySeamlessFrontOrientation();
          await bakeDone;
          if (seq === presetLoadSeqRef.current) endAssetLoadingIfCurrent(token);
        } catch {
          if (seq === presetLoadSeqRef.current) endAssetLoadingIfCurrent(token);
        }
      } else if (preset === 'ref_luhman16b') {
        const sheet = await loadPresetImageAsset('references/luhman16b_1024.png');
        if (seq !== presetLoadSeqRef.current) return;
        setActiveMinecraftBlock(null);
        setSamplingModeOverride(null);
        setActivePreset(preset);
        setInputTab('presets');
        setDirectSheetOverride(sheet);
      } else if (preset === 'ref_minerboxes') {
        const sheet = await loadPresetImageAsset('references/minerboxes_1024.png');
        if (seq !== presetLoadSeqRef.current) return;
        setActiveMinecraftBlock(null);
        setSamplingModeOverride(null);
        setActivePreset(preset);
        setInputTab('presets');
        setDirectSheetOverride(sheet);
      } else {
        const planetId = parsePlanetPresetId(preset);
        if (planetId) {
          const planet = getPlanetPresetMeta(planetId);
          const token = beginAssetLoading(`Loading ${planet.label}...`);
          await yieldForPaintFrame();
          try {
            const loaded = await loadPlanetPanorama(planet, (path) =>
              loadPresetImageAsset(path),
            );
            if (seq !== presetLoadSeqRef.current) return;
            const bakeDone = waitForNextBakeComplete();
            setActiveMinecraftBlock(null);
            setSamplingModeOverride(null);
            setActivePreset(preset);
            setInputTab('presets');
            setDirectSheetOverride(null);
            setPanoRot(planet.defaultRotation);
            setPanoRaw(loaded.buffer);
            await bakeDone;
          } finally {
            if (seq === presetLoadSeqRef.current) endAssetLoadingIfCurrent(token);
          }
        }
      }
    },
    [
      applySeamlessFrontOrientation,
      beginAssetLoading,
      cancelAssetLoading,
      cancelFoldTween,
      clearGuidedState,
      endAssetLoadingIfCurrent,
      resetFaceTransforms,
      waitForNextBakeComplete,
    ],
  );

  // Guarded live CDN upgrade for instant Minecraft procedural presets (silently keeps procedural offline/404)
  useEffect(() => {
    if (
      inputTab !== 'presets' ||
      activeMinecraftBlock !== null ||
      (activePreset !== 'minecraft_crafting_table' && activePreset !== 'minecraft_grass_block')
    ) {
      return;
    }

    let cancelled = false;
    const seq = ++cdnUpgradeSeqRef.current;
    const targetPreset = activePreset;
    const blockId =
      targetPreset === 'minecraft_crafting_table'
        ? 'crafting_table'
        : minecraftVersion === '1.21.4'
          ? 'grass_block'
          : 'grass_normal';
    const label = targetPreset === 'minecraft_crafting_table' ? 'Crafting Table' : 'Grass Block';
    const token = beginAssetLoading(`Loading ${label}...`);

    loadMinecraftBlockFaces(blockId, minecraftVersion, 256)
      .then((faces) => {
        if (cancelled || seq !== cdnUpgradeSeqRef.current) return;
        const cur = latestCdnGuardRef.current;
        if (
          cur.inputTab !== 'presets' ||
          cur.activePreset !== targetPreset ||
          cur.activeMinecraftBlock !== null ||
          cur.directSheetOverride !== null
        ) {
          endAssetLoadingIfCurrent(token);
          return;
        }
        const bakeDone = waitForNextBakeComplete();
        setRawFaces(faces);
        void bakeDone.then(() => {
          if (!cancelled && seq === cdnUpgradeSeqRef.current) {
            endAssetLoadingIfCurrent(token);
          }
        });
      })
      .catch(() => {
        // Silently retain instant procedural pixel art when offline or CDN unreachable
        if (!cancelled && seq === cdnUpgradeSeqRef.current) {
          endAssetLoadingIfCurrent(token);
        }
      });

    return () => {
      cancelled = true;
      endAssetLoadingIfCurrent(token);
    };
  }, [
    beginAssetLoading,
    endAssetLoadingIfCurrent,
    inputTab,
    activePreset,
    activeMinecraftBlock,
    minecraftVersion,
    cdnRefreshTick,
    waitForNextBakeComplete,
  ]);

  // Warm the persistent asset cache for the featured blocks during browser idle time,
  // only after the initial frame has rendered.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;
    let timeoutId: number | null = null;
    let idleId: number | null = null;
    const runWarm = () => {
      if (cancelled || hasWarmedFeaturedRef.current) return;
      hasWarmedFeaturedRef.current = true;
      void warmFeaturedMinecraftAssets('1.21.4');
    };
    const raf = requestAnimationFrame(() => {
      if (cancelled) return;
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(runWarm, { timeout: 2500 });
      } else {
        timeoutId = window.setTimeout(runWarm, 900);
      }
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
    };
  }, []);

  // Run Web Worker bake whenever activeSource or bake settings change
  useEffect(() => {
    if (directSheetOverride) {
      const folded = renderForwardCubeFaces(directSheetOverride, 128);
      const audit = auditExteriorVisibility(64, false);
      setAuditReport(audit);
      setBakeResult({
        sheet: directSheetOverride,
        visibleMask: new Uint8Array(directSheetOverride.width * directSheetOverride.height).fill(1),
        audit,
        bleedPx: 0,
        elapsedMs: 0,
      });
      setReferenceFacesForCompare(folded.faces);
      setAlignedFacesForCompare(folded.faces);
      setVerificationReport(null);
      setDiffHeatmapFaces(null);
      setBakeCount((c) => c + 1);
      resolveBakeWaiters();
      return;
    }

    if (!activeSource) return;

    const reqId = ++bakeReqIdRef.current;
    setIsBaking(true);
    let cancelled = false;

    const scheduleIntroFold = () => {
      if (introPlayedRef.current) return;
      introPlayedRef.current = true;
      // Wait two frames after the bake lands so the textured flat sheet paints once
      // before the eased fold-to-cube intro tween begins.
      foldTweenRafRef.current = requestAnimationFrame(() => {
        foldTweenRafRef.current = requestAnimationFrame(() => {
          foldTweenRafRef.current = null;
          if (cancelled || reqId !== bakeReqIdRef.current) return;
          if (foldTRef.current > 0.05) return;
          animateFoldTo(5, 1500);
        });
      });
    };

    const handleComplete = (res: BakeResult) => {
      if (cancelled || reqId !== bakeReqIdRef.current) return;
      setBakeResult(res);
      setAuditReport(res.audit);
      setIsBaking(false);
      scheduleIntroFold();

      // Compute expected 6 cube faces + forward-folded verification metrics
      // fastSampling matches the preview preview/bake pipeline (bilinear smooth, nearest pixel)
      // so main-thread telemetry uses the same scalar sampler with zero per-pixel allocations.
      const simFolded = renderForwardCubeFaces(res.sheet, 128);
      const expectedFaces = {} as CubeTextureFaces;
      const expectedSampler = compileTargetSampler(activeSource, { interpolation: 'fast' });
      const sampleOut = new Float64Array(4);
      for (const face of CUBE_FACE_IDS) {
        const data = new Uint8ClampedArray(128 * 128 * 4);
        for (let r = 0; r < 128; r++) {
          const fv = 1 - (r + 0.5) / 128;
          for (let c = 0; c < 128; c++) {
            const fu = (c + 0.5) / 128;
            const p = cubeFaceUVTo3DPoint(face, fu, fv);
            expectedSampler.sampleInto(p.x, p.y, p.z, sampleOut, null);
            const idx = (r * 128 + c) * 4;
            data[idx] = Math.round(sampleOut[0]!);
            data[idx + 1] = Math.round(sampleOut[1]!);
            data[idx + 2] = Math.round(sampleOut[2]!);
            data[idx + 3] = Math.round(sampleOut[3]!);
          }
        }
        expectedFaces[face] = { width: 128, height: 128, data };
      }
      setAlignedFacesForCompare(expectedFaces);
      if (activeSource.mode === 'cube') {
        const nativeFaces = {} as CubeTextureFaces;
        const nativeSource: TargetTextureSource = {
          mode: 'cube',
          faces: activeSource.faces,
          blowholeFace: 'bottom',
          poleRollDeg: 0,
          samplingMode: activeSource.samplingMode,
        };
        const nativeSampler = compileTargetSampler(nativeSource, { interpolation: 'fast' });
        for (const face of CUBE_FACE_IDS) {
          const data = new Uint8ClampedArray(128 * 128 * 4);
          for (let r = 0; r < 128; r++) {
            const fv = 1 - (r + 0.5) / 128;
            for (let c = 0; c < 128; c++) {
              const fu = (c + 0.5) / 128;
              const p = cubeFaceUVTo3DPoint(face, fu, fv);
              nativeSampler.sampleInto(p.x, p.y, p.z, sampleOut, face);
              const idx = (r * 128 + c) * 4;
              data[idx] = Math.round(sampleOut[0]!);
              data[idx + 1] = Math.round(sampleOut[1]!);
              data[idx + 2] = Math.round(sampleOut[2]!);
              data[idx + 3] = Math.round(sampleOut[3]!);
            }
          }
          nativeFaces[face] = { width: 128, height: 128, data };
        }
        setReferenceFacesForCompare(nativeFaces);
      } else {
        setReferenceFacesForCompare(expectedFaces);
      }
      const report = evaluateRoundTripFaces(expectedFaces, simFolded.faces);
      setVerificationReport(report);
      setDiffHeatmapFaces(buildDiffHeatmapFaces(expectedFaces, simFolded.faces));
      setBakeCount((c) => c + 1);
      resolveBakeWaiters();
    };

    const runBake = async () => {
      if (presetBakeCacheKey) {
        const cached = await readCachedPresetBake(presetBakeCacheKey);
        if (cancelled || reqId !== bakeReqIdRef.current) return;
        if (cached) {
          handleComplete(cached);
          return;
        }
      }
      if (cancelled || reqId !== bakeReqIdRef.current) return;

      if (typeof Worker !== 'undefined') {
        if (!workerRef.current) {
          workerRef.current = new Worker(new URL('./baker/bakeWorker.ts', import.meta.url), {
            type: 'module',
          });
        }
        const w = workerRef.current;
        w.onmessage = (ev: MessageEvent<BakeWorkerResponse>) => {
          if (cancelled || ev.data.id !== reqId || reqId !== bakeReqIdRef.current) return;
          const res = ev.data.result;
          if (presetBakeCacheKey) {
            void writeCachedPresetBake(presetBakeCacheKey, res);
          }
          handleComplete(res);
        };
        const req: BakeWorkerRequest = {
          id: reqId,
          source: activeSource,
          options: {
            resolution: previewBakeResolution,
            sheetSizeMm: printLayout.sheetMm,
            bleedMm,
            supersample: previewSupersample,
            fastSampling: true,
          },
        };
        w.postMessage(req);
      } else {
        const res = bakeWaterbombSheet(activeSource, {
          resolution: previewBakeResolution,
          sheetSizeMm: printLayout.sheetMm,
          bleedMm,
          supersample: previewSupersample,
          fastSampling: true,
        });
        if (presetBakeCacheKey) {
          void writeCachedPresetBake(presetBakeCacheKey, res);
        }
        handleComplete(res);
      }
    };
    void runBake();

    return () => {
      cancelled = true;
    };
  }, [
    activeSource,
    directSheetOverride,
    previewBakeResolution,
    printLayout.sheetMm,
    bleedMm,
    previewSupersample,
    presetBakeCacheKey,
    animateFoldTo,
    resolveBakeWaiters,
  ]);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  // Playback animation loop for t in [0, 5]
  useEffect(() => {
    if (!isPlaying) return;
    cancelFoldTween();
    let prev = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const dt = (now - prev) / 1000;
      prev = now;
      setFoldT((cur) => {
        const next = cur + dt * 0.75;
        if (next >= 5) {
          foldTRef.current = 5;
          setIsPlaying(false);
          return 5;
        }
        foldTRef.current = next;
        return next;
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, cancelFoldTween]);

  const startGuidedMapping = useCallback(() => {
    if (!transformedFacesForNet) return;
    setIsPlaying(false);
    cancelFoldTween();
    if (guidedMapStep === null) {
      guidedPrevFoldTRef.current = foldT;
    }
    setViewportMode('simulator');
    setFoldTImmediate(5);
    setGuidedMapStep('blowhole');
    setGuidedBlowholeFace(null);
    setHoveredGuidedTarget(null);
  }, [transformedFacesForNet, guidedMapStep, foldT]);

  const cancelGuidedMapping = useCallback(() => {
    setGuidedMapStep(null);
    setGuidedBlowholeFace(null);
    setHoveredGuidedTarget(null);
    if (guidedPrevFoldTRef.current !== null) {
      setFoldTImmediate(guidedPrevFoldTRef.current);
      guidedPrevFoldTRef.current = null;
    }
  }, [setFoldTImmediate]);

  useEffect(() => {
    if (guidedMapStep === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelGuidedMapping();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [guidedMapStep, cancelGuidedMapping]);

  const confirmGuidedFront = useCallback(
    (clickedTarget: CubeFaceId) => {
      if (!guidedBlowholeFace || !isAdjacentFace(guidedBlowholeFace, clickedTarget)) return;
      const next = findOrientationForBlowholeAndFront(guidedBlowholeFace, clickedTarget);
      setFrontFace(clickedTarget);
      setBlowholeFace(next.blowholeFace);
      setPoleRollDeg(next.poleRollDeg);
      setKeepFrontSeamFree(
        syncKeepFrontSeamFree(next.blowholeFace, next.poleRollDeg, clickedTarget),
      );
      setSelectedTargetFace(clickedTarget);
      setSelectedPhysicalSlot('right');
      clearGuidedState();
    },
    [guidedBlowholeFace, clearGuidedState],
  );

  // Expose Playwright E2E test hooks
  useEffect(() => {
    const api = {
      selectPreset,
      setFoldT,
      setInflationMode,
      setViewportMode,
      setExplodeLayers,
      setShowUvOverlay,
      setShowCreases3D,
      setShowSeamMap,
      setBlowholeFace: (face: CubeFaceId) => {
        setBlowholeFace(face);
        setKeepFrontSeamFree(syncKeepFrontSeamFree(face, poleRollDeg, frontFace));
      },
      setPoleRollDeg: (roll: PoleRollDeg) => {
        setPoleRollDeg(roll);
        setKeepFrontSeamFree(syncKeepFrontSeamFree(blowholeFace, roll, frontFace));
      },
      stepOrientation: (move: CubeOrientationStep) => {
        const next = stepCubeOrientation(blowholeFace, poleRollDeg, move);
        setBlowholeFace(next.blowholeFace);
        setPoleRollDeg(next.poleRollDeg);
        setKeepFrontSeamFree(syncKeepFrontSeamFree(next.blowholeFace, next.poleRollDeg, frontFace));
      },
      startGuidedMapping,
      cancelGuidedMapping,
      setCameraSpherical: (azimDeg: number, elevDeg: number, radius = 0.72) => {
        viewerCtrlRef.current?.setCameraSpherical(azimDeg, elevDeg, radius);
      },
      resetCamera: () => {
        viewerCtrlRef.current?.resetCamera();
      },
      setXrayMode,
      setShowDiffHeatmap,
      setSyncCompareCameras,
      setSelectedTargetFace,
      setSelectedPhysicalSlot,
      openMinecraftModal: () => setShowMinecraftModal(true),
      captureWebGLFaces: (faceSize = 128) => {
        if (!viewerCtrlRef.current) throw new Error('Viewer controller not ready');
        return viewerCtrlRef.current.captureOrthographicFacesWebGL(faceSize);
      },
      getState: () => ({
        foldT,
        isBaking,
        bakeCount,
        auditReport,
        verificationReport,
        hasBake: !!bakeResult,
        inflationMode,
        showSeamMap,
        blowholeFace,
        poleRollDeg,
        frontFace,
        keepFrontSeamFree,
        selectedTargetFace,
        selectedPhysicalSlot,
        syncCompareCameras,
        guidedMapStep,
        guidedBlowholeFace,
        activePreset,
        activeMinecraftBlock,
        samplingMode: effectiveSamplingMode,
        panoRot,
        panoResolution: panoRaw ? `${panoRaw.width}x${panoRaw.height}` : null,
      }),
    };
    (window as unknown as Record<string, unknown>).__waterbombTestHooks = api;
  }, [
    selectPreset,
    foldT,
    isBaking,
    bakeCount,
    auditReport,
    verificationReport,
    bakeResult,
    inflationMode,
    showSeamMap,
    blowholeFace,
    poleRollDeg,
    frontFace,
    keepFrontSeamFree,
    selectedTargetFace,
    selectedPhysicalSlot,
    syncCompareCameras,
    guidedMapStep,
    guidedBlowholeFace,
    activePreset,
    activeMinecraftBlock,
    effectiveSamplingMode,
    panoRot,
    panoRaw,
    startGuidedMapping,
    cancelGuidedMapping,
  ]);

  // Two-way interactive face <-> paper-slot pairing & per-face art rotation
  const activeSlotForSelectedTarget = useMemo(() => {
    if (!slotAssignments || !selectedTargetFace) return null;
    return slotAssignments.find((s) => s.targetFace === selectedTargetFace) ?? null;
  }, [slotAssignments, selectedTargetFace]);

  // Ease the camera from wide flat-sheet framing (t=0) through triangle base (t=1)
  // and diamond (t=2) to normal cube framing (t>=3) so every intro fold stage fits
  // fully inside the viewport instead of starting cropped.
  const effectiveFramingZoom = useMemo(() => {
    const baseZoom = isMobileViewport ? 0.93 : 1;
    if (viewportMode !== 'simulator' || guidedMapStep !== null) return baseZoom;
    const smooth = (x: number) => {
      const c = Math.max(0, Math.min(1, x));
      return c * c * (3 - 2 * c);
    };
    let factor: number;
    if (foldT <= 1) factor = 0.42;
    else if (foldT <= 2) factor = 0.42 + 0.38 * smooth(foldT - 1);
    else if (foldT <= 3) factor = 0.8 + 0.1 * smooth(foldT - 2);
    else if (foldT <= 4) factor = 0.9 + 0.04 * smooth(foldT - 3);
    else factor = 0.94 + 0.06 * smooth(foldT - 4);
    return baseZoom * factor;
  }, [isMobileViewport, viewportMode, guidedMapStep, foldT]);

  const highlightedPhysicalSlot = useMemo(() => {
    if (selectedPhysicalSlot) return selectedPhysicalSlot;
    return activeSlotForSelectedTarget?.physicalSlot ?? null;
  }, [selectedPhysicalSlot, activeSlotForSelectedTarget]);

  const targetToCurrentSlot = useMemo(() => {
    const map = {} as Record<CubeFaceId, CubeFaceId>;
    for (const f of CUBE_FACE_IDS) {
      map[f] = slotAssignments?.find((s) => s.targetFace === f)?.physicalSlot ?? f;
    }
    return map;
  }, [slotAssignments]);

  const currentSlotToTarget = useMemo(() => {
    const map = {} as Record<CubeFaceId, CubeFaceId>;
    for (const s of CUBE_FACE_IDS) {
      map[s] = slotAssignments?.find((a) => a.physicalSlot === s)?.targetFace ?? s;
    }
    return map;
  }, [slotAssignments]);

  const guidedEligibleTargets = useMemo<ReadonlySet<CubeFaceId> | null>(() => {
    if (guidedMapStep !== 'front' || !guidedBlowholeFace) return null;
    return new Set(CUBE_FACE_IDS.filter((f) => isAdjacentFace(guidedBlowholeFace, f)));
  }, [guidedMapStep, guidedBlowholeFace]);

  const guidedCandidateSlots = useMemo<ReadonlySet<CubeFaceId> | null>(() => {
    if (!guidedEligibleTargets) return null;
    return new Set(Array.from(guidedEligibleTargets, (tf) => targetToCurrentSlot[tf]));
  }, [guidedEligibleTargets, targetToCurrentSlot]);

  const guidedPreviewData = useMemo<{
    netSlotAssignments?: readonly PhysicalSlotAssignment[];
    scenePlacements: Partial<Record<CubeFaceId, GuidedPreviewRole>> | null;
    previewFrontTarget: CubeFaceId | null;
  }>(() => {
    if (
      guidedMapStep !== 'front' ||
      !guidedBlowholeFace ||
      !hoveredGuidedTarget ||
      !guidedEligibleTargets?.has(hoveredGuidedTarget)
    ) {
      return { netSlotAssignments: undefined, scenePlacements: null, previewFrontTarget: null };
    }
    const orient = findOrientationForBlowholeAndFront(guidedBlowholeFace, hoveredGuidedTarget);
    const slots = describePaperPlacement(orient.blowholeFace, orient.poleRollDeg);
    const scenePlacements: Partial<Record<CubeFaceId, GuidedPreviewRole>> = {};
    for (const item of slots) {
      const curSlot = targetToCurrentSlot[item.targetFace];
      if (item.seamType === 'blowhole') {
        scenePlacements[curSlot] = 'blowhole';
      } else if (item.targetFace === hoveredGuidedTarget) {
        scenePlacements[curSlot] = 'front';
      } else if (item.seamType === 'seamless') {
        scenePlacements[curSlot] = 'clean';
      } else {
        scenePlacements[curSlot] = 'pocket';
      }
    }
    return {
      netSlotAssignments: slots,
      scenePlacements,
      previewFrontTarget: hoveredGuidedTarget,
    };
  }, [
    guidedMapStep,
    guidedBlowholeFace,
    hoveredGuidedTarget,
    guidedEligibleTargets,
    targetToCurrentSlot,
  ]);

  const handleSetFrontFace = useCallback(
    (target: CubeFaceId) => {
      const slot = keepFrontSeamFree ? 'right' : 'front';
      const next = findOrientationForSlotTarget(target, slot);
      setFrontFace(target);
      setBlowholeFace(next.blowholeFace);
      setPoleRollDeg(next.poleRollDeg);
      setKeepFrontSeamFree(syncKeepFrontSeamFree(next.blowholeFace, next.poleRollDeg, target));
      setSelectedTargetFace(target);
      setSelectedPhysicalSlot(slot);
    },
    [keepFrontSeamFree],
  );

  const applyBlowholePlacement = useCallback(
    (targetBlowhole: CubeFaceId) => {
      const fallbackOrder: readonly CubeFaceId[] = [
        'front',
        'right',
        'top',
        'left',
        'back',
        'bottom',
      ];
      if (keepFrontSeamFree) {
        const desiredFront = isAdjacentFace(targetBlowhole, frontFace)
          ? frontFace
          : (fallbackOrder.find((f) => isAdjacentFace(targetBlowhole, f)) ?? 'front');
        const next = findOrientationForBlowholeAndFront(targetBlowhole, desiredFront);
        setFrontFace(desiredFront);
        setBlowholeFace(next.blowholeFace);
        setPoleRollDeg(next.poleRollDeg);
        setKeepFrontSeamFree(
          syncKeepFrontSeamFree(next.blowholeFace, next.poleRollDeg, desiredFront),
        );
        setSelectedPhysicalSlot(null);
        return;
      }

      const nextFront =
        targetBlowhole === frontFace
          ? (fallbackOrder.find((f) => isAdjacentFace(targetBlowhole, f)) ?? 'front')
          : frontFace;
      let resolved: { blowholeFace: CubeFaceId; poleRollDeg: PoleRollDeg } | null = null;
      if (isAdjacentFace(targetBlowhole, nextFront)) {
        for (const r of [0, 90, 180, 270] as const satisfies readonly PoleRollDeg[]) {
          const hit = describePaperPlacement(targetBlowhole, r).find(
            (s) => s.physicalSlot === 'front',
          );
          if (hit?.targetFace === nextFront) {
            resolved = { blowholeFace: targetBlowhole, poleRollDeg: r };
            break;
          }
        }
      }
      const next = resolved ?? findOrientationForSlotTarget(targetBlowhole, 'bottom');
      setFrontFace(nextFront);
      setBlowholeFace(next.blowholeFace);
      setPoleRollDeg(next.poleRollDeg);
      setKeepFrontSeamFree(syncKeepFrontSeamFree(next.blowholeFace, next.poleRollDeg, nextFront));
      setSelectedPhysicalSlot(null);
    },
    [keepFrontSeamFree, frontFace],
  );

  const handleSelectTargetFaceFromUi = useCallback(
    (face: CubeFaceId) => {
      if (guidedMapStep === 'blowhole') {
        setGuidedBlowholeFace(face);
        setGuidedMapStep('front');
        setHoveredGuidedTarget(null);
        return;
      }
      if (guidedMapStep === 'front') {
        confirmGuidedFront(face);
        return;
      }
      setSelectedTargetFace(face);
      const mappedSlot = slotAssignments?.find((s) => s.targetFace === face)?.physicalSlot ?? null;
      setSelectedPhysicalSlot(mappedSlot);
      setLastPickedPane(null);
    },
    [guidedMapStep, confirmGuidedFront, slotAssignments],
  );

  const handleSelectTargetFace = useCallback(
    (face: CubeFaceId) => {
      if (
        viewportMode === 'compare' &&
        lastPickedPane === 'right' &&
        selectedPhysicalSlot &&
        activeSource?.mode === 'cube'
      ) {
        const next = findOrientationForSlotTarget(face, selectedPhysicalSlot);
        const nextFront =
          selectedPhysicalSlot === 'right' || selectedPhysicalSlot === 'front' ? face : frontFace;
        setFrontFace(nextFront);
        setBlowholeFace(next.blowholeFace);
        setPoleRollDeg(next.poleRollDeg);
        setKeepFrontSeamFree(syncKeepFrontSeamFree(next.blowholeFace, next.poleRollDeg, nextFront));
        setSelectedTargetFace(face);
        setLastPickedPane(null);
        return;
      }
      setSelectedTargetFace(face);
      const mappedSlot = slotAssignments?.find((s) => s.targetFace === face)?.physicalSlot ?? null;
      setSelectedPhysicalSlot(mappedSlot);
      setLastPickedPane(viewportMode === 'compare' ? 'left' : null);
    },
    [viewportMode, lastPickedPane, selectedPhysicalSlot, activeSource, slotAssignments, frontFace],
  );

  const handleSelectPhysicalSlot = useCallback(
    (slot: CubeFaceId) => {
      if (guidedMapStep === 'blowhole') {
        const target = currentSlotToTarget[slot];
        setGuidedBlowholeFace(target);
        setGuidedMapStep('front');
        setHoveredGuidedTarget(null);
        return;
      }
      if (guidedMapStep === 'front') {
        const target = currentSlotToTarget[slot];
        confirmGuidedFront(target);
        return;
      }
      if (
        viewportMode === 'compare' &&
        lastPickedPane === 'left' &&
        selectedTargetFace &&
        activeSource?.mode === 'cube'
      ) {
        const next = findOrientationForSlotTarget(selectedTargetFace, slot);
        const nextFront = slot === 'right' || slot === 'front' ? selectedTargetFace : frontFace;
        setFrontFace(nextFront);
        setBlowholeFace(next.blowholeFace);
        setPoleRollDeg(next.poleRollDeg);
        setKeepFrontSeamFree(syncKeepFrontSeamFree(next.blowholeFace, next.poleRollDeg, nextFront));
        setSelectedPhysicalSlot(slot);
        setLastPickedPane(null);
        return;
      }
      setSelectedPhysicalSlot(slot);
      const occupant = slotAssignments?.find((s) => s.physicalSlot === slot)?.targetFace ?? null;
      if (occupant) setSelectedTargetFace(occupant);
      setLastPickedPane(viewportMode === 'compare' ? 'right' : null);
    },
    [
      guidedMapStep,
      currentSlotToTarget,
      confirmGuidedFront,
      viewportMode,
      lastPickedPane,
      selectedTargetFace,
      activeSource,
      slotAssignments,
      frontFace,
    ],
  );

  const handleRotateSelectedArt90 = useCallback(() => {
    const faceToSpin = selectedTargetFace ?? 'front';
    setFaceTransforms((prev) => ({
      ...prev,
      [faceToSpin]: {
        ...prev[faceToSpin],
        rotateDeg: (((prev[faceToSpin].rotateDeg + 90) % 360) as 0 | 90 | 180 | 270),
      },
    }));
  }, [selectedTargetFace]);

  const handleCycleCubeInSlot90 = useCallback(() => {
    if (!slotAssignments) return;
    const target = selectedTargetFace ?? frontFace;
    const slot =
      slotAssignments.find((s) => s.targetFace === target)?.physicalSlot ??
      selectedPhysicalSlot ??
      'right';
    const next = cycleOrientationForSlotTarget(target, slot, blowholeFace, poleRollDeg);
    setBlowholeFace(next.blowholeFace);
    setPoleRollDeg(next.poleRollDeg);
    setKeepFrontSeamFree(syncKeepFrontSeamFree(next.blowholeFace, next.poleRollDeg, frontFace));
    setSelectedTargetFace(target);
    setSelectedPhysicalSlot(slot);
  }, [
    slotAssignments,
    selectedTargetFace,
    selectedPhysicalSlot,
    frontFace,
    blowholeFace,
    poleRollDeg,
  ]);

  const bakeInBackgroundWorker = useCallback(
    (
      source: TargetTextureSource,
      options: {
        resolution: number;
        sheetSizeMm: number;
        bleedMm: number;
        supersample: 1 | 2;
        fastSampling?: boolean;
      },
    ) =>
      new Promise<BakeResult>((resolve, reject) => {
        if (typeof Worker === 'undefined') {
          resolve(bakeWaterbombSheet(source, options));
          return;
        }
        const worker = new Worker(new URL('./baker/bakeWorker.ts', import.meta.url), {
          type: 'module',
        });
        worker.onmessage = (ev: MessageEvent<BakeWorkerResponse>) => {
          worker.terminate();
          resolve(ev.data.result);
        };
        worker.onerror = (err) => {
          worker.terminate();
          reject(new Error(err.message || 'Export worker failed'));
        };
        const req: BakeWorkerRequest = { id: Date.now(), source, options };
        worker.postMessage(req);
      }),
    [],
  );

  // High-DPI Print Export handlers
  const showExportFeedback = useCallback((kind: 'saved' | 'error', message: string) => {
    if (exportToastTimerRef.current !== null) {
      window.clearTimeout(exportToastTimerRef.current);
    }
    setExportStatus(kind);
    setExportToast({ kind, message });
    exportToastTimerRef.current = window.setTimeout(() => {
      setExportStatus('idle');
      setExportToast(null);
      exportToastTimerRef.current = null;
    }, kind === 'saved' ? 2200 : 4500);
  }, []);

  const bakeAtExportResolution = useCallback(
    async (targetPx: number): Promise<RgbaBuffer> => {
      if (directSheetOverride) return directSheetOverride;
      if (!activeSource) throw new Error('No texture source loaded');
      const res = await bakeInBackgroundWorker(activeSource, {
        resolution: targetPx,
        sheetSizeMm: printLayout.sheetMm,
        bleedMm,
        supersample: 1,
      });
      return res.sheet;
    },
    [directSheetOverride, activeSource, printLayout.sheetMm, bleedMm, bakeInBackgroundWorker],
  );

  const handleExportPdf = useCallback(
    async (overrideSource?: TargetTextureSource, overrideTitle?: string, filename?: string) => {
      if (exportToastTimerRef.current !== null) {
        window.clearTimeout(exportToastTimerRef.current);
        exportToastTimerRef.current = null;
      }
      setExportStatus('idle');
      setExportToast(null);
      setIsExporting(true);
      try {
        // Yield a browser paint frame so the loading spinner renders cleanly before Worker/encoding work.
        await new Promise<void>((resolve) => {
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => setTimeout(resolve, 0));
          } else {
            setTimeout(resolve, 0);
          }
        });

        const mode: SamplingMode = overrideSource ? 'smooth' : effectiveSamplingMode;
        const rawTargetPx = Math.min(4096, Math.round(printLayout.sheetIn * dpi));
        const targetPx =
          mode === 'pixel'
            ? Math.min(4096, Math.max(1024, Math.round(rawTargetPx / 64) * 64))
            : rawTargetPx;

        const sheet = overrideSource
          ? (
              await bakeInBackgroundWorker(overrideSource, {
                resolution: Math.min(2048, targetPx),
                sheetSizeMm: printLayout.sheetMm,
                bleedMm,
                supersample: 1,
              })
            ).sheet
          : await bakeAtExportResolution(targetPx);

        const imageBytes = await encodeRgbaToRasterBytes(
          sheet,
          mode === 'pixel' ? 'image/png' : 'image/jpeg',
          mode === 'pixel' ? undefined : 0.85,
          mode,
        );
        const { pdfBytes } = await generateWaterbombPdf(imageBytes, {
          paper: paperFormat,
          dpi,
          marginMm,
          creaseStyle: overrideSource ? 'full' : creaseStyle,
          creaseOpacity,
          includeDuplexBackGuide,
          includeFooterInstructions,
          title: overrideTitle ?? sheetPrintTitle,
        });
        const outcome = await exportOrShareBlob(
          new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }),
          filename ?? `photobomb3d-${paperFormat}-${dpi}dpi.pdf`,
          overrideTitle ?? 'PhotoBomb3D Print Sheet',
        );
        if (outcome === 'downloaded' || outcome === 'shared') {
          const kb = Math.round(pdfBytes.byteLength / 1024);
          showExportFeedback(
            'saved',
            outcome === 'shared' ? `PDF ready (${kb} KB)` : `Saved PDF (${kb} KB)`,
          );
        }
      } catch (err: unknown) {
        showExportFeedback(
          'error',
          err instanceof Error ? err.message : 'PDF export failed. Please try again.',
        );
      } finally {
        setIsExporting(false);
      }
    },
    [
      printLayout.sheetIn,
      printLayout.sheetMm,
      dpi,
      bleedMm,
      bakeInBackgroundWorker,
      bakeAtExportResolution,
      effectiveSamplingMode,
      sheetPrintTitle,
      paperFormat,
      marginMm,
      creaseStyle,
      creaseOpacity,
      includeDuplexBackGuide,
      includeFooterInstructions,
      showExportFeedback,
    ],
  );

  const handlePrintCalibrationCube = useCallback(() => {
    const calFaces = generateCalibrationCubeFaces(256);
    void handleExportPdf(
      { mode: 'cube', faces: calFaces, blowholeFace: 'bottom', samplingMode: 'smooth' },
      'PhotoBomb3D Physical Calibration Cube — Reference Verification Sheet',
      `photobomb3d-calibration-cube-${paperFormat}.pdf`,
    );
  }, [handleExportPdf, paperFormat]);

  const handleCopyFaceCubePrompt = useCallback(async () => {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(FACE_CUBE_PROMPT);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = FACE_CUBE_PROMPT;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.top = '-9999px';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        textarea.setSelectionRange(0, textarea.value.length);
        copied = document.execCommand('copy');
        textarea.remove();
      } catch {
        copied = false;
      }
    }
    if (!copied) {
      showExportFeedback('error', 'Could not copy prompt. Please try again.');
      return;
    }
    setFaceCubePromptCopied(true);
    if (faceCubePromptCopiedTimerRef.current !== null) {
      window.clearTimeout(faceCubePromptCopiedTimerRef.current);
    }
    faceCubePromptCopiedTimerRef.current = window.setTimeout(() => {
      setFaceCubePromptCopied(false);
      faceCubePromptCopiedTimerRef.current = null;
    }, 2500);
  }, [showExportFeedback]);

  const handleExportImage = useCallback(
    async (mime: 'image/png' | 'image/jpeg') => {
      setIsExporting(true);
      try {
        const targetPx = Math.min(4096, Math.round(printLayout.sheetIn * dpi));
        const sheet = await bakeAtExportResolution(targetPx);
        const blob = await encodeRgbaToRasterBlob(sheet, mime, 0.96, effectiveSamplingMode);
        const ext = mime === 'image/png' ? 'png' : 'jpg';
        await exportOrShareBlob(
          blob,
          `photobomb3d-${sheet.width}px.${ext}`,
          'PhotoBomb3D Print Sheet',
        );
      } finally {
        setIsExporting(false);
      }
    },
    [printLayout.sheetIn, dpi, bakeAtExportResolution, effectiveSamplingMode],
  );

  const handleExportSvg = useCallback(async () => {
    const svg = buildVectorCreaseSvg(1000, {
      style: creaseStyle === 'none' ? 'full' : creaseStyle,
      opacity: creaseOpacity,
    });
    await exportOrShareBlob(
      new Blob([svg], { type: 'image/svg+xml' }),
      'photobomb3d-creases.svg',
      'PhotoBomb3D Crease Pattern',
    );
  }, [creaseStyle, creaseOpacity]);

  const handleFaceUpload = async (face: CubeFaceId, file: File) => {
    const buf = await fileToRgba(file);
    cdnUpgradeSeqRef.current++;
    presetLoadSeqRef.current++;
    setActiveMinecraftBlock(null);
    setSamplingModeOverride(null);
    setDirectSheetOverride(null);
    if (inputTab === 'cross' && crossNetRaw) {
      const extracted = extractCrossNetFaces(crossNetRaw, {
        layout: crossLayout,
        insetPct: crossInsetPct,
        offsetX: crossOffsetX,
        offsetY: crossOffsetY,
        scale: crossScale,
      });
      setRawFaces({ ...extracted, [face]: buf });
      setInputTab('faces');
    } else {
      setRawFaces((prev) => ({ ...prev, [face]: buf }));
    }
    setUploadedLabel('Custom 6 faces');
  };

  const handleSmartDropFiles = useCallback(async (fileList: FileList | readonly File[]) => {
    const files = Array.from(fileList).filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name),
    );
    if (files.length === 0) return;

    cdnUpgradeSeqRef.current++;
    presetLoadSeqRef.current++;

    if (files.length >= 6) {
      clearGuidedState();
      const decoded = await Promise.all(
        files.slice(0, 6).map(async (f) => ({ name: f.name.toLowerCase(), buf: await fileToRgba(f) })),
      );
      const nextFaces = { ...rawFaces };
      const assigned = new Set<CubeFaceId>();
      const unmatched: RgbaBuffer[] = [];
      for (const item of decoded) {
        const hit = CUBE_FACE_IDS.find((id) => !assigned.has(id) && item.name.includes(id));
        if (hit) {
          nextFaces[hit] = item.buf;
          assigned.add(hit);
        } else {
          unmatched.push(item.buf);
        }
      }
      for (const id of CUBE_FACE_IDS) {
        if (!assigned.has(id) && unmatched.length > 0) {
          nextFaces[id] = unmatched.shift()!;
        }
      }
      setActiveMinecraftBlock(null);
      setSamplingModeOverride(null);
      setDirectSheetOverride(null);
      setRawFaces(nextFaces);
      resetFaceTransforms();
      applySeamlessFrontOrientation();
      setInputTab('faces');
      setUploadedLabel(`${files.length} face images`);
      return;
    }

    const file = files[0]!;
    clearGuidedState();
    const buf = await fileToRgba(file);
    setActiveMinecraftBlock(null);
    setSamplingModeOverride(null);
    setDirectSheetOverride(null);
    resetFaceTransforms();
    setUploadedLabel(file.name);
    const aspect = buf.width / Math.max(1, buf.height);
    if (aspect >= 1.7 && aspect <= 2.35) {
      setPanoRaw(buf);
      setPanoRot({ yawDeg: 0, pitchDeg: 0, rollDeg: 0 });
      setInputTab('equirectangular');
    } else {
      setCrossNetRaw(buf);
      applySeamlessFrontOrientation();
      setInputTab('cross');
    }
  }, [rawFaces, applySeamlessFrontOrientation, clearGuidedState, resetFaceTransforms]);

  // Accept image drops and clipboard image pastes anywhere in the studio, not only on the
  // artwork dropzone or main viewport. Text paste in inputs/editors is left untouched.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isFileDrag = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const setDragActive = (active: boolean) => {
      setIsDraggingViewport(active);
      setIsDraggingDropzone(active);
    };
    const onDragEnter = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setDragActive(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragActive(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      if (e.relatedTarget === null) setDragActive(false);
    };
    const onDrop = (e: DragEvent) => {
      const files = e.dataTransfer ? Array.from(e.dataTransfer.files) : [];
      if (files.length === 0) return;
      e.preventDefault();
      setDragActive(false);
      void handleSmartDropFiles(files);
    };
    const onDragEnd = () => setDragActive(false);
    const onPaste = (e: ClipboardEvent) => {
      const clipboard = e.clipboardData;
      if (!clipboard) return;
      const files: File[] = [];
      const pushFile = (file: File | null) => {
        if (!file || !file.type.startsWith('image/')) return;
        if (!file.name) {
          files.push(
            new File([file], `pasted-image-${files.length + 1}.png`, { type: file.type }),
          );
        } else {
          files.push(file);
        }
      };
      if (clipboard.files && clipboard.files.length > 0) {
        for (const file of Array.from(clipboard.files)) pushFile(file);
      }
      if (files.length === 0 && clipboard.items) {
        for (const item of Array.from(clipboard.items)) {
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            pushFile(item.getAsFile());
          }
        }
      }
      if (files.length === 0) return;
      e.preventDefault();
      void handleSmartDropFiles(files);
    };

    window.addEventListener('dragenter', onDragEnter, true);
    window.addEventListener('dragover', onDragOver, true);
    window.addEventListener('dragleave', onDragLeave, true);
    window.addEventListener('drop', onDrop, true);
    window.addEventListener('dragend', onDragEnd, true);
    window.addEventListener('paste', onPaste, true);
    return () => {
      window.removeEventListener('dragenter', onDragEnter, true);
      window.removeEventListener('dragover', onDragOver, true);
      window.removeEventListener('dragleave', onDragLeave, true);
      window.removeEventListener('drop', onDrop, true);
      window.removeEventListener('dragend', onDragEnd, true);
      window.removeEventListener('paste', onPaste, true);
    };
  }, [handleSmartDropFiles]);

  const cycleMobileSheetSnap = useCallback(() => {
    setMobileSheetSnap((cur) =>
      cur === 'collapsed' ? 'half' : cur === 'half' ? 'expanded' : 'collapsed',
    );
  }, []);

  const handleMobileTabClick = useCallback((tab: MobileSheetTab) => {
    setMobileSheetTab(tab);
    setMobileSheetSnap((cur) => (cur === 'collapsed' ? 'half' : cur));
  }, []);

  const currentStageIndex = FOLD_STAGES.reduce(
    (bestIdx, s, idx) => (Math.abs(s.t - foldT) < Math.abs(FOLD_STAGES[bestIdx]!.t - foldT) ? idx : bestIdx),
    0,
  );
  const plainFoldCaptions: readonly string[] = [
    'Step 1 of 6: Flat printable sheet',
    'Step 2 of 6: Collapse sides into triangle base',
    'Step 3 of 6: Fold corners up to point',
    'Step 4 of 6: Fold side points inward',
    'Step 5 of 6: Tuck flaps inside pockets',
    'Step 6 of 6: Inflated cube',
  ];
  const activeFace: CubeFaceId = selectedTargetFace ?? 'front';
  const sampleSelectValue =
    inputTab === 'presets'
      ? activeMinecraftBlock
        ? '__minecraft__'
        : isCuratedSamplePreset(activePreset)
          ? activePreset
          : ''
      : '';

  return (
    <div className="app-shell">
      {/* Minimal Top Bar */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-mark" aria-hidden="true">
            <img
              src={`${import.meta.env.BASE_URL}photo-bomb-3d.svg`}
              alt=""
              className="brand-logo"
              width={26}
              height={26}
            />
          </div>
          <div className="brand-title">PhotoBomb3D</div>
        </div>

        <div className="topbar-center">
          <div className="segmented" role="tablist" aria-label="Workspace View">
            <button
              type="button"
              className={`segmented-btn ${viewportMode !== 'sheet' ? 'active' : ''}`}
              onClick={() => setViewportMode('simulator')}
            >
              <span className="label-desktop">3D Cube</span>
              <span className="label-mobile">3D</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${viewportMode === 'sheet' ? 'active' : ''}`}
              onClick={() => {
                if (guidedMapStep !== null) cancelGuidedMapping();
                setViewportMode('sheet');
              }}
            >
              <span className="label-desktop">Print Sheet (2D)</span>
              <span className="label-mobile">2D</span>
            </button>
          </div>
        </div>

        <div className="topbar-right">
          <a
            href="https://github.com/HenryGetz/PhotoBomb3D"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-sm github-link"
            aria-label="View PhotoBomb3D on GitHub"
            title="View PhotoBomb3D on GitHub"
            data-testid="link-github"
          >
            <Github size={16} aria-hidden="true" />
          </a>
          <div className="popover-wrap">
            <button
              type="button"
              className="btn btn-sm diagnostics-trigger"
              onClick={() => {
                setShowViewOptionsPopover(false);
                setShowDiagnosticsPopover((v) => !v);
              }}
              aria-expanded={showDiagnosticsPopover}
              aria-label="Diagnostics"
              data-testid="btn-diagnostics-menu"
              title="Diagnostics"
            >
              <MoreHorizontal size={15} />
            </button>

            {showDiagnosticsPopover && (
              <div
                className="popover-panel diagnostics-popover"
                data-testid="diagnostics-popover"
                style={{ maxHeight: 'calc(100dvh - 70px)', overflowY: 'auto' }}
              >
                <div className="section-title">Verification telemetry</div>
                <span className="badge badge-ok" data-testid="audit-badge">
                  <CheckCircle2 size={13} />
                  Front {auditReport.overallFrontCoveragePct.toFixed(1)}% · Back{' '}
                  {auditReport.overallBackExposurePct.toFixed(2)}%
                </span>
                {verificationReport && (
                  <span className="badge badge-accent" data-testid="ssim-badge">
                    SSIM {(verificationReport.meanSsim * 100).toFixed(1)}% ·{' '}
                    {verificationReport.allIdenticalOrientation ? 'Orientation OK' : 'Oriented'}
                  </span>
                )}
                <div
                  style={{
                    borderTop: '1px solid var(--border)',
                    paddingTop: 8,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <button
                    type="button"
                    className={`btn btn-sm ${viewportMode === 'compare' ? 'active-pill' : ''}`}
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => {
                      if (guidedMapStep !== null) cancelGuidedMapping();
                      setViewportMode((m) => (m === 'compare' ? 'simulator' : 'compare'));
                      setShowDiagnosticsPopover(false);
                    }}
                  >
                    Side-by-side map &amp; diff
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => {
                      void selectPreset('calibration');
                      setShowDiagnosticsPopover(false);
                    }}
                    data-testid="btn-load-calibration"
                  >
                    <Box size={13} />
                    Load calibration cube
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => {
                      handlePrintCalibrationCube();
                      setShowDiagnosticsPopover(false);
                    }}
                    disabled={isExporting}
                    data-testid="btn-print-calibration"
                  >
                    <Printer size={13} />
                    Print calibration cube
                  </button>
                  <label className="field-row" style={{ cursor: 'pointer', paddingTop: 2 }}>
                    <span className="field-label" style={{ color: 'var(--text)' }}>
                      Inspect 2D sheet UV regions
                    </span>
                    <input
                      type="checkbox"
                      checked={showSheetInspectPanel}
                      data-testid="toggle-sheet-inspect"
                      onChange={(e) => setShowSheetInspectPanel(e.target.checked)}
                    />
                  </label>
                </div>

                <button
                  type="button"
                  className="disclosure-btn"
                  onClick={() => setShowDiagnosticsSheetKey((v) => !v)}
                  aria-expanded={showDiagnosticsSheetKey}
                  data-testid="btn-diagnostics-sheet-inspector"
                >
                  <span>Flat-sheet UV &amp; slot key</span>
                  {showDiagnosticsSheetKey ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </button>

                {showDiagnosticsSheetKey && (
                  <FlatSheetDiagnosticsPanel
                    sheetLabel={`${printLayout.sheetIn.toFixed(2)} in × ${printLayout.sheetIn.toFixed(2)} in (${printLayout.sheetMm.toFixed(1)} mm) · Cube ${printLayout.cubeEdgeMm.toFixed(1)} mm`}
                    slotAssignments={slotAssignments}
                  />
                )}

                {activeSource?.mode === 'cube' && (
                  <>
                    <button
                      type="button"
                      className="disclosure-btn"
                      onClick={() => setShowFaceMappingDetails((v) => !v)}
                      aria-expanded={showFaceMappingDetails}
                    >
                      <span>Technical placement table</span>
                      {showFaceMappingDetails ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </button>

                    {showFaceMappingDetails && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 2 }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
                          <button
                            type="button"
                            className={`btn btn-sm ${blowholeFace === 'bottom' && poleRollDeg === 0 && !keepFrontSeamFree ? 'active-pill' : ''}`}
                            style={{ fontSize: 10, padding: '3px 5px' }}
                            onClick={() => {
                              setFrontFace('front');
                              setBlowholeFace('bottom');
                              setPoleRollDeg(0);
                              setKeepFrontSeamFree(false);
                              setSelectedPhysicalSlot(null);
                            }}
                          >
                            Standard
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${blowholeFace === 'bottom' && poleRollDeg === 270 ? 'active-pill' : ''}`}
                            style={{ fontSize: 10, padding: '3px 5px' }}
                            onClick={() => {
                              const next = findOrientationForSlotTarget('front', 'right');
                              setFrontFace('front');
                              setBlowholeFace(next.blowholeFace);
                              setPoleRollDeg(next.poleRollDeg);
                              setKeepFrontSeamFree(true);
                              setSelectedPhysicalSlot(null);
                            }}
                          >
                            Seamless wall
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${blowholeFace === 'back' && poleRollDeg === 0 ? 'active-pill' : ''}`}
                            style={{ fontSize: 10, padding: '3px 5px' }}
                            onClick={() => {
                              const next = findOrientationForSlotTarget('front', 'top');
                              setFrontFace('front');
                              setBlowholeFace(next.blowholeFace);
                              setPoleRollDeg(next.poleRollDeg);
                              setKeepFrontSeamFree(
                                syncKeepFrontSeamFree(next.blowholeFace, next.poleRollDeg, 'front'),
                              );
                              setSelectedPhysicalSlot(null);
                            }}
                          >
                            Top center
                          </button>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 }}>
                          {(
                            [
                              ['pitch_up', '↑ Up'],
                              ['pitch_down', '↓ Down'],
                              ['turn_left', '← Left'],
                              ['turn_right', '→ Right'],
                              ['roll_cw', '↻ Spin'],
                            ] as const satisfies ReadonlyArray<readonly [CubeOrientationStep, string]>
                          ).map(([move, label]) => (
                            <button
                              key={move}
                              type="button"
                              className="btn btn-sm"
                              style={{ fontSize: 10, padding: '3px 2px', justifyContent: 'center' }}
                              onClick={() => {
                                const next = stepCubeOrientation(blowholeFace, poleRollDeg, move);
                                setBlowholeFace(next.blowholeFace);
                                setPoleRollDeg(next.poleRollDeg);
                                setKeepFrontSeamFree(
                                  syncKeepFrontSeamFree(next.blowholeFace, next.poleRollDeg, frontFace),
                                );
                                setSelectedPhysicalSlot(null);
                              }}
                            >
                              {label}
                            </button>
                          ))}
                        </div>

                        {slotAssignments && (
                          <div
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 3,
                              padding: 6,
                              borderRadius: 6,
                              border: '1px solid var(--border)',
                              background: 'rgba(255,255,255,0.025)',
                              fontSize: 10,
                            }}
                          >
                            {slotAssignments.map((slot) => (
                              <div
                                key={slot.physicalSlot}
                                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}
                              >
                                <span style={{ color: 'var(--text-muted)' }}>{slot.physicalLabel}</span>
                                <button
                                  type="button"
                                  title={`Place ${slot.targetFace} on an uncut side wall`}
                                  style={{
                                    background: 'transparent',
                                    border: 'none',
                                    padding: 0,
                                    cursor: 'pointer',
                                    color: 'var(--text)',
                                    fontFamily: 'var(--mono)',
                                    fontWeight: 600,
                                  }}
                                  onClick={() => {
                                    const targetSlot = slot.physicalSlot === 'right' ? 'top' : 'right';
                                    const next = findOrientationForSlotTarget(slot.targetFace, targetSlot);
                                    setBlowholeFace(next.blowholeFace);
                                    setPoleRollDeg(next.poleRollDeg);
                                    setKeepFrontSeamFree(
                                      syncKeepFrontSeamFree(next.blowholeFace, next.poleRollDeg, frontFace),
                                    );
                                    setSelectedPhysicalSlot(null);
                                  }}
                                >
                                  {slot.targetFace.toUpperCase()}
                                  {slot.rotationLabel !== 'Upright' ? ` (${slot.rotationLabel})` : ''}
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void handleExportPdf()}
            disabled={isExporting}
            data-testid="btn-export-pdf"
          >
            {isExporting ? (
              <Loader2 size={13} className="ui-spin" />
            ) : exportStatus === 'saved' ? (
              <Check size={13} />
            ) : (
              <Download size={13} />
            )}
            <span className="label-desktop">
              {isExporting
                ? 'Preparing PDF…'
                : exportStatus === 'saved'
                  ? 'Saved ✓'
                  : 'Print / Export PDF'}
            </span>
            <span className="label-mobile">
              {isExporting ? 'Preparing…' : exportStatus === 'saved' ? 'Saved ✓' : 'Print'}
            </span>
          </button>
          {exportToast && (
            <div
              className={`export-toast ${exportToast.kind === 'error' ? 'is-error' : ''}`}
              role="status"
              data-testid="export-status-toast"
            >
              {exportToast.message}
            </div>
          )}
        </div>
      </header>

      <div className="workspace">
        {/* Guided 3-Step Left Sidebar (Desktop) / Collapsible Studio Bottom Sheet (Mobile < 768px) */}
        <aside
          className="sidebar"
          data-testid="guided-sidebar"
          data-mobile-tab={mobileSheetTab}
          data-mobile-snap={mobileSheetSnap}
        >
          {/* Mobile-only Grabber Handle + 3-Tab Studio Sheet Chrome */}
          <div className="mobile-sheet-chrome">
            <button
              type="button"
              className="mobile-sheet-handle"
              data-testid="mobile-sheet-handle"
              aria-label={
                mobileSheetSnap === 'expanded'
                  ? 'Collapse controls sheet'
                  : 'Expand controls sheet'
              }
              onPointerDown={(e) => {
                sheetDragStartYRef.current = e.clientY;
                ignoreSheetHandleClickRef.current = false;
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // Pointer capture optional in synthetic/test environments
                }
              }}
              onPointerUp={(e) => {
                const startY = sheetDragStartYRef.current;
                sheetDragStartYRef.current = null;
                if (startY === null) return;
                const deltaY = e.clientY - startY;
                if (deltaY <= -28) {
                  ignoreSheetHandleClickRef.current = true;
                  setMobileSheetSnap((cur) => (cur === 'collapsed' ? 'half' : 'expanded'));
                } else if (deltaY >= 28) {
                  ignoreSheetHandleClickRef.current = true;
                  setMobileSheetSnap((cur) => (cur === 'expanded' ? 'half' : 'collapsed'));
                }
              }}
              onPointerCancel={() => {
                sheetDragStartYRef.current = null;
              }}
              onClick={() => {
                if (ignoreSheetHandleClickRef.current) {
                  ignoreSheetHandleClickRef.current = false;
                  return;
                }
                cycleMobileSheetSnap();
              }}
            >
              <span className="mobile-sheet-grabber" aria-hidden="true" />
              <span className="mobile-sheet-chevron" aria-hidden="true">
                {mobileSheetSnap === 'expanded' ? (
                  <ChevronDown size={14} />
                ) : (
                  <ChevronUp size={14} />
                )}
              </span>
            </button>

            <div className="mobile-sheet-tabs" role="tablist" aria-label="Studio controls">
              <button
                type="button"
                role="tab"
                aria-selected={mobileSheetTab === 'artwork'}
                data-testid="mobile-tab-artwork"
                className={`mobile-sheet-tab ${mobileSheetTab === 'artwork' ? 'active' : ''}`}
                onClick={() => handleMobileTabClick('artwork')}
              >
                <ImageIcon size={14} />
                <span>Artwork</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileSheetTab === 'mapping'}
                data-testid="mobile-tab-mapping"
                className={`mobile-sheet-tab ${mobileSheetTab === 'mapping' ? 'active' : ''}`}
                onClick={() => handleMobileTabClick('mapping')}
              >
                <SlidersHorizontal size={14} />
                <span>Map</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileSheetTab === 'print'}
                data-testid="mobile-tab-print"
                className={`mobile-sheet-tab ${mobileSheetTab === 'print' ? 'active' : ''}`}
                onClick={() => handleMobileTabClick('print')}
              >
                <Printer size={14} />
                <span>Print</span>
              </button>
            </div>
          </div>

          <div className="sidebar-sections">
          {/* Step 1: Artwork */}
          <div
            className="section"
            data-section="artwork"
            data-active={mobileSheetTab === 'artwork'}
          >
            <div className="section-title">
              <span>Artwork</span>
              {isBaking && <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Updating…</span>}
            </div>

            <label
              className={`dropzone ${isDraggingDropzone ? 'drag-active' : ''}`}
              data-testid="artwork-dropzone"
            >
              <Upload size={17} />
              <div style={{ color: 'var(--text)', fontWeight: 600 }}>
                {isTouchOrMobile
                  ? 'Upload cube net, 360° map, or 6 images'
                  : 'Drop cube net, 360° map, or 6 images'}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {uploadedLabel
                  ? `Loaded: ${uploadedLabel}`
                  : isTouchOrMobile
                    ? 'Tap to choose from Photos or Files'
                    : 'Click, drop, or paste anywhere'}
              </div>
              <input
                type="file"
                accept="image/*"
                multiple
                data-testid="artwork-file-input"
                style={{ display: 'none' }}
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    void handleSmartDropFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
            </label>

            <div className="field-row">
              <span className="field-label">Sample</span>
              <select
                aria-label="Load sample"
                className="sample-select"
                value={sampleSelectValue}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val && val !== '__minecraft__') void selectPreset(val as PresetId);
                }}
              >
                {inputTab !== 'presets' && <option value="">Custom upload</option>}
                {inputTab === 'presets' && activeMinecraftBlock && (
                  <option value="__minecraft__">
                    {activeMinecraftBlock.kind === 'head'
                      ? activeMinecraftBlock.name
                      : `${activeMinecraftBlock.name} (${activeMinecraftBlock.version})`}
                  </option>
                )}
                {SAMPLE_PRESET_GROUPS.map((group) => (
                  <optgroup key={group.id} label={group.label}>
                    {BUILTIN_PRESETS.filter((preset) => preset.group === group.id).map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <button
              type="button"
              className="btn btn-sm mc-browse-btn"
              data-testid="btn-browse-minecraft"
              onClick={() => {
                setShowDiagnosticsPopover(false);
                setShowViewOptionsPopover(false);
                setShowMinecraftModal(true);
              }}
            >
              <Box size={13} />
              <span>Minecraft Blocks &amp; Heads…</span>
            </button>

            <div className="face-cube-cta">
              <div className="face-cube-cta-row">
                <button
                  type="button"
                  className={`btn btn-sm mc-browse-btn face-cube-copy-btn ${
                    faceCubePromptCopied ? 'is-copied' : ''
                  } ${
                    inputTab === 'presets' && activePreset === 'face_cube_trump'
                      ? 'is-contextual'
                      : ''
                  }`}
                  data-testid="btn-copy-facecube-prompt"
                  title={FACE_CUBE_PROMPT_HELP}
                  onClick={() => {
                    void handleCopyFaceCubePrompt();
                  }}
                >
                  {faceCubePromptCopied ? <Check size={13} /> : <Copy size={13} />}
                  <span>
                    {faceCubePromptCopied
                      ? 'Copied! Paste with any photo'
                      : 'Make your own face cube (Copy AI prompt)'}
                  </span>
                </button>
                <button
                  type="button"
                  className="face-cube-help-btn"
                  data-testid="btn-facecube-prompt-help"
                  aria-label="How to make your own face cube"
                  aria-expanded={showFaceCubePromptHelp}
                  onClick={() => setShowFaceCubePromptHelp((v) => !v)}
                >
                  ?
                </button>
              </div>
              {showFaceCubePromptHelp && (
                <div
                  className="face-cube-help-popover"
                  data-testid="facecube-prompt-help"
                  role="note"
                >
                  {FACE_CUBE_PROMPT_HELP}
                </div>
              )}
            </div>

            <button
              type="button"
              className="disclosure-btn"
              onClick={() => setShowArtworkTuneDrawer((v) => !v)}
              aria-expanded={showArtworkTuneDrawer}
            >
              <span>Adjust input layout</span>
              {showArtworkTuneDrawer ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>

            {showArtworkTuneDrawer && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
                <div className="tab-row" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                  <button
                    type="button"
                    className={`tab-btn ${inputTab === 'cross' ? 'active' : ''}`}
                    onClick={() => setInputTab('cross')}
                  >
                    Cross net
                  </button>
                  <button
                    type="button"
                    className={`tab-btn ${inputTab === 'faces' ? 'active' : ''}`}
                    onClick={() => setInputTab('faces')}
                  >
                    6 faces
                  </button>
                  <button
                    type="button"
                    className={`tab-btn ${inputTab === 'equirectangular' ? 'active' : ''}`}
                    onClick={() => setInputTab('equirectangular')}
                  >
                    360° map
                  </button>
                </div>

                {inputTab === 'cross' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {crossNetRaw && (
                      <CrossNetPreview
                        buffer={crossNetRaw}
                        layout={crossLayout}
                        insetPct={crossInsetPct}
                        offsetX={crossOffsetX}
                        offsetY={crossOffsetY}
                        scale={crossScale}
                      />
                    )}
                    <div className="field-row">
                      <span className="field-label">Net layout</span>
                      <select
                        value={crossLayout}
                        onChange={(e) => setCrossLayout(e.target.value as 'auto' | CrossNetLayout)}
                      >
                        <option value="auto">Auto-detect</option>
                        <option value="4x3">4×3 Horizontal</option>
                        <option value="3x4">3×4 Vertical</option>
                      </select>
                    </div>
                    <div className="field-row">
                      <span className="field-label">Cell trim inset</span>
                      <span className="field-val">{crossInsetPct.toFixed(2)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={4}
                      step={0.05}
                      value={crossInsetPct}
                      onChange={(e) => setCrossInsetPct(Number(e.target.value))}
                    />
                    <div className="field-row">
                      <span className="field-label">Grid scale</span>
                      <span className="field-val">{crossScale.toFixed(3)}×</span>
                    </div>
                    <input
                      type="range"
                      min={0.85}
                      max={1.15}
                      step={0.005}
                      value={crossScale}
                      onChange={(e) => setCrossScale(Number(e.target.value))}
                    />
                    <div className="field-row">
                      <span className="field-label">Grid offset X / Y</span>
                      <span className="field-val">
                        {(crossOffsetX * 100).toFixed(1)}% / {(crossOffsetY * 100).toFixed(1)}%
                      </span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                      <input
                        type="range"
                        min={-0.1}
                        max={0.1}
                        step={0.005}
                        value={crossOffsetX}
                        aria-label="Cross grid offset X"
                        onChange={(e) => setCrossOffsetX(Number(e.target.value))}
                      />
                      <input
                        type="range"
                        min={-0.1}
                        max={0.1}
                        step={0.005}
                        value={crossOffsetY}
                        aria-label="Cross grid offset Y"
                        onChange={(e) => setCrossOffsetY(Number(e.target.value))}
                      />
                    </div>
                  </div>
                )}

                {inputTab === 'faces' && (
                  <div className="face-slots">
                    {CUBE_FACE_IDS.map((face) => (
                      <div
                        className="face-slot"
                        key={face}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          const f = e.dataTransfer.files?.[0];
                          if (f) void handleFaceUpload(face, f);
                        }}
                      >
                        <div className="face-slot-header">
                          <span>{face}</span>
                          <label style={{ cursor: 'pointer', color: 'var(--text)' }}>
                            Upload
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: 'none' }}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) void handleFaceUpload(face, f);
                              }}
                            />
                          </label>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <FaceThumbnail
                            buffer={applyFaceTransform(
                              rawFaces[face],
                              faceTransforms[face],
                              64,
                              effectiveSamplingMode,
                            )}
                            size={38}
                          />
                          <div className="face-slot-actions" style={{ flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                setFaceTransforms((prev) => ({
                                  ...prev,
                                  [face]: {
                                    ...prev[face],
                                    rotateDeg: (((prev[face].rotateDeg + 90) % 360) as 0 | 90 | 180 | 270),
                                  },
                                }))
                              }
                            >
                              <RotateCw size={10} />
                              {faceTransforms[face].rotateDeg}°
                            </button>
                            <button
                              type="button"
                              className={`btn btn-sm ${faceTransforms[face].flipH ? 'active-pill' : ''}`}
                              onClick={() =>
                                setFaceTransforms((prev) => ({
                                  ...prev,
                                  [face]: { ...prev[face], flipH: !prev[face].flipH },
                                }))
                              }
                            >
                              Flip
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {inputTab === 'equirectangular' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {(['yawDeg', 'pitchDeg', 'rollDeg'] as const).map((axis) => (
                      <div key={axis}>
                        <div className="field-row">
                          <span className="field-label">{axis.replace('Deg', '').toUpperCase()}</span>
                          <span className="field-val">{panoRot[axis]}°</span>
                        </div>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          step={1}
                          value={panoRot[axis]}
                          onChange={(e) =>
                            setPanoRot((prev) => ({ ...prev, [axis]: Number(e.target.value) }))
                          }
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Step 2: Orientation & mapping */}
          <div
            className="section"
            data-section="mapping"
            data-active={mobileSheetTab === 'mapping'}
          >
            <div className="section-title">
              <span>Orientation &amp; mapping</span>
              {transformedFacesForNet && (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 500,
                    color: 'var(--text-muted)',
                    textTransform: 'capitalize',
                  }}
                >
                  {activeFace}
                  {activeSlotForSelectedTarget
                    ? ` · ${
                        activeSlotForSelectedTarget.seamType === 'seamless'
                          ? 'Clean'
                          : activeSlotForSelectedTarget.seamType === 'pocket'
                            ? 'Pocket'
                            : 'Blowhole'
                      }`
                    : ''}
                  {activeSlotForSelectedTarget && activeSlotForSelectedTarget.rotationLabel !== 'Upright'
                    ? ` · ${activeSlotForSelectedTarget.rotationLabel}`
                    : ''}
                </span>
              )}
            </div>

            {transformedFacesForNet ? (
              <>
                <MiniCubeNet
                  faces={transformedFacesForNet}
                  slotAssignments={
                    guidedMapStep === 'front'
                      ? guidedPreviewData.netSlotAssignments
                      : guidedMapStep === 'blowhole'
                        ? undefined
                        : slotAssignments
                  }
                  selectedFace={guidedMapStep ? null : selectedTargetFace}
                  blowholeFace={blowholeFace}
                  frontFace={primaryFrontTargetFace}
                  hoveredFace={
                    guidedMapStep
                      ? hoveredGuidedTarget
                      : (hoveredMiniNetFace ??
                        (hoveredPhysicalSlot
                          ? currentSlotToTarget[hoveredPhysicalSlot]
                          : hoveredTargetFace))
                  }
                  onHoverFace={(face) => {
                    if (guidedMapStep === 'front') {
                      setHoveredGuidedTarget(face && guidedEligibleTargets?.has(face) ? face : null);
                    } else if (guidedMapStep === 'blowhole') {
                      setHoveredGuidedTarget(face);
                    } else {
                      setHoveredMiniNetFace(face);
                    }
                  }}
                  eligibleFaces={guidedMapStep === 'front' ? guidedEligibleTargets : null}
                  previewFrontFace={
                    guidedMapStep === 'front'
                      ? guidedPreviewData.previewFrontTarget
                      : guidedMapStep === 'blowhole'
                        ? null
                        : undefined
                  }
                  previewBlowholeFace={
                    guidedMapStep === 'blowhole'
                      ? (hoveredGuidedTarget ?? blowholeFace)
                      : guidedMapStep === 'front'
                        ? guidedBlowholeFace
                        : undefined
                  }
                  onSelectFace={handleSelectTargetFaceFromUi}
                />

                <div className="face-action-bar">
                  <button
                    type="button"
                    className={`btn btn-sm ${primaryFrontTargetFace === activeFace ? 'active-pill' : ''}`}
                    title="Place this face onto the front viewing surface"
                    onClick={() => handleSetFrontFace(activeFace)}
                  >
                    Set front
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    title="Rotate the entire 6-face cube layout 90° around the selected face"
                    onClick={handleCycleCubeInSlot90}
                  >
                    <RotateCw size={11} />
                    Rotate 90°
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${blowholeFace === activeFace ? 'active-pill' : ''}`}
                    title="Move the small inflation hole onto this face"
                    onClick={() => applyBlowholePlacement(activeFace)}
                  >
                    Blowhole
                  </button>
                </div>

                {inputTab === 'faces' ? (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${guidedMapStep !== null ? 'active-pill' : ''}`}
                      title="Guided 2-click picker: choose blowhole face, then main front face"
                      onClick={() =>
                        guidedMapStep !== null ? cancelGuidedMapping() : startGuidedMapping()
                      }
                      data-testid="btn-pick-faces"
                    >
                      Pick faces
                    </button>
                    <label
                      className="btn btn-sm"
                      style={{ cursor: 'pointer' }}
                      title={`Replace image for ${activeFace} face`}
                    >
                      <Upload size={11} />
                      Replace
                      <input
                        type="file"
                        accept="image/*"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleFaceUpload(activeFace, f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`btn btn-sm ${guidedMapStep !== null ? 'active-pill' : ''}`}
                    style={{ width: '100%' }}
                    title="Guided 2-click picker: choose blowhole face, then main front face"
                    onClick={() =>
                      guidedMapStep !== null ? cancelGuidedMapping() : startGuidedMapping()
                    }
                    data-testid="btn-pick-faces"
                  >
                    Pick faces
                  </button>
                )}

                <label
                  className="field-row"
                  style={{ cursor: 'pointer' }}
                  title="Moves the front image onto an uncut seamless side wall so no pocket slits cross it"
                >
                  <span className="field-label" style={{ color: 'var(--text)' }}>
                    Keep front face seam-free
                  </span>
                  <input
                    type="checkbox"
                    checked={keepFrontSeamFree}
                    onChange={(e) => {
                      if (e.target.checked) {
                        const hero = primaryFrontTargetFace;
                        const next = findOrientationForSlotTarget(hero, 'right');
                        setBlowholeFace(next.blowholeFace);
                        setPoleRollDeg(next.poleRollDeg);
                        setFrontFace(hero);
                        setKeepFrontSeamFree(true);
                      } else {
                        const hero = primaryFrontTargetFace;
                        const next = findOrientationForSlotTarget(hero, 'front');
                        setBlowholeFace(next.blowholeFace);
                        setPoleRollDeg(next.poleRollDeg);
                        setFrontFace(hero);
                        setKeepFrontSeamFree(false);
                      }
                      setSelectedPhysicalSlot(null);
                    }}
                  />
                </label>

                <div
                  className="field-row"
                  title="Choose which face has the small paper inflation hole (hidden on the bottom by default)"
                >
                  <span className="field-label">Blowhole placement</span>
                  <select
                    aria-label="Blowhole placement"
                    value={blowholeFace}
                    onChange={(e) => applyBlowholePlacement(e.target.value as CubeFaceId)}
                  >
                    {CUBE_FACE_IDS.map((f) => (
                      <option key={f} value={f}>
                        {f.charAt(0).toUpperCase() + f.slice(1)} {f === 'bottom' ? '(default)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {(inputTab === 'cross' || inputTab === 'faces') && (
                  <>
                    <button
                      type="button"
                      className="disclosure-btn"
                      onClick={() => setShowFaceFraming((v) => !v)}
                      aria-expanded={showFaceFraming}
                    >
                      <span>Adjust framing ({activeFace})</span>
                      {showFaceFraming ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </button>

                    {showFaceFraming && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 2 }}>
                        <div className="field-row">
                          <span className="field-label">Zoom</span>
                          <span className="field-val">{faceTransforms[activeFace].zoom.toFixed(2)}×</span>
                        </div>
                        <input
                          type="range"
                          min={0.5}
                          max={2}
                          step={0.02}
                          value={faceTransforms[activeFace].zoom}
                          aria-label="Face zoom"
                          onChange={(e) =>
                            setFaceTransforms((prev) => ({
                              ...prev,
                              [activeFace]: { ...prev[activeFace], zoom: Number(e.target.value) },
                            }))
                          }
                        />
                        <div className="field-row">
                          <span className="field-label">Pan X / Y</span>
                          <span className="field-val">
                            {(faceTransforms[activeFace].panX * 100).toFixed(0)}% /{' '}
                            {(faceTransforms[activeFace].panY * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                          <input
                            type="range"
                            min={-0.35}
                            max={0.35}
                            step={0.01}
                            value={faceTransforms[activeFace].panX}
                            aria-label="Face pan X"
                            onChange={(e) =>
                              setFaceTransforms((prev) => ({
                                ...prev,
                                [activeFace]: { ...prev[activeFace], panX: Number(e.target.value) },
                              }))
                            }
                          />
                          <input
                            type="range"
                            min={-0.35}
                            max={0.35}
                            step={0.01}
                            value={faceTransforms[activeFace].panY}
                            aria-label="Face pan Y"
                            onChange={(e) =>
                              setFaceTransforms((prev) => ({
                                ...prev,
                                [activeFace]: { ...prev[activeFace], panY: Number(e.target.value) },
                              }))
                            }
                          />
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="Rotate this face photo 90° clockwise"
                            onClick={handleRotateSelectedArt90}
                          >
                            <RotateCw size={10} />
                            Photo 90°
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${faceTransforms[activeFace].flipH ? 'active-pill' : ''}`}
                            title="Mirror this face photo horizontally"
                            onClick={() =>
                              setFaceTransforms((prev) => ({
                                ...prev,
                                [activeFace]: { ...prev[activeFace], flipH: !prev[activeFace].flipH },
                              }))
                            }
                          >
                            Flip H
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${faceTransforms[activeFace].flipV ? 'active-pill' : ''}`}
                            title="Mirror this face photo vertically"
                            onClick={() =>
                              setFaceTransforms((prev) => ({
                                ...prev,
                                [activeFace]: { ...prev[activeFace], flipV: !prev[activeFace].flipV },
                              }))
                            }
                          >
                            Flip V
                          </button>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                          <label
                            className="btn btn-sm"
                            style={{ cursor: 'pointer' }}
                            title={`Replace image for ${activeFace} face`}
                          >
                            <Upload size={11} />
                            Replace
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: 'none' }}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) void handleFaceUpload(activeFace, f);
                                e.target.value = '';
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setFaceTransforms((prev) => ({
                                ...prev,
                                [activeFace]: { ...DEFAULT_FACE_TRANSFORM },
                              }))
                            }
                          >
                            Reset face
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {directSheetOverride
                  ? 'Pre-baked origami sheet loaded directly.'
                  : 'Use Adjust input layout above to rotate the 360° sphere.'}
              </div>
            )}
          </div>

          {/* Step 3: Print setup */}
          <div
            className="section"
            data-section="print"
            data-active={mobileSheetTab === 'print'}
          >
            <div className="section-title">
              <span>Print setup</span>
            </div>

            <div className="field-row">
              <span className="field-label">Paper size</span>
              <div className="segmented">
                <button
                  type="button"
                  className={`segmented-btn ${paperFormat === 'letter' ? 'active' : ''}`}
                  style={{ padding: '3px 9px', fontSize: 11 }}
                  onClick={() => setPaperFormat('letter')}
                >
                  US Letter
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${paperFormat === 'a4' ? 'active' : ''}`}
                  style={{ padding: '3px 9px', fontSize: 11 }}
                  onClick={() => setPaperFormat('a4')}
                >
                  A4
                </button>
              </div>
            </div>

            <label className="field-row" style={{ cursor: 'pointer' }}>
              <span className="field-label" style={{ color: 'var(--text)' }}>
                Print fold lines
              </span>
              <input
                type="checkbox"
                checked={creaseStyle !== 'none'}
                onChange={(e) => setCreaseStyle(e.target.checked ? 'full' : 'none')}
              />
            </label>

            <button
              type="button"
              className="disclosure-btn"
              data-testid="btn-advanced-print"
              onClick={() => setShowAdvancedPrint((v) => !v)}
              aria-expanded={showAdvancedPrint}
            >
              <span>Advanced print settings</span>
              {showAdvancedPrint ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>

            {showAdvancedPrint && (
              <div
                className="advanced-print-panel"
                data-testid="advanced-print-panel"
                style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}
              >
                <div className="field-row">
                  <span className="field-label">Print DPI</span>
                  <select value={dpi} onChange={(e) => setDpi(Number(e.target.value) as 300 | 600)}>
                    <option value={300}>300 DPI</option>
                    <option value={600}>600 DPI</option>
                  </select>
                </div>

                <div className="field-row">
                  <span className="field-label">Safe margin</span>
                  <span className="field-val">{marginMm.toFixed(1)} mm</span>
                </div>
                <input
                  type="range"
                  min={3}
                  max={15}
                  step={0.5}
                  value={marginMm}
                  onChange={(e) => setMarginMm(Number(e.target.value))}
                />

                <div className="field-row">
                  <span className="field-label">Seam &amp; pocket bleed</span>
                  <span className="field-val">{bleedMm.toFixed(1)} mm</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={5}
                  step={0.25}
                  value={bleedMm}
                  onChange={(e) => setBleedMm(Number(e.target.value))}
                />

                <div className="field-row">
                  <span className="field-label">Crease guide style</span>
                  <select
                    value={creaseStyle}
                    onChange={(e) => setCreaseStyle(e.target.value as CreaseGuideStyle)}
                  >
                    <option value="none">None (crop marks only)</option>
                    <option value="ticks">Edge ticks only</option>
                    <option value="subtle">Subtle creases</option>
                    <option value="full">Full M/V dashed</option>
                  </select>
                </div>

                <div className={`field-row ${creaseStyle === 'none' ? 'is-disabled' : ''}`}>
                  <span className="field-label">Guide opacity</span>
                  <span className="field-val">{Math.round(creaseOpacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  className={creaseStyle === 'none' ? 'is-disabled' : ''}
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={creaseOpacity}
                  disabled={creaseStyle === 'none'}
                  aria-label="Guide opacity"
                  onChange={(e) => setCreaseOpacity(Number(e.target.value))}
                />

                <div className="field-row">
                  <span className="field-label">Preview sampling</span>
                  <select
                    value={previewSupersample}
                    onChange={(e) => setPreviewSupersample(Number(e.target.value) as 1 | 2)}
                  >
                    <option value={1}>Fast (1×)</option>
                    <option value={2}>High (2×)</option>
                  </select>
                </div>

                <label className="field-row" style={{ cursor: 'pointer' }}>
                  <span className="field-label">Crisp pixel art scaling</span>
                  <input
                    type="checkbox"
                    checked={effectiveSamplingMode === 'pixel'}
                    onChange={(e) =>
                      setSamplingModeOverride(e.target.checked ? 'pixel' : 'smooth')
                    }
                  />
                </label>

                <label className="field-row" style={{ cursor: 'pointer' }}>
                  <span className="field-label">Duplex page 2 back-side guide</span>
                  <input
                    type="checkbox"
                    data-testid="toggle-duplex-guide"
                    checked={includeDuplexBackGuide}
                    onChange={(e) => setIncludeDuplexBackGuide(e.target.checked)}
                  />
                </label>

                <label className="field-row" style={{ cursor: 'pointer' }}>
                  <span className="field-label">Print micro-label</span>
                  <input
                    type="checkbox"
                    data-testid="toggle-margin-label"
                    checked={includeFooterInstructions}
                    onChange={(e) => setIncludeFooterInstructions(e.target.checked)}
                  />
                </label>

                <div
                  style={{
                    background: 'var(--bg-app)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '6px 8px',
                    fontFamily: 'var(--mono)',
                    fontSize: 10,
                    color: 'var(--text-muted)',
                  }}
                >
                  Sheet L: {printLayout.sheetIn.toFixed(2)} in ({printLayout.sheetMm.toFixed(1)} mm) · Cube s = L/4: {printLayout.cubeEdgeMm.toFixed(1)} mm
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleExportImage('image/png')}
                    disabled={isExporting}
                  >
                    <ImageIcon size={11} />
                    PNG
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleExportImage('image/jpeg')}
                    disabled={isExporting}
                  >
                    <ImageIcon size={11} />
                    JPEG
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => void handleExportSvg()}>
                    <FileText size={11} />
                    SVG
                  </button>
                </div>
              </div>
            )}
          </div>
          </div>
        </aside>

        {/* Main Hero Viewport */}
        <main className="main-area">
          <div className="viewport-stage">
            {isDraggingViewport && (
              <div className="viewport-drop-overlay">Drop image anywhere</div>
            )}

            {/* Top-Right View options Popover (closed by default) */}
            {viewportMode !== 'sheet' && (
              <div
                className="popover-wrap"
                style={{ position: 'absolute', top: 12, right: 14, zIndex: 12 }}
              >
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ background: 'rgba(24, 24, 27, 0.88)', backdropFilter: 'blur(8px)' }}
                  onClick={() => {
                    setShowDiagnosticsPopover(false);
                    setShowViewOptionsPopover((v) => !v);
                  }}
                  data-testid="btn-view-options"
                  aria-expanded={showViewOptionsPopover}
                >
                  <SlidersHorizontal size={12} />
                  <span>View options</span>
                  <ChevronDown size={12} />
                </button>

                {showViewOptionsPopover && (
                  <div className="popover-panel" data-testid="view-options-popover">
                    <div className="section-title">Paper render style</div>
                    <div
                      className="segmented"
                      style={{ width: '100%', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)' }}
                    >
                      <button
                        type="button"
                        className={`segmented-btn ${inflationMode === 'real_paper' ? 'active' : ''}`}
                        style={{ padding: '4px 4px', fontSize: 11 }}
                        onClick={() => setInflationMode('real_paper')}
                      >
                        Real paper
                      </button>
                      <button
                        type="button"
                        className={`segmented-btn ${inflationMode === 'balloon' ? 'active' : ''}`}
                        style={{ padding: '4px 4px', fontSize: 11 }}
                        onClick={() => setInflationMode('balloon')}
                      >
                        Soft balloon
                      </button>
                      <button
                        type="button"
                        className={`segmented-btn ${inflationMode === 'crisp' ? 'active' : ''}`}
                        style={{ padding: '4px 4px', fontSize: 11 }}
                        onClick={() => setInflationMode('crisp')}
                      >
                        Crisp cube
                      </button>
                    </div>

                    <div className="section-title" style={{ marginTop: 2 }}>
                      Overlays
                    </div>
                    <label className="field-row" style={{ cursor: 'pointer' }}>
                      <span className="field-label">Crease lines</span>
                      <input
                        type="checkbox"
                        checked={showCreases3D}
                        onChange={(e) => setShowCreases3D(e.target.checked)}
                      />
                    </label>
                    <label className="field-row" style={{ cursor: 'pointer' }}>
                      <span className="field-label">Highlight seam slits</span>
                      <input
                        type="checkbox"
                        checked={showSeamMap}
                        onChange={(e) => setShowSeamMap(e.target.checked)}
                      />
                    </label>
                    <label className="field-row" style={{ cursor: 'pointer' }}>
                      <span className="field-label">UV region colors</span>
                      <input
                        type="checkbox"
                        checked={showUvOverlay}
                        onChange={(e) => setShowUvOverlay(e.target.checked)}
                      />
                    </label>
                    <label className="field-row" style={{ cursor: 'pointer' }}>
                      <span className="field-label">X-ray transparency</span>
                      <input
                        type="checkbox"
                        checked={xrayMode}
                        onChange={(e) => setXrayMode(e.target.checked)}
                      />
                    </label>
                    <label className="field-row" style={{ cursor: 'pointer' }}>
                      <span className="field-label">Studio floor grid</span>
                      <input
                        type="checkbox"
                        checked={showGrid3D}
                        onChange={(e) => setShowGrid3D(e.target.checked)}
                      />
                    </label>

                    <div className="field-row" style={{ marginTop: 2 }}>
                      <span className="field-label">Explode layers</span>
                      <span className="field-val">{Math.round(explodeLayers * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={explodeLayers}
                      onChange={(e) => setExplodeLayers(Number(e.target.value))}
                    />

                    {viewportMode === 'compare' && (
                      <>
                        <label className="field-row" style={{ cursor: 'pointer' }}>
                          <span className="field-label">Sync split cameras</span>
                          <input
                            type="checkbox"
                            checked={syncCompareCameras}
                            onChange={(e) => setSyncCompareCameras(e.target.checked)}
                          />
                        </label>
                        <label className="field-row" style={{ cursor: 'pointer' }}>
                          <span className="field-label">Diff heatmap</span>
                          <input
                            type="checkbox"
                            checked={showDiffHeatmap}
                            onChange={(e) => setShowDiffHeatmap(e.target.checked)}
                          />
                        </label>
                      </>
                    )}

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 2 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => viewerCtrlRef.current?.resetCamera()}
                      >
                        <RotateCcw size={11} />
                        Reset view
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${viewportMode === 'compare' ? 'active-pill' : ''}`}
                        onClick={() => {
                          if (guidedMapStep !== null) cancelGuidedMapping();
                          setViewportMode((m) => (m === 'compare' ? 'simulator' : 'compare'));
                          setShowViewOptionsPopover(false);
                        }}
                      >
                        Side-by-side
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {viewportMode === 'sheet' && (
              <div
                style={{
                  position: 'relative',
                  zIndex: 3,
                  width: '100%',
                  height: '100%',
                  background: 'var(--bg-app)',
                }}
              >
                <SheetInspector2D
                  sheet={bakeResult?.sheet ?? null}
                  creaseStyle={creaseStyle}
                  creaseOpacity={creaseOpacity}
                  showUvOverlay={showUvOverlay}
                  showSeamMap={showSeamMap}
                  slotAssignments={slotAssignments}
                  sheetLabel={`${printLayout.sheetIn.toFixed(2)} in × ${printLayout.sheetIn.toFixed(2)} in (${printLayout.sheetMm.toFixed(1)} mm) · Cube ${printLayout.cubeEdgeMm.toFixed(1)} mm`}
                  layoutSpec={printLayout}
                  paperFormat={paperFormat}
                  dpi={dpi}
                  samplingMode={effectiveSamplingMode}
                  includeDuplexBackGuide={includeDuplexBackGuide}
                  includeFooterInstructions={includeFooterInstructions}
                  showInspectPanel={showSheetInspectPanel}
                  sheetTitle={sheetPrintTitle}
                />
              </div>
            )}

            <div
              style={{
                position: 'absolute',
                inset: 0,
                visibility: viewportMode === 'sheet' ? 'hidden' : 'visible',
                pointerEvents: viewportMode === 'sheet' ? 'none' : 'auto',
              }}
            >
              {/* Guided 2-Step Picker Prompt HUD */}
              {guidedMapStep !== null && (
                <div className="guided-hud" data-testid="guided-map-hud" role="status">
                  <span className="guided-hud-text">
                    {guidedMapStep === 'blowhole'
                      ? 'Step 1 of 2 · Click the face for the blowhole (hidden bottom)'
                      : 'Step 2 of 2 · Click your main front face (stays seam-free)'}
                  </span>
                  {guidedMapStep === 'front' && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="btn-guided-back"
                      onClick={() => {
                        setGuidedMapStep('blowhole');
                        setGuidedBlowholeFace(null);
                        setHoveredGuidedTarget(null);
                      }}
                    >
                      Back
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="btn-guided-cancel"
                    onClick={cancelGuidedMapping}
                  >
                    Cancel
                  </button>
                </div>
              )}

              {/* Calm Top-Left Hint or Side-by-side Header Chips */}
              <div className="viewport-overlay-labels viewport-overlay-labels--inset">
                {viewportMode === 'compare' ? (
                  <>
                    <span className="viewport-chip" style={{ pointerEvents: 'auto' }}>
                      Source Cube ·{' '}
                      <strong>
                        {hoveredTargetFace
                          ? hoveredTargetFace.toUpperCase()
                          : selectedTargetFace
                            ? selectedTargetFace.toUpperCase()
                            : 'Click face'}
                      </strong>
                    </span>
                    <span className="viewport-chip" style={{ pointerEvents: 'auto' }}>
                      Folded Paper ·{' '}
                      <strong>
                        {hoveredPhysicalSlot
                          ? hoveredPhysicalSlot.toUpperCase()
                          : highlightedPhysicalSlot
                            ? highlightedPhysicalSlot.toUpperCase()
                            : 'Click spot'}
                      </strong>
                    </span>
                  </>
                ) : guidedMapStep === null && !isMobileViewport && (foldT < 4.95 || isPlaying) ? (
                  <span
                    className="viewport-chip"
                    data-testid="fold-caption"
                    style={{
                      background: 'rgba(17, 17, 18, 0.72)',
                      borderColor: 'transparent',
                      color: 'var(--text-muted)',
                    }}
                  >
                    {plainFoldCaptions[currentStageIndex]}
                  </span>
                ) : null}
                {assetLoadingLabel && (
                  <span
                    className="viewport-chip"
                    data-testid="cdn-loading-indicator"
                    data-asset-loading="true"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      background: 'rgba(17, 17, 18, 0.86)',
                      color: 'var(--text-dim)',
                    }}
                  >
                    <Loader2 size={11} className="ui-spin" />
                    <span>{assetLoadingLabel}</span>
                  </span>
                )}
              </div>

              {viewportMode === 'compare' && activeSource?.mode === 'cube' && (
                <div
                  className="compare-mapper-hud"
                  data-testid="compare-mapper-hud"
                >
                  <div style={{ display: 'flex', gap: 3 }}>
                    {(
                      [
                        ['top', 'TOP'],
                        ['front', 'FRT'],
                        ['left', 'LFT'],
                        ['right', 'RGT'],
                        ['back', 'BCK'],
                        ['bottom', 'BTM'],
                      ] as const
                    ).map(([f, short]) => (
                      <button
                        key={f}
                        type="button"
                        className={`btn btn-sm ${selectedTargetFace === f ? 'active-pill' : ''}`}
                        style={{ fontSize: 10, padding: '3px 7px', minWidth: 32 }}
                        onClick={() => handleSelectTargetFace(f)}
                      >
                        {short}
                      </button>
                    ))}
                  </div>
                  <span style={{ color: 'var(--text-muted)' }}>→</span>
                  <span
                    style={{
                      fontFamily: 'var(--mono)',
                      fontWeight: 600,
                      color:
                        activeSlotForSelectedTarget?.seamType === 'seamless'
                          ? '#34d399'
                          : activeSlotForSelectedTarget?.seamType === 'pocket'
                            ? '#fda4af'
                            : '#cbd5e1',
                    }}
                  >
                    {activeSlotForSelectedTarget
                      ? `${activeSlotForSelectedTarget.physicalSlot.toUpperCase()} (${activeSlotForSelectedTarget.rotationLabel})`
                      : 'Click spot on origami'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ fontSize: 10, padding: '3px 8px' }}
                    onClick={handleCycleCubeInSlot90}
                  >
                    <RotateCw size={11} />
                    Spin cube 90°
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ fontSize: 10, padding: '3px 8px' }}
                    onClick={handleRotateSelectedArt90}
                  >
                    <RotateCw size={11} />
                    Rotate art 90°
                  </button>
                </div>
              )}

              <WaterbombViewport
                sheet={bakeResult?.sheet ?? null}
                referenceFaces={showDiffHeatmap ? alignedFacesForCompare : referenceFacesForCompare}
                diffHeatmapFaces={diffHeatmapFaces}
                options={{
                  t: guidedMapStep ? 5 : foldT,
                  inflationMode,
                  explodeLayers,
                  showUvOverlay,
                  showCreases: showCreases3D,
                  showSeamMap,
                  xrayMode,
                  showDiffHeatmap,
                  viewportMode,
                  syncCameras: syncCompareCameras,
                  selectedTargetFace,
                  selectedPhysicalSlot: highlightedPhysicalSlot,
                  showGrid: showGrid3D,
                  showSelectionHighlights: viewportMode === 'compare',
                  guidedMode: guidedMapStep,
                  guidedCandidateFaces: guidedMapStep === 'front' ? guidedCandidateSlots : null,
                  guidedPreviewPlacements:
                    guidedMapStep === 'front' ? guidedPreviewData.scenePlacements : null,
                  guidedBlowholeSlot:
                    guidedMapStep === 'blowhole'
                      ? hoveredGuidedTarget
                        ? targetToCurrentSlot[hoveredGuidedTarget]
                        : null
                      : guidedMapStep === 'front' && guidedBlowholeFace
                        ? targetToCurrentSlot[guidedBlowholeFace]
                        : null,
                  samplingMode: effectiveSamplingMode,
                  framingShiftPx: isMobileViewport && viewportMode !== 'compare' ? 67 : 0,
                  framingZoom: effectiveFramingZoom,
                }}
                interactions={{
                  onSelectTargetFace: handleSelectTargetFace,
                  onSelectPhysicalSlot: handleSelectPhysicalSlot,
                  onHoverTargetFace: setHoveredTargetFace,
                  onHoverPhysicalSlot: (slot) => {
                    setHoveredPhysicalSlot(slot);
                    if (guidedMapStep === 'blowhole') {
                      setHoveredGuidedTarget(slot ? currentSlotToTarget[slot] : null);
                    } else if (guidedMapStep === 'front') {
                      if (!slot) {
                        setHoveredGuidedTarget(null);
                        return;
                      }
                      const target = currentSlotToTarget[slot];
                      setHoveredGuidedTarget(guidedEligibleTargets?.has(target) ? target : null);
                    }
                  },
                }}
                onControllerReady={(ctrl) => {
                  viewerCtrlRef.current = ctrl;
                }}
              />

              {/* Compact Neutral Floating Fold Dock */}
              <div
                className="floating-fold-dock"
                data-testid="floating-fold-dock"
                style={guidedMapStep ? { opacity: 0.4, pointerEvents: 'none' } : undefined}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ minWidth: 32, padding: '4px 8px' }}
                    title={isPlaying ? 'Pause folding animation' : 'Animate fold from flat sheet to inflated cube'}
                    onClick={() => {
                      if (isPlaying) {
                        setIsPlaying(false);
                        return;
                      }
                      cancelFoldTween();
                      if (foldTRef.current >= 4.99) {
                        setFoldTImmediate(0);
                      }
                      setIsPlaying(true);
                    }}
                    data-testid="btn-play-fold"
                  >
                    {isPlaying ? <Pause size={12} /> : <Play size={12} />}
                  </button>
                  <span className="fold-endpoint-label">
                    Flat
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={0.01}
                    value={foldT}
                    aria-label="Fold progress"
                    onChange={(e) => {
                      setIsPlaying(false);
                      setFoldTImmediate(Number(e.target.value));
                    }}
                    data-testid="fold-slider"
                  />
                  <span className="fold-endpoint-label">
                    Inflated
                  </span>
                </div>
                <div className="fold-ticks">
                  {FOLD_STAGES.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      className={`fold-tick-btn ${Math.abs(foldT - st.t) < 0.25 ? 'active' : ''}`}
                      onClick={() => {
                        setIsPlaying(false);
                        animateFoldTo(st.t);
                      }}
                      data-testid={`stage-${st.id}`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>

      <MinecraftBrowserModal
        isOpen={showMinecraftModal}
        onClose={() => setShowMinecraftModal(false)}
        selectedVersion={minecraftVersion}
        onChangeVersion={setMinecraftVersion}
        activeBlockId={activeMinecraftBlock?.id ?? null}
        onSelectBlock={({ id, name, version, faces }) => {
          cdnUpgradeSeqRef.current++;
          presetLoadSeqRef.current++;
          cancelFoldTween();
          clearGuidedState();
          setDirectSheetOverride(null);
          setUploadedLabel(null);
          setActiveMinecraftBlock({ id, name, version, kind: 'block' });
          // Reset the preset kind so a previously selected planet/graticule cannot shadow cube faces.
          setActivePreset('calibration');
          setInputTab('presets');
          setSamplingModeOverride(null);
          const token = beginAssetLoading(`Loading ${name}...`);
          const bakeDone = waitForNextBakeComplete();
          setRawFaces(faces);
          resetFaceTransforms();
          applySeamlessFrontOrientation();
          void bakeDone.then(() => endAssetLoadingIfCurrent(token));
        }}
        onSelectPlayerHead={({ username, faces }) => {
          cdnUpgradeSeqRef.current++;
          presetLoadSeqRef.current++;
          cancelFoldTween();
          clearGuidedState();
          setDirectSheetOverride(null);
          setUploadedLabel(null);
          setActiveMinecraftBlock({
            id: `player-head:${username.toLowerCase()}`,
            name: `${username}'s Head`,
            version: minecraftVersion,
            kind: 'head',
          });
          // Reset the preset kind so a previously selected planet/graticule cannot shadow cube faces.
          setActivePreset('calibration');
          setInputTab('presets');
          setSamplingModeOverride(null);
          const token = beginAssetLoading(`Loading ${username}'s Head...`);
          const bakeDone = waitForNextBakeComplete();
          setRawFaces(faces);
          resetFaceTransforms();
          applySeamlessFrontOrientation();
          void bakeDone.then(() => endAssetLoadingIfCurrent(token));
        }}
      />
    </div>
  );
};
