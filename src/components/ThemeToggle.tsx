'use client';

import { useSyncExternalStore } from 'react';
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

function getSnapshot(): Theme {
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
