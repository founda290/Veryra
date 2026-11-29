'use client';

import { useMemo, useRef, useState } from 'react';
import { IconZoomIn, IconZoomOut, IconRefresh, IconExternal } from './icons';
import { Button, Chip } from './ui';

export interface DetectedSection {
  id: string;
  sectionType: string;
  selectorReference: string;
  boundingBox: { x: number; y: number; width: number; height: number };
  confidence: number;
}

export interface RegionSelection {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Image viewer with zoom, pan-free fit modes, detected-section overlays,
 * manual region selection and an optional single-section isolate mode.
 * Coordinates are reported in CSS pixels of the original capture.
 */
export function ScreenshotViewer({
  src,
  alt,
  sections = [],
  selectedSectionId,
  onSelectSection,
  onRegionSelected,
  width,
  height,
  deviceScaleFactor = 1,
  isolateSection,
  reloadKey = 0,
}: {
  src: string;
  alt: string;
  sections?: DetectedSection[];
  selectedSectionId?: string | null;
  onSelectSection?: (id: string | null) => void;
  onRegionSelected?: (region: RegionSelection | null) => void;
  width: number;
  height: number;
  deviceScaleFactor?: number;
  isolateSection?: boolean;
  reloadKey?: number;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [zoom, setZoom] = useState(1);
  const [mode, setMode] = useState<'fit' | 'actual'>('fit');
  const [regionMode, setRegionMode] = useState(false);
  const [draft, setDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [region, setRegion] = useState<RegionSelection | null>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);

  const imgSrc = `${src}${src.includes('?') ? '&' : '?'}t=${reloadKey}`;

  // Load state is keyed to the source and adjusted during render (React's
  // documented pattern) so a new capture never shows the previous one's state.
  const [loadState, setLoadState] = useState({ for: imgSrc, loaded: false, failed: false });
  if (loadState.for !== imgSrc) setLoadState({ for: imgSrc, loaded: false, failed: false });
  const loaded = loadState.loaded && loadState.for === imgSrc;
  const failed = loadState.failed && loadState.for === imgSrc;

  // Leaving region mode discards an in-progress selection.
  const [wasRegionMode, setWasRegionMode] = useState(regionMode);
  if (regionMode !== wasRegionMode) {
    setWasRegionMode(regionMode);
    if (!regionMode) setDraft(null);
  }

  // The rendered image size, measured when it loads. Reading imgRef during
  // render would be undefined on first paint and would never trigger a
  // re-render, so section overlays could be positioned against a stale box.
  const [rendered, setRendered] = useState({ width: 0, height: 0 });

  const scale = deviceScaleFactor || 1;
  const cssWidth = useMemo(() => (width ? width / scale : 0), [width, scale]);

  function toImageCoords(clientX: number, clientY: number) {
    const img = imgRef.current;
    if (!img) return { x: 0, y: 0 };
    const rect = img.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * cssWidth;
    const y = ((clientY - rect.top) / rect.height) * (height / scale);
    return { x: Math.max(0, x), y: Math.max(0, y) };
  }

  const visible = isolateSection && selectedSectionId ? sections.filter((s) => s.id === selectedSectionId) : sections;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="ghost" size="sm" onClick={() => setZoom((z) => Math.max(0.15, +(z - 0.15).toFixed(2)))} aria-label="Zoom out">
          <IconZoomOut size={14} />
        </Button>
        <span className="mono w-12 text-center text-xs">{Math.round(zoom * 100)}%</span>
        <Button variant="ghost" size="sm" onClick={() => setZoom((z) => Math.min(6, +(z + 0.15).toFixed(2)))} aria-label="Zoom in">
          <IconZoomIn size={14} />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setMode('fit');
            setZoom(1);
          }}
          aria-label="Reset zoom"
        >
          <IconRefresh size={14} />
        </Button>
        <Chip active={mode === 'actual'} onClick={() => setMode(mode === 'actual' ? 'fit' : 'actual')}>
          {mode === 'actual' ? '1:1 pixels' : 'fit'}
        </Chip>
        {onRegionSelected ? (
          <Chip
            active={regionMode}
            onClick={() => {
              setRegionMode(!regionMode);
              if (regionMode) {
                setRegion(null);
                onRegionSelected(null);
              }
            }}
          >
            {regionMode ? 'selecting region…' : 'manual region'}
          </Chip>
        ) : null}
        {region ? (
          <span className="mono text-xs" style={{ color: 'var(--color-accent)' }}>
            region {Math.round(region.width)}×{Math.round(region.height)} @ {Math.round(region.x)},{Math.round(region.y)}
          </span>
        ) : null}
        {cssWidth ? (
          <span className="mono ml-auto text-xs text-muted">
            {Math.round(cssWidth)}×{Math.round(height / scale)} CSS px · {width}×{height} device px · {scale}×
          </span>
        ) : null}
      </div>

      <div
        ref={wrapRef}
        className="relative min-h-0 flex-1 overflow-auto rounded-md border"
        style={{ borderColor: 'var(--color-border)', background: 'var(--color-bg)' }}
      >
        <div className="relative inline-block" style={{ minWidth: '100%' }}>
          <img
            ref={imgRef}
            src={imgSrc}
            alt={alt}
            onLoad={(e) => {
              const el = e.currentTarget;
              setRendered({ width: el.clientWidth, height: el.clientHeight });
              setLoadState((prev) => ({ ...prev, loaded: true, failed: false }));
            }}
            onError={() => setLoadState((prev) => ({ ...prev, failed: true, loaded: false }))}
            draggable={false}
            className="block select-none"
            style={{
              width: mode === 'fit' ? '100%' : undefined,
              maxWidth: mode === 'fit' ? '100%' : undefined,
              transform: mode === 'fit' && zoom !== 1 ? `scale(${zoom})` : undefined,
              transformOrigin: 'top left',
              height: 'auto',
              imageRendering: zoom > 2 ? 'pixelated' : 'auto',
            }}
            onPointerDown={(e) => {
              if (!regionMode) return;
              const p = toImageCoords(e.clientX, e.clientY);
              dragStart.current = p;
              setDraft({ x: p.x, y: p.y, w: 0, h: 0 });
              (e.target as HTMLElement).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!regionMode || !dragStart.current) return;
              const p = toImageCoords(e.clientX, e.clientY);
              const s = dragStart.current;
              setDraft({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
            }}
            onPointerUp={() => {
              if (!regionMode || !draft) {
                dragStart.current = null;
                return;
              }
              dragStart.current = null;
              if (draft.w < 8 || draft.h < 8) {
                setDraft(null);
                return;
              }
              const next = { x: draft.x, y: draft.y, width: draft.w, height: draft.h };
              setRegion(next);
              setDraft(null);
              onRegionSelected?.(next);
            }}
          />
          {loaded && !failed ? (
            <div className="pointer-events-none absolute inset-0" style={{ width: rendered.width || undefined, height: rendered.height || undefined }}>
              {visible.map((s) => {
                const left = (s.boundingBox.x / cssWidth) * 100;
                const top = (s.boundingBox.y / (height / scale)) * 100;
                const w = (s.boundingBox.width / cssWidth) * 100;
                const h = (s.boundingBox.height / (height / scale)) * 100;
                const selected = selectedSectionId === s.id;
                return (
                  <div
                    key={s.id}
                    className="section-overlay pointer-events-auto"
                    data-selected={selected}
                    style={{ left: `${left}%`, top: `${top}%`, width: `${w}%`, height: `${h}%` }}
                    role="button"
                    tabIndex={0}
                    aria-pressed={selected}
                    aria-label={`${s.sectionType} section, ${Math.round(s.confidence * 100)}% detection confidence. Select to inspect.`}
                    onClick={() => onSelectSection?.(selected ? null : s.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectSection?.(selected ? null : s.id);
                      }
                    }}
                  >
                    <span>
                      {s.sectionType} · {Math.round(s.confidence * 100)}%
                    </span>
                  </div>
                );
              })}
              {draft ? (
                <div
                  className="absolute border"
                  style={{
                    left: `${(draft.x / cssWidth) * 100}%`,
                    top: `${(draft.y / (height / scale)) * 100}%`,
                    width: `${(draft.w / cssWidth) * 100}%`,
                    height: `${(draft.h / (height / scale)) * 100}%`,
                    borderColor: 'var(--color-accent)',
                    background: 'rgba(143,174,150,0.18)',
                  }}
                />
              ) : null}
            </div>
          ) : null}
          {!loaded && !failed ? (
            <div className="absolute inset-0 flex items-center justify-center" style={{ background: 'var(--color-bg-2)' }}>
              <span className="mono text-xs text-muted pulse">Loading capture…</span>
            </div>
          ) : null}
          {failed ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center" style={{ background: 'var(--color-bg-2)' }}>
              <span className="text-sm" style={{ color: 'var(--color-error)' }}>
                This image could not be loaded.
              </span>
              <span className="text-xs text-muted">
                It may have expired (temporary captures are deleted after their TTL) or the object is missing from storage.
              </span>
              <a className="mono text-xs underline" style={{ color: 'var(--color-accent)' }} href={src} target="_blank" rel="noreferrer">
                <IconExternal size={11} className="inline" /> open raw URL
              </a>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
