'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconSearch, IconScan, IconFolder, IconExport, IconShield, IconSpark } from './icons';

export interface Command {
  id: string;
  label: string;
  hint?: string;
  group: string;
  icon?: React.ReactNode;
  run: () => void;
}

export function CommandPalette({ commands, open, onClose }: { commands: Command[]; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  void router;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands.slice(0, 12);
    return commands
      .map((c) => ({
        c,
        score: (c.label.toLowerCase().includes(q) ? 2 : 0) + (c.hint?.toLowerCase().includes(q) ? 1 : 0) + (c.group.toLowerCase().includes(q) ? 1 : 0),
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.c)
      .slice(0, 12);
  }, [commands, query]);

  // Reset when the palette opens or the query changes, during render rather than
  // in an effect: the list must never paint one frame with a stale selection.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery('');
      setIndex(0);
    }
  }
  const [lastQuery, setLastQuery] = useState(query);
  if (query !== lastQuery) {
    setLastQuery(query);
    setIndex(0);
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setIndex((i) => Math.min(filtered.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const cmd = filtered[index];
        if (cmd) {
          onClose();
          cmd.run();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose, filtered, index]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${index}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[12vh]" role="presentation">
      <div className="absolute inset-0" style={{ background: 'rgba(8,10,8,0.7)' }} onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="panel-raised relative w-full max-w-xl overflow-hidden"
        style={{ boxShadow: 'var(--shadow-lg)' }}
      >
        <div className="flex items-center gap-2 border-b px-3" style={{ borderColor: 'var(--color-border)' }}>
          <IconSearch size={15} className="text-muted" />
          <label htmlFor="cmd-input" className="sr-only">
            Search commands
          </label>
          <input
            id="cmd-input"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search commands, pages, actions…"
            className="h-11 flex-1 bg-transparent text-md outline-none"
          />
          <kbd className="mono rounded border px-1.5 py-0.5 text-[10px] text-muted" style={{ borderColor: 'var(--color-border)' }}>
            esc
          </kbd>
        </div>
        <ul ref={listRef} className="max-h-[52vh] overflow-y-auto py-1" role="listbox" aria-label="Commands">
          {filtered.length === 0 ? <li className="px-3 py-6 text-center text-sm text-muted">No matching command.</li> : null}
          {filtered.map((c, i) => {
            // Group headers are derived from the previous item rather than a
            // variable mutated while rendering (render must stay pure).
            const header = i === 0 || filtered[i - 1].group !== c.group ? c.group : null;
            return (
              <li key={c.id}>
                {header ? <div className="label px-3 pb-1 pt-2">{header}</div> : null}
                <button
                  type="button"
                  data-idx={i}
                  role="option"
                  aria-selected={i === index}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => {
                    onClose();
                    c.run();
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm"
                  style={{ background: i === index ? 'var(--color-surface)' : 'transparent' }}
                >
                  <span style={{ color: 'var(--color-accent)' }}>{c.icon ?? <IconSearch size={14} />}</span>
                  <span className="flex-1 truncate">{c.label}</span>
                  {c.hint ? <span className="mono text-[10px] text-muted">{c.hint}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export const COMMAND_ICONS = { IconScan, IconFolder, IconExport, IconShield, IconSpark, IconSearch };
