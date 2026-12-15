import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Box, Loader2, RefreshCw, Search, X } from 'lucide-react';
import type { CubeTextureFaces } from '../baker/index.ts';
import {
  FEATURED_MINECRAFT_BLOCKS,
  MINECRAFT_VERSIONS,
  fetchMinecraftBlockCatalog,
  formatMinecraftBlockName,
  getMinecraftTexturePreviewUrl,
  loadMinecraftBlockFaces,
  normalizeModelId,
  type MinecraftBlockCatalogEntry,
  type MinecraftVersion,
} from '../presets/minecraftCdn.ts';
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
  activeBlockId?: string | null;
}

const BlockThumb: React.FC<{
  readonly texture: string | null;
  readonly version: MinecraftVersion;
  readonly alt: string;
  readonly muted?: boolean;
}> = ({ texture, version, alt, muted }) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = texture ? getMinecraftTexturePreviewUrl(texture, version) : null;
  const showFallback = !src || failedSrc === src;

  return (
    <span className={`mc-thumb-wrap ${muted ? 'is-muted' : ''}`} aria-hidden="true">
      {showFallback ? (
        <Box size={18} className="mc-thumb-fallback" />
      ) : (
        <img
          key={src}
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          className="mc-thumb-img"
          onError={() => setFailedSrc(src)}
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
  activeBlockId,
}) => {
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

  // Close cleanly on Escape when open
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  // Reset prior search/error and focus search input subtly on desktop open
  useEffect(() => {
    if (!isOpen) return;
    setLoadError(null);
    setSearchQuery('');
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      const id = window.setTimeout(() => searchInputRef.current?.focus(), 30);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [isOpen]);

  // Fetch version catalog dynamically
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setIsLoadingCatalog(true);
    setCatalogError(null);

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

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const normalizedExactId = useMemo(
    () =>
      normalizedQuery
        .replace(/^minecraft:/, '')
        .replace(/\s+/g, '_')
        .replace(/[^a-z0-9_/-]/g, ''),
    [normalizedQuery],
  );

  const filteredCatalog = useMemo(() => {
    if (!normalizedQuery) return catalog;
    const spaced = normalizedQuery.replace(/_/g, ' ');
    return catalog.filter(
      (entry) =>
        entry.name.toLowerCase().includes(normalizedQuery) ||
        entry.id.toLowerCase().includes(normalizedQuery) ||
        entry.id.replace(/_/g, ' ').toLowerCase().includes(spaced),
    );
  }, [catalog, normalizedQuery]);

  const showExactIdAction =
    normalizedExactId.length > 0 &&
    !filteredCatalog.some((entry) => entry.id === normalizedExactId);

  if (!isOpen) return null;

  return (
    <div
      className="mc-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mc-modal-title"
      data-testid="mc-browser-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="mc-modal-card">
        <header className="mc-modal-header">
          <div className="mc-modal-title-group">
            <h2 id="mc-modal-title" className="mc-modal-title">
              Minecraft Block Library
            </h2>
            <span className="mc-modal-subtitle">
              Pick any block to wrap and print
            </span>
          </div>

          <div className="mc-header-controls">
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

            <button
              type="button"
              className="mc-close-btn"
              data-testid="mc-modal-close"
              aria-label="Close Minecraft Block Library"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        </header>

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
                aria-label="Clear block search"
                onClick={() => setSearchQuery('')}
              >
                <X size={13} />
              </button>
            )}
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

        <div className="mc-modal-body">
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
                    ? `${filteredCatalog.length} / ${catalog.length}`
                    : `${catalog.length} blocks`}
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
                    No catalog entries matched &ldquo;{searchQuery.trim()}&rdquo;. Use the exact
                    block model loader below to try any raw Minecraft model ID directly.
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
      </div>
    </div>
  );
};
