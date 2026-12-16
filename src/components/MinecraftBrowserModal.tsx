import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Box,
  Check,
  Loader2,
  RefreshCw,
  Search,
  Upload,
  User,
  X,
} from 'lucide-react';
import type { CubeTextureFaces } from '../baker/index.ts';
import type { CubeFaceId } from '../origami/index.ts';
import {
  FEATURED_MINECRAFT_BLOCKS,
  MINECRAFT_VERSIONS,
  PLAINS_BIOME_TINT,
  fetchMinecraftBlockCatalog,
  formatMinecraftBlockName,
  getMinecraftTexturePreviewUrl,
  loadMinecraftBlockFaces,
  normalizeModelId,
  shouldApplyBiomeTint,
  type MinecraftBlockCatalogEntry,
  type MinecraftVersion,
} from '../presets/minecraftCdn.ts';
import {
  PlayerHeadError,
  composePlayerHeadFaces,
  decodeSkinFileToRgba,
  fetchMinecraftPlayerHead,
  fetchMinecraftPlayerHeadFromSkinService,
  rgbaBufferToPngDataUrl,
  type PlayerHeadLookupResult,
} from '../presets/minecraftPlayerHead.ts';
import { fetchCachedBinary, readCachedBinary } from '../presets/assetCache.ts';
import { yieldForPaintFrame } from '../utils/paint.ts';
import './minecraft-modal.css';

export interface MinecraftBrowserModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedVersion: MinecraftVersion;
  onChangeVersion: (v: MinecraftVersion) => void;
  onSelectBlock: (result: {
    id: string;
    name: string;
    version: MinecraftVersion;
    faces: CubeTextureFaces;
  }) => void;
  onSelectPlayerHead: (result: { username: string; faces: CubeTextureFaces }) => void;
  activeBlockId?: string | null;
}

type ModalTab = 'blocks' | 'head';

interface HeadLookupResult {
  readonly username: string;
  readonly faces: CubeTextureFaces;
}

const HEAD_EXAMPLE_USERS = ['Notch', 'jeb_', 'MHF_Steve'] as const;

const HEAD_PREVIEW_ORDER: ReadonlyArray<{ readonly face: CubeFaceId; readonly label: string }> = [
  { face: 'front', label: 'Front' },
  { face: 'right', label: 'Right' },
  { face: 'back', label: 'Back' },
  { face: 'left', label: 'Left' },
  { face: 'top', label: 'Top' },
  { face: 'bottom', label: 'Bottom' },
];

const LEAF_THUMB_BACKING = 'rgb(28, 52, 22)';
const tintedThumbCache = new Map<string, Promise<string>>();

async function renderTintedThumbnailDataUrl(src: string, textureName: string): Promise<string> {
  const bytes = await fetchCachedBinary(src, 15000);
  const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
  const img = new Image();
  try {
    img.src = blobUrl;
    await img.decode();
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
  const frame = Math.max(1, Math.min(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = frame;
  canvas.height = frame;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D canvas context for tinted thumbnail');
    ctx.imageSmoothingEnabled = false;
    if (textureName.includes('leaves')) {
      ctx.fillStyle = LEAF_THUMB_BACKING;
      ctx.fillRect(0, 0, frame, frame);
    }
    // Vertical animated sprite strips (h > w) display frame 0 cleanly.
    ctx.drawImage(img, 0, 0, frame, frame, 0, 0, frame, frame);
    const id = ctx.getImageData(0, 0, frame, frame);
    const d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      d[i] = Math.round((d[i]! * PLAINS_BIOME_TINT[0]) / 255);
      d[i + 1] = Math.round((d[i + 1]! * PLAINS_BIOME_TINT[1]) / 255);
      d[i + 2] = Math.round((d[i + 2]! * PLAINS_BIOME_TINT[2]) / 255);
    }
    ctx.putImageData(id, 0, 0);
    return canvas.toDataURL('image/png');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function loadTintedThumbnailDataUrl(src: string, textureName: string): Promise<string> {
  const cacheKey = `${src}|${textureName}`;
  const cached = tintedThumbCache.get(cacheKey);
  if (cached) return cached;
  const promise = renderTintedThumbnailDataUrl(src, textureName);
  tintedThumbCache.set(cacheKey, promise);
  promise.catch(() => {
    tintedThumbCache.delete(cacheKey);
  });
  return promise;
}

const BlockThumb: React.FC<{
  readonly texture: string | null;
  readonly version: MinecraftVersion;
  readonly alt: string;
  readonly muted?: boolean;
}> = ({ texture, version, alt, muted }) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = texture ? getMinecraftTexturePreviewUrl(texture, version) : null;
  const needsTint = texture !== null && shouldApplyBiomeTint(texture);
  const [tintResult, setTintResult] = useState<{ src: string; url: string | null } | null>(null);
  const [cachedResult, setCachedResult] = useState<{ src: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!src || needsTint) return undefined;
    let cancelled = false;
    void readCachedBinary(src)
      .then((bytes) => {
        if (cancelled) return;
        if (bytes) {
          const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
          setCachedResult({ src, url: blobUrl });
        } else {
          setCachedResult({ src, url: null });
        }
      })
      .catch(() => {
        if (!cancelled) setCachedResult({ src, url: null });
      });
    return () => {
      cancelled = true;
    };
  }, [src, needsTint]);

  useEffect(() => {
    if (!src || !needsTint) return undefined;
    let cancelled = false;
    void loadTintedThumbnailDataUrl(src, texture ?? '')
      .then((url) => {
        if (!cancelled) setTintResult({ src, url });
      })
      .catch(() => {
        if (!cancelled) setTintResult({ src, url: null });
      });
    return () => {
      cancelled = true;
    };
  }, [src, needsTint, texture]);

  const tintPending = needsTint && tintResult?.src !== src;
  const tintedUrl = needsTint && tintResult?.src === src ? tintResult.url : null;
  const cachePending = !needsTint && cachedResult?.src !== src;
  const cachedUrl = !needsTint && cachedResult?.src === src ? cachedResult.url : null;
  const displaySrc = needsTint
    ? (tintedUrl ?? (tintPending ? null : src))
    : cachePending
      ? null
      : (cachedUrl ?? src);
  const showFallback = !displaySrc || failedSrc === displaySrc;

  return (
    <span className={`mc-thumb-wrap ${muted ? 'is-muted' : ''}`} aria-hidden="true">
      {showFallback ? (
        <Box size={18} className="mc-thumb-fallback" />
      ) : (
        <img
          key={displaySrc}
          src={displaySrc}
          alt={alt}
          loading="lazy"
          decoding="async"
          className="mc-thumb-img"
          data-texture={texture ?? ''}
          data-thumb-kind={displaySrc.startsWith('data:') ? 'tinted' : 'raw'}
          onError={() => setFailedSrc(displaySrc)}
        />
      )}
    </span>
  );
};

export const MinecraftBrowserModal: React.FC<MinecraftBrowserModalProps> = ({
  isOpen,
  onClose,
  selectedVersion,
  onChangeVersion,
  onSelectBlock,
  onSelectPlayerHead,
  activeBlockId,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('blocks');
  const [searchQuery, setSearchQuery] = useState('');
  const [catalog, setCatalog] = useState<MinecraftBlockCatalogEntry[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [loadingBlockId, setLoadingBlockId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<{ id: string; name: string; message: string } | null>(
    null,
  );
  const loadSeqRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Player Head tab state
  const [headUsername, setHeadUsername] = useState('');
  const [headLoading, setHeadLoading] = useState(false);
  const [headApplying, setHeadApplying] = useState(false);
  const [headError, setHeadError] = useState<string | null>(null);
  const [headResult, setHeadResult] = useState<HeadLookupResult | null>(null);
  const headSeqRef = useRef(0);

  // Mobile swipe-down bottom-sheet state
  const [sheetDragY, setSheetDragY] = useState(0);
  const [isSheetDragging, setIsSheetDragging] = useState(false);
  const [isSheetClosing, setIsSheetClosing] = useState(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    startedAt: number;
  } | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const requestClose = useCallback(() => {
    if (isSheetClosing) return;
    const isMobile =
      typeof window !== 'undefined' &&
      typeof window.innerWidth === 'number' &&
      window.innerWidth < 768;
    if (!isMobile) {
      onClose();
      return;
    }
    setIsSheetClosing(true);
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setIsSheetClosing(false);
      setIsSheetDragging(false);
      setSheetDragY(0);
      dragStateRef.current = null;
      onClose();
    }, 180);
  }, [isSheetClosing, onClose]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  // Close cleanly on Escape when open
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, requestClose]);

  // Reset transient modal state whenever opened; focus search subtly on desktop
  useEffect(() => {
    if (!isOpen) return;
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    headSeqRef.current++;
    dragStateRef.current = null;
    setActiveTab('blocks');
    setLoadError(null);
    setSearchQuery('');
    setLoadingBlockId(null);
    setHeadUsername('');
    setHeadLoading(false);
    setHeadApplying(false);
    setHeadError(null);
    setHeadResult(null);
    setSheetDragY(0);
    setIsSheetDragging(false);
    setIsSheetClosing(false);
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      const id = window.setTimeout(() => searchInputRef.current?.focus(), 30);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [isOpen]);

  // Fetch version catalog dynamically
  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    setIsLoadingCatalog(true);
    setCatalogError(null);
    // Clear previous version entries immediately so stale preview textures never request
    // non-existent paths from the newly selected Minecraft version while its catalog loads.
    setCatalog([]);

    fetchMinecraftBlockCatalog(selectedVersion)
      .then((entries) => {
        if (cancelled) return;
        setCatalog(entries);
        setIsLoadingCatalog(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg =
          err instanceof Error ? err.message : 'Unable to reach Minecraft asset CDN.';
        setCatalogError(msg);
        setCatalog([]);
        setIsLoadingCatalog(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedVersion, reloadTick]);

  const handleChooseBlock = useCallback(
    async (modelId: string, displayName: string) => {
      const cleanId = normalizeModelId(modelId);
      if (!cleanId) return;
      const seq = ++loadSeqRef.current;
      setLoadingBlockId(cleanId);
      setLoadError(null);
      await yieldForPaintFrame();

      try {
        const faces = await loadMinecraftBlockFaces(cleanId, selectedVersion, 256);
        if (seq !== loadSeqRef.current) return;
        setLoadingBlockId(null);
        onSelectBlock({
          id: cleanId,
          name: displayName,
          version: selectedVersion,
          faces,
        });
        onClose();
      } catch (err: unknown) {
        if (seq !== loadSeqRef.current) return;
        setLoadingBlockId(null);
        setLoadError({
          id: cleanId,
          name: displayName,
          message:
            err instanceof Error
              ? err.message
              : `Could not load "${cleanId}" from Minecraft ${selectedVersion} CDN.`,
        });
      }
    },
    [selectedVersion, onSelectBlock, onClose],
  );

  const handleFetchPlayerHead = useCallback(
    async (rawUsername?: string) => {
      const username = (rawUsername ?? headUsername).trim();
      if (!username) {
        setHeadError('Enter a Minecraft username.');
        return;
      }
      const seq = ++headSeqRef.current;
      setHeadLoading(true);
      setHeadError(null);
      await yieldForPaintFrame();
      try {
        let fetched: PlayerHeadLookupResult;
        try {
          fetched = await fetchMinecraftPlayerHead(username, 256);
        } catch (primaryErr: unknown) {
          const canFallback =
            primaryErr instanceof PlayerHeadError &&
            (primaryErr.kind === 'rate_limited' ||
              primaryErr.kind === 'network' ||
              primaryErr.kind === 'server');
          if (!canFallback) throw primaryErr;
          try {
            fetched = await fetchMinecraftPlayerHeadFromSkinService(username, 256);
          } catch (fallbackErr: unknown) {
            if (fallbackErr instanceof PlayerHeadError && fallbackErr.kind === 'not_found') {
              throw fallbackErr;
            }
            throw primaryErr;
          }
        }
        if (seq !== headSeqRef.current) return;
        setHeadResult({ username: fetched.username, faces: fetched.faces });
        setHeadUsername(fetched.username);
      } catch (err: unknown) {
        if (seq !== headSeqRef.current) return;
        setHeadResult(null);
        setHeadError(
          err instanceof PlayerHeadError || err instanceof Error
            ? err.message
            : 'Could not load that player head. Try again or upload a skin PNG.',
        );
      } finally {
        if (seq === headSeqRef.current) setHeadLoading(false);
      }
    },
    [headUsername],
  );

  const handleSkinFileChange = useCallback(async (file: File | null) => {
    if (!file) return;
    const seq = ++headSeqRef.current;
    setHeadLoading(true);
    setHeadError(null);
    await yieldForPaintFrame();
    try {
      const skin = await decodeSkinFileToRgba(file);
      const faces = composePlayerHeadFaces(skin, 256);
      if (seq !== headSeqRef.current) return;
      const baseName = file.name.replace(/\.[^.]+$/, '').trim() || 'Custom Skin';
      setHeadResult({ username: baseName, faces });
      setHeadUsername(baseName);
    } catch (err: unknown) {
      if (seq !== headSeqRef.current) return;
      setHeadResult(null);
      setHeadError(
        err instanceof Error ? err.message : 'Could not decode that skin PNG.',
      );
    } finally {
      if (seq === headSeqRef.current) setHeadLoading(false);
    }
  }, []);

  const headPreviewItems = useMemo(() => {
    if (!headResult) return [];
    return HEAD_PREVIEW_ORDER.map(({ face, label }) => ({
      face,
      label,
      dataUrl: rgbaBufferToPngDataUrl(headResult.faces[face]),
    }));
  }, [headResult]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const normalizedExactId = useMemo(
    () =>
      normalizedQuery
        .replace(/^minecraft:/, '')
        .replace(/\s+/g, '_')
        .replace(/[^a-z0-9_/-]/g, ''),
    [normalizedQuery],
  );

  // Ignore catalog entries left over from the previous version during the render before
  // the fetch effect clears state, preventing stale preview-texture requests.
  const versionCatalog = useMemo(
    () => catalog.filter((entry) => entry.version === selectedVersion),
    [catalog, selectedVersion],
  );

  const filteredCatalog = useMemo(() => {
    if (!normalizedQuery) return versionCatalog;
    const spaced = normalizedQuery.replace(/[_-]+/g, ' ').trim();
    return versionCatalog.filter(
      (entry) =>
        entry.name.toLowerCase().includes(normalizedQuery) ||
        entry.id.toLowerCase().includes(normalizedQuery) ||
        entry.id.replace(/_/g, ' ').toLowerCase().includes(spaced),
    );
  }, [versionCatalog, normalizedQuery]);

  // Only surface exact model-ID fallback when the catalog search has zero matches.
  const showExactIdAction =
    normalizedExactId.length > 0 &&
    !isLoadingCatalog &&
    !catalogError &&
    filteredCatalog.length === 0;

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (typeof window === 'undefined' || window.innerWidth >= 768) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('button, input, select, textarea, a, label')) return;
    dragStateRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startedAt: performance.now(),
    };
    setIsSheetDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture is best-effort (synthetic pointer events in tests)
    }
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dy = Math.max(0, e.clientY - drag.startY);
    setSheetDragY(dy);
  };

  const finishHeaderDrag = (e: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    setIsSheetDragging(false);
    if (cancelled) {
      setSheetDragY(0);
      return;
    }
    const dy = Math.max(0, e.clientY - drag.startY);
    const dt = Math.max(1, performance.now() - drag.startedAt);
    if (dy > 80 || (dy > 24 && dy / dt > 0.55)) {
      requestClose();
    } else {
      setSheetDragY(0);
    }
  };

  if (!isOpen) return null;

  const cardTransform = isSheetClosing
    ? 'translateY(100%)'
    : sheetDragY > 0
      ? `translateY(${sheetDragY}px)`
      : undefined;

  return (
    <div
      className="mc-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mc-modal-title"
      data-testid="mc-browser-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        className={`mc-modal-card ${isSheetDragging ? 'is-dragging' : ''} ${
          isSheetClosing ? 'is-closing' : ''
        }`}
        style={cardTransform ? { transform: cardTransform } : undefined}
        data-testid="mc-modal-card"
      >
        <header
          className="mc-modal-header"
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={(e) => finishHeaderDrag(e, false)}
          onPointerCancel={(e) => finishHeaderDrag(e, true)}
        >
          <div className="mc-sheet-handle-zone" data-testid="mc-sheet-handle" aria-hidden="true">
            <span className="mc-sheet-handle" />
          </div>
          <div className="mc-header-main">
            <div className="mc-modal-title-group">
              <h2 id="mc-modal-title" className="mc-modal-title">
                Minecraft Blocks &amp; Heads
              </h2>
              <span className="mc-modal-subtitle">
                {activeTab === 'blocks'
                  ? 'Pick any block to wrap and print'
                  : 'Wrap any Minecraft Java player head'}
              </span>
            </div>

            <div className="mc-modal-tabs" role="tablist" aria-label="Minecraft library source">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'blocks'}
                data-testid="mc-tab-blocks"
                className={`mc-tab-btn ${activeTab === 'blocks' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('blocks')}
              >
                Blocks
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'head'}
                data-testid="mc-tab-head"
                className={`mc-tab-btn ${activeTab === 'head' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('head')}
              >
                Player Head
              </button>
            </div>

            <button
              type="button"
              className="mc-close-btn"
              data-testid="mc-modal-close"
              aria-label="Close Minecraft Blocks & Heads"
              onClick={requestClose}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {activeTab === 'blocks' ? (
          <>
            <div className="mc-search-bar">
              <div className="mc-search-field">
                <Search size={15} className="mc-search-icon" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="search"
                  data-testid="mc-block-search"
                  className="mc-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={`Search ${selectedVersion} cubic blocks or type exact model ID...`}
                  aria-label="Search Minecraft blocks"
                  autoComplete="off"
                  spellCheck={false}
                />
                {searchQuery.length > 0 && (
                  <button
                    type="button"
                    className="mc-search-clear"
                    data-testid="mc-search-clear"
                    aria-label="Clear block search"
                    onClick={() => setSearchQuery('')}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className="mc-version-group" role="group" aria-label="Minecraft version">
                {MINECRAFT_VERSIONS.map((ver) => {
                  const active = selectedVersion === ver.id;
                  return (
                    <button
                      key={ver.id}
                      type="button"
                      data-testid={`mc-version-${ver.id}`}
                      aria-pressed={active}
                      className={`mc-version-btn ${active ? 'is-active' : ''}`}
                      onClick={() => {
                        loadSeqRef.current++;
                        setLoadingBlockId(null);
                        setLoadError(null);
                        onChangeVersion(ver.id);
                      }}
                    >
                      <span>{ver.label}</span>
                      {ver.subtitle && <span className="mc-version-sub">{ver.subtitle}</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            {loadError && (
              <div className="mc-error-banner" role="alert" data-testid="mc-load-error">
                <AlertCircle size={15} className="mc-error-icon" />
                <div className="mc-error-body">
                  <strong>Failed to load {loadError.name}</strong>
                  <span>{loadError.message}</span>
                </div>
                <div className="mc-error-actions">
                  <button
                    type="button"
                    className="mc-btn-sm"
                    onClick={() => void handleChooseBlock(loadError.id, loadError.name)}
                  >
                    <RefreshCw size={12} />
                    <span>Retry</span>
                  </button>
                  <button
                    type="button"
                    className="mc-btn-sm mc-btn-ghost"
                    onClick={() => setLoadError(null)}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            <div className="mc-modal-body" data-testid="mc-modal-body">
              {normalizedQuery.length === 0 && (
                <section className="mc-section" aria-labelledby="mc-featured-heading">
                  <div className="mc-section-header">
                    <h3 id="mc-featured-heading" className="mc-section-title">
                      Featured Blocks
                    </h3>
                    <span className="mc-section-meta">
                      {FEATURED_MINECRAFT_BLOCKS.length} signature cubes
                    </span>
                  </div>

                  <div className="mc-featured-grid" data-testid="mc-featured-grid">
                    {FEATURED_MINECRAFT_BLOCKS.map((item) => {
                      const modelId = item.models[selectedVersion];
                      const previewTex = item.previewTextures[selectedVersion];
                      const isUnavailable = modelId === null;
                      const isLoading = modelId !== null && loadingBlockId === modelId;
                      const isActive =
                        modelId !== null && activeBlockId != null && activeBlockId === modelId;

                      return (
                        <button
                          key={item.key}
                          type="button"
                          data-testid={`mc-featured-${item.key}`}
                          disabled={isUnavailable || loadingBlockId !== null}
                          className={`mc-tile ${isActive ? 'is-active' : ''} ${
                            isUnavailable ? 'is-unavailable' : ''
                          } ${isLoading ? 'is-loading' : ''}`}
                          title={
                            isUnavailable
                              ? `${item.name} requires Minecraft ${item.minVersion}+`
                              : `${item.name} (${modelId})`
                          }
                          onClick={() => {
                            if (modelId) void handleChooseBlock(modelId, item.name);
                          }}
                        >
                          <BlockThumb
                            texture={previewTex}
                            version={selectedVersion}
                            alt={item.name}
                            muted={isUnavailable}
                          />
                          <span className="mc-tile-label">{item.name}</span>
                          {isUnavailable ? (
                            <span className="mc-badge mc-badge--muted">{item.minVersion}+</span>
                          ) : isLoading ? (
                            <span className="mc-tile-status">
                              <Loader2 size={12} className="mc-spin" />
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              <section className="mc-section" aria-labelledby="mc-all-heading">
                <div className="mc-section-header">
                  <h3 id="mc-all-heading" className="mc-section-title">
                    All Cubic Blocks
                  </h3>
                  <span className="mc-section-meta">
                    {isLoadingCatalog
                      ? 'Loading...'
                      : normalizedQuery
                        ? `${filteredCatalog.length} / ${versionCatalog.length}`
                        : `${versionCatalog.length} blocks`}
                  </span>
                </div>

                {isLoadingCatalog ? (
                  <div className="mc-status-box" data-testid="mc-catalog-loading">
                    <Loader2 size={18} className="mc-spin" />
                    <span>Fetching Minecraft {selectedVersion} cubic block catalog...</span>
                  </div>
                ) : catalogError ? (
                  <div className="mc-status-box mc-status-box--error" data-testid="mc-catalog-error">
                    <AlertCircle size={18} />
                    <div className="mc-status-text">
                      <strong>Offline or CDN unreachable</strong>
                      <span>{catalogError}</span>
                    </div>
                    <button
                      type="button"
                      className="mc-btn-sm"
                      onClick={() => setReloadTick((t) => t + 1)}
                    >
                      <RefreshCw size={12} />
                      <span>Retry</span>
                    </button>
                  </div>
                ) : (
                  <div className="mc-all-grid" data-testid="mc-all-blocks-grid">
                    {filteredCatalog.length === 0 ? (
                      <div className="mc-empty-note">
                        No catalog entries matched &ldquo;{searchQuery.trim()}&rdquo;. Try another
                        search or load an exact block model ID below.
                      </div>
                    ) : (
                      filteredCatalog.map((entry) => {
                        const isLoading = loadingBlockId === entry.id;
                        const isActive = activeBlockId != null && activeBlockId === entry.id;
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            data-testid={`mc-block-${entry.id}`}
                            disabled={loadingBlockId !== null}
                            className={`mc-tile mc-tile--catalog ${isActive ? 'is-active' : ''} ${
                              isLoading ? 'is-loading' : ''
                            }`}
                            title={`${entry.name} (${entry.id})`}
                            onClick={() => void handleChooseBlock(entry.id, entry.name)}
                          >
                            <BlockThumb
                              texture={entry.previewTexture}
                              version={selectedVersion}
                              alt={entry.name}
                            />
                            <span className="mc-tile-label">{entry.name}</span>
                            <span className="mc-tile-id">{entry.id}</span>
                            {isLoading && (
                              <span className="mc-tile-status">
                                <Loader2 size={12} className="mc-spin" />
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}

                {showExactIdAction && (
                  <button
                    type="button"
                    data-testid="mc-load-exact-id"
                    className="mc-exact-btn"
                    disabled={loadingBlockId !== null}
                    onClick={() =>
                      void handleChooseBlock(
                        normalizedExactId,
                        formatMinecraftBlockName(normalizedExactId),
                      )
                    }
                  >
                    <Box size={15} />
                    <span>
                      Load exact block model ID: <code>{normalizedExactId}</code>
                    </span>
                    {loadingBlockId === normalizedExactId && (
                      <Loader2 size={13} className="mc-spin" />
                    )}
                  </button>
                )}
              </section>
            </div>
          </>
        ) : (
          <div className="mc-modal-body mc-head-body" data-testid="mc-modal-body">
            <section className="mc-head-panel" aria-label="Minecraft Player Head Generator">
              <p className="mc-head-intro">
                Look up any Java Edition username to slice their 8&times;8 head faces with the
                hat/hair overlay aligned across all six cube faces.
              </p>

              <form
                className="mc-head-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleFetchPlayerHead();
                }}
              >
                <label className="mc-head-label" htmlFor="mc-head-username-input">
                  Minecraft Java username
                </label>
                <div className="mc-head-input-row">
                  <input
                    id="mc-head-username-input"
                    type="text"
                    data-testid="mc-head-username"
                    className="mc-head-input"
                    value={headUsername}
                    onChange={(e) => setHeadUsername(e.target.value)}
                    placeholder="e.g. Notch"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={headLoading}
                  />
                  <button
                    type="submit"
                    className="mc-btn-primary mc-head-load-btn"
                    data-testid="mc-head-load"
                    disabled={headLoading || headUsername.trim().length === 0}
                  >
                    {headLoading ? (
                      <Loader2 size={14} className="mc-spin" />
                    ) : (
                      <User size={14} />
                    )}
                    <span>{headLoading ? 'Loading…' : 'Load Head'}</span>
                  </button>
                </div>
              </form>

              <div className="mc-head-chips">
                <span>Try:</span>
                {HEAD_EXAMPLE_USERS.map((name) => (
                  <button
                    key={name}
                    type="button"
                    className="mc-chip"
                    data-testid={`mc-head-example-${name}`}
                    disabled={headLoading}
                    onClick={() => {
                      setHeadUsername(name);
                      void handleFetchPlayerHead(name);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>

              <div className="mc-head-upload-row">
                <label className="mc-head-upload-btn">
                  <Upload size={13} />
                  <span>Upload skin PNG</span>
                  <input
                    type="file"
                    accept="image/png"
                    data-testid="mc-head-file"
                    className="mc-head-file-input"
                    onChange={(e) => {
                      const file = e.target.files && e.target.files[0];
                      void handleSkinFileChange(file ?? null);
                      e.target.value = '';
                    }}
                  />
                </label>
                <span className="mc-head-upload-hint">64&times;64 or legacy 64&times;32 skin</span>
              </div>

              {headLoading && (
                <div className="mc-head-status" role="status" data-testid="mc-head-loading">
                  <Loader2 size={14} className="mc-spin" />
                  <span>Fetching skin &amp; compositing 6 head faces…</span>
                </div>
              )}

              {headError && (
                <div className="mc-head-error" role="alert" data-testid="mc-head-error">
                  <AlertCircle size={15} className="mc-error-icon" />
                  <span>{headError}</span>
                </div>
              )}

              {headResult && (
                <div className="mc-head-result" data-testid="mc-head-preview">
                  <div className="mc-head-result-head">
                    <span className="mc-head-result-name">{headResult.username}</span>
                    <span className="mc-head-result-meta">6 faces · hat overlay composited</span>
                  </div>
                  <div className="mc-head-faces-grid">
                    {headPreviewItems.map((item) => (
                      <div key={item.face} className="mc-head-face">
                        <img
                          src={item.dataUrl}
                          alt={`${headResult.username} ${item.label} head face preview`}
                          className="mc-head-face-img"
                          data-testid={`mc-head-face-${item.face}`}
                        />
                        <span className="mc-head-face-label">{item.label}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mc-head-apply-row">
                    <button
                      type="button"
                      className="mc-btn-primary mc-head-apply-btn"
                      data-testid="mc-head-apply"
                      disabled={headLoading || headApplying}
                      onClick={() => {
                        if (headLoading || headApplying) return;
                        setHeadApplying(true);
                        void (async () => {
                          await yieldForPaintFrame();
                          onSelectPlayerHead({
                            username: headResult.username,
                            faces: headResult.faces,
                          });
                          requestClose();
                        })();
                      }}
                    >
                      {headApplying ? (
                        <Loader2 size={14} className="mc-spin" />
                      ) : (
                        <Check size={14} />
                      )}
                      <span>{headApplying ? 'Applying…' : 'Use This Head'}</span>
                    </button>
                    <span className="mc-head-hint">
                      Wraps pixel-crisp with the seam-free front and blowhole aligned to the head.
                    </span>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
