'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { IconMoon, IconSun } from './icons';

const KEY = 'veyra-theme';
type Theme = 'dark' | 'light';

/**
 * The theme lives outside React: in localStorage and on <html data-theme>.
 * useSyncExternalStore is the supported way to render from such a store, and it
 * avoids the hydration mismatch (and the setState-in-effect) a local useState
 * copy would need.
 */
const listeners = new Set<() => void>();

function readStored(): Theme | null {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null; // storage blocked (private mode) — fall back to the preference
  }
}

function prefersLight(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches;
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: light)') : null;
  media?.addEventListener?.('change', onChange);
  return () => {
    listeners.delete(onChange);
    media?.removeEventListener?.('change', onChange);
  };
}

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark';
}

/**
 * The painted theme — `<html data-theme>` — is the source of truth, not the
 * stored preference. Reading storage here was a real bug: when the two disagreed
 * (a blocked or stale pre-paint bootstrap) the button announced "switch to dark"
 * while the page was already dark, so the first click appeared to do nothing.
 * Falling back to storage keeps a fresh document correct before the bootstrap runs.
 */
function getSnapshot(): Theme {
  const painted = document.documentElement.dataset.theme;
  if (isTheme(painted)) return painted;
  return readStored() ?? (prefersLight() ? 'light' : 'dark');
}

/** Server render has no storage or media queries: the document ships dark. */
function getServerSnapshot(): Theme {
  return 'dark';
}

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    /* storage blocked */
  }
  for (const listener of listeners) listener();
}

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';

  // Recover a stored preference if the pre-paint bootstrap did not run (blocked
  // script, a document restored from cache, or a browser that disabled it). The
  // DOM is the source of truth, so this can only ever move the page towards the
  // user's own choice — never into an inconsistent state.
  useEffect(() => {
    const stored = readStored();
    if (stored && document.documentElement.dataset.theme !== stored) apply(stored);
  }, []);

  return (
    <button
      type="button"
      onClick={() => apply(next)}
      className="btn btn-ghost h-8 w-8 p-0"
      aria-label={`Switch to ${next} theme`}
      title={`Current: ${theme} — switch to ${next}`}
    >
      {theme === 'dark' ? <IconSun size={15} /> : <IconMoon size={15} />}
    </button>
  );
}
