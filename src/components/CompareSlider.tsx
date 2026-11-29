'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { IconCompare } from './icons';

/**
 * Drag comparison slider: bottom layer = "after", top layer = "before" clipped
 * by the handle position. Keyboard operable (←/→, Home/End) and touch friendly.
 */
export function CompareSlider({
  beforeSrc,
  afterSrc,
  beforeLabel,
  afterLabel,
  aspectHint,
}: {
  beforeSrc: string;
  afterSrc: string;
  beforeLabel: string;
  afterLabel: string;
  aspectHint?: string;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(50);
  const dragging = useRef(false);
  const [loaded, setLoaded] = useState({ before: false, after: false });
  // Frame width comes from a ResizeObserver subscription (state, not a ref read
  // during render) so the clipped "before" layer is sized correctly on the first
  // paint and after every layout change.
  const [frameWidth, setFrameWidth] = useState(0);

  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setFrameWidth((prev) => (Math.abs(prev - width) > 0.5 ? width : prev));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const setFromClientX = useCallback((clientX: number) => {
    const el = frameRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const next = ((clientX - rect.left) / rect.width) * 100;
    setPos(Math.max(0, Math.min(100, next)));
  }, []);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (dragging.current) {
        e.preventDefault();
        setFromClientX(e.clientX);
      }
    };
    const up = () => {
      dragging.current = false;
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [setFromClientX]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-2">
          <IconCompare size={15} />
          <span className="mono text-xs">{beforeLabel}</span>
          <span className="text-muted">vs</span>
          <span className="mono text-xs" style={{ color: 'var(--color-accent)' }}>
            {afterLabel}
          </span>
        </div>
        {aspectHint ? <span className="mono text-xs text-muted">{aspectHint}</span> : null}
      </div>

      <div
        ref={frameRef}
        className="compare-frame panel relative select-none"
        onPointerDown={(e) => {
          dragging.current = true;
          setFromClientX(e.clientX);
        }}
      >
        <img src={afterSrc} alt={`${afterLabel} — proposed design`} onLoad={() => setLoaded((l) => ({ ...l, after: true }))} />
        <div className="compare-top" style={{ width: `${pos}%` }}>
          <img
            src={beforeSrc}
            alt={`${beforeLabel} — original capture`}
            style={{ width: frameWidth ? `${frameWidth}px` : '100%', maxWidth: 'none' }}
            onLoad={(e) => {
              if (!frameWidth) setFrameWidth(e.currentTarget.parentElement?.clientWidth ?? 0);
              setLoaded((l) => ({ ...l, before: true }));
            }}
          />
          <span
            className="mono absolute left-2 top-2 rounded px-1.5 py-0.5 text-[10px]"
            style={{ background: 'rgba(16,19,16,0.82)', color: 'var(--color-text)' }}
          >
            {beforeLabel}
          </span>
        </div>
        <span
          className="mono absolute right-2 top-2 rounded px-1.5 py-0.5 text-[10px]"
          style={{ background: 'rgba(16,19,16,0.82)', color: 'var(--color-accent)' }}
        >
          {afterLabel}
        </span>
        <div
          className="compare-handle"
          style={{ left: `${pos}%` }}
          role="slider"
          tabIndex={0}
          aria-label="Comparison position"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pos)}
          aria-valuetext={`${Math.round(pos)}% original visible`}
          onPointerDown={(e) => {
            e.stopPropagation();
            dragging.current = true;
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              setPos((p) => Math.max(0, p - 4));
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              setPos((p) => Math.min(100, p + 4));
            } else if (e.key === 'Home') {
              e.preventDefault();
              setPos(0);
            } else if (e.key === 'End') {
              e.preventDefault();
              setPos(100);
            }
          }}
        />
        {!loaded.before || !loaded.after ? (
          <div className="absolute inset-0 flex items-center justify-center" style={{ background: 'var(--color-bg-2)' }}>
            <span className="mono text-xs text-muted">Loading comparison…</span>
          </div>
        ) : null}
      </div>
      <p className="text-xs text-muted">Drag the handle or use ←/→ keys. Both images are captured at matching viewport dimensions and device scale.</p>
    </div>
  );
}
