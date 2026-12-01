'use client';

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { IconAlert, IconCheck, IconInfo, IconX } from './icons';
import type { Priority } from '@/lib/types';

// ------------------------------------------------------------------ Button
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({
  variant = 'secondary',
  size,
  className = '',
  loading,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'lg'; loading?: boolean }) {
  return (
    <button {...rest} disabled={rest.disabled || loading} className={`btn btn-${variant}${size ? ` btn-${size}` : ''} ${className}`}>
      {loading ? (
        <svg className="spin" width="14" height="14" viewBox="0 0 24 24" aria-hidden>
          <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.4" strokeDasharray="42 14" strokeLinecap="round" />
        </svg>
      ) : null}
      {children}
    </button>
  );
}

// ------------------------------------------------------------------- Input
export function Field({
  label,
  hint,
  error,
  required,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="label">
        {label}
        {required ? <span className="text-veyra-error"> *</span> : null}
      </label>
      {children}
      {hint && !error ? <p className="text-xs text-2">{hint}</p> : null}
      {error ? (
        // The id lets the control point at its own message with
        // aria-describedby={`${htmlFor}-error`}, so the reason is announced
        // rather than only visible.
        <p id={htmlFor ? `${htmlFor}-error` : undefined} className="text-xs flex items-start gap-1.5" style={{ color: 'var(--color-error)' }} role="alert">
          <IconAlert size={13} className="mt-0.5 shrink-0" />
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Input({ className = '', invalid, ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return (
    <input {...rest} aria-invalid={invalid || undefined} className={`field ${className}`} style={invalid ? { borderColor: 'var(--color-error)' } : undefined} />
  );
}
export function Textarea({ className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={`field ${className}`} />;
}
export function Select({ className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={`field ${className}`}>
      {children}
    </select>
  );
}

// ------------------------------------------------------------------ Badges
const PRIORITY_STYLE: Record<Priority, { fg: string; bg: string }> = {
  critical: { fg: '#D77F79', bg: 'rgba(215,127,121,0.14)' },
  high: { fg: '#D5AD67', bg: 'rgba(213,173,103,0.14)' },
  medium: { fg: '#86A8BD', bg: 'rgba(134,168,189,0.14)' },
  low: { fg: '#A2AAA1', bg: 'rgba(162,170,161,0.12)' },
  informational: { fg: '#737D74', bg: 'rgba(115,125,116,0.14)' },
};

export function PriorityBadge({ priority }: { priority: Priority }) {
  const s = PRIORITY_STYLE[priority];
  return (
    <span className="mono inline-flex items-center gap-1.5 rounded-full px-2 py-0.5" style={{ color: s.fg, background: s.bg, border: `1px solid ${s.fg}44` }}>
      <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: s.fg }} />
      {priority}
    </span>
  );
}

const STATUS_COLOUR: Record<string, string> = {
  queued: '#A2AAA1',
  discovered: '#A2AAA1',
  pending: '#A2AAA1',
  draft: '#A2AAA1',
  open: '#86A8BD',
  discovering: '#D5AD67',
  capturing: '#D5AD67',
  analysing: '#D5AD67',
  processing: '#D5AD67',
  completed: '#78B58C',
  captured: '#78B58C',
  ready: '#78B58C',
  rendered: '#78B58C',
  accepted: '#78B58C',
  saved: '#78B58C',
  failed: '#D77F79',
  dead: '#D77F79',
  error: '#D77F79',
  rejected: '#D77F79',
  cancelled: '#D77F79',
  blocked: '#D5AD67',
  skipped: '#737D74',
  dismissed: '#737D74',
  revisited: '#86A8BD',
};
const LIVE_STATES = new Set(['discovering', 'capturing', 'analysing', 'processing', 'queued']);

export function StatusPill({ status, size = 'md' }: { status: string; size?: 'sm' | 'md' }) {
  const colour = STATUS_COLOUR[status] || '#A2AAA1';
  return (
    <span
      className={`mono inline-flex items-center gap-1.5 rounded-full ${size === 'sm' ? 'px-1.5 py-px text-[10px]' : 'px-2 py-0.5'}`}
      style={{ color: colour, background: `${colour}1f`, border: `1px solid ${colour}44` }}
    >
      <span className={`inline-block h-1.5 w-1.5 rounded-full ${LIVE_STATES.has(status) ? 'pulse' : ''}`} style={{ background: colour }} />
      {status}
    </span>
  );
}

export function Chip({ children, active, onClick, title }: { children: ReactNode; active?: boolean; onClick?: () => void; title?: string }) {
  const Comp = onClick ? 'button' : 'span';
  return (
    <Comp
      {...(onClick ? { type: 'button' as const, onClick, title } : { title })}
      aria-pressed={onClick ? Boolean(active) : undefined}
      className="chip"
      style={active ? { borderColor: 'var(--color-accent)', color: 'var(--color-accent)', background: 'rgba(143,174,150,0.12)' } : undefined}
    >
      {children}
    </Comp>
  );
}

// ------------------------------------------------------------------ Layout
export function Panel({
  title,
  actions,
  children,
  className = '',
  dense,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  dense?: boolean;
}) {
  return (
    <section className={`panel flex flex-col overflow-hidden ${className}`}>
      {title ? (
        <header className="flex items-center justify-between gap-3 border-b px-3 py-2" style={{ borderColor: 'var(--color-border)' }}>
          <h2 className="label truncate">{title}</h2>
          {actions ? <div className="flex items-center gap-1.5">{actions}</div> : null}
        </header>
      ) : null}
      <div className={dense ? '' : 'p-3'}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: 'ok' | 'warn' | 'bad' }) {
  const colour =
    tone === 'ok' ? 'var(--color-success)' : tone === 'warn' ? 'var(--color-warning)' : tone === 'bad' ? 'var(--color-error)' : 'var(--color-text)';
  return (
    <div className="panel flex flex-col gap-1 px-3 py-2.5">
      <span className="label">{label}</span>
      <span className="mono text-xl leading-none" style={{ color: colour }}>
        {value}
      </span>
      {hint ? <span className="text-xs text-muted">{hint}</span> : null}
    </div>
  );
}

export function ProgressBar({ value, max, label, tone = 'accent' }: { value: number; max: number; label?: string; tone?: 'accent' | 'success' | 'warning' }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const colour = tone === 'success' ? 'var(--color-success)' : tone === 'warning' ? 'var(--color-warning)' : 'var(--color-accent)';
  return (
    <div className="flex flex-col gap-1">
      {label ? (
        <div className="flex items-center justify-between">
          <span className="label">{label}</span>
          <span className="mono text-xs" style={{ color: colour }}>
            {pct}%
          </span>
        </div>
      ) : null}
      <div
        className="h-1.5 w-full overflow-hidden rounded-full"
        style={{ background: 'var(--color-surface-2)' }}
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label || 'Progress'}
      >
        <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%`, background: colour }} />
      </div>
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden />;
}

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      {icon ? <div style={{ color: 'var(--color-text-muted)' }}>{icon}</div> : null}
      <h3 className="text-md font-medium">{title}</h3>
      {body ? <p className="max-w-md text-sm text-2">{body}</p> : null}
      {action}
    </div>
  );
}

export function ErrorNote({ children, onDismiss }: { children: ReactNode; onDismiss?: () => void }) {
  return (
    <div
      className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm"
      style={{ borderColor: 'var(--color-error)', background: 'rgba(215,127,121,0.1)', color: 'var(--color-error)' }}
      role="alert"
    >
      <IconAlert size={15} className="mt-0.5 shrink-0" />
      <div className="flex-1 whitespace-pre-wrap">{children}</div>
      {onDismiss ? (
        <button type="button" onClick={onDismiss} aria-label="Dismiss" className="shrink-0">
          <IconX size={14} />
        </button>
      ) : null}
    </div>
  );
}

export function InfoNote({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' | 'ok' }) {
  const colour = tone === 'warn' ? 'var(--color-warning)' : tone === 'ok' ? 'var(--color-success)' : 'var(--color-info)';
  const Icon = tone === 'ok' ? IconCheck : tone === 'warn' ? IconAlert : IconInfo;
  return (
    <div
      className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm"
      style={{ borderColor: `${tone === 'info' ? '#86A8BD' : tone === 'warn' ? '#D5AD67' : '#78B58C'}55`, background: 'rgba(134,168,189,0.07)', color: colour }}
    >
      <Icon size={15} className="mt-0.5 shrink-0" />
      <div className="flex-1 whitespace-pre-wrap" style={{ color: 'var(--color-text-2)' }}>
        {children}
      </div>
    </div>
  );
}

// -------------------------------------------------------------------- Tabs
export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
  ariaLabel,
}: {
  tabs: { id: T; label: string; count?: number }[];
  active: T;
  onChange: (id: T) => void;
  ariaLabel: string;
}) {
  return (
    <div role="tablist" aria-label={ariaLabel} className="no-scrollbar flex gap-1 overflow-x-auto border-b" style={{ borderColor: 'var(--color-border)' }}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          id={`tab-${t.id}`}
          aria-selected={active === t.id}
          aria-controls={`panel-${t.id}`}
          onClick={() => onChange(t.id)}
          className="mono flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs uppercase tracking-wider transition-colors"
          style={{
            borderColor: active === t.id ? 'var(--color-accent)' : 'transparent',
            color: active === t.id ? 'var(--color-accent)' : 'var(--color-text-muted)',
          }}
        >
          {t.label}
          {typeof t.count === 'number' ? (
            <span className="rounded-full px-1.5 text-[10px]" style={{ background: 'var(--color-surface-2)' }}>
              {t.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Dialog
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.activeElement as HTMLElement | null;
    const focusables = () =>
      Array.from(ref.current?.querySelectorAll<HTMLElement>('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])') || []);
    requestAnimationFrame(() => focusables()[0]?.focus());
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0],
        last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onTab);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('keydown', onTab);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4" role="presentation">
      <div className="absolute inset-0" style={{ background: 'rgba(8,10,8,0.72)', backdropFilter: 'blur(2px)' }} onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`panel-raised relative w-full ${width} max-h-[92dvh] overflow-y-auto shadow-lg`}
        style={{ boxShadow: 'var(--shadow-lg)' }}
      >
        <header className="flex items-start justify-between gap-4 border-b px-4 py-3" style={{ borderColor: 'var(--color-border)' }}>
          <div>
            <h2 id={titleId} className="text-lg">
              {title}
            </h2>
            {description ? <p className="mt-0.5 text-sm text-2">{description}</p> : null}
          </div>
          <button type="button" onClick={onClose} aria-label="Close dialog" className="btn btn-ghost btn-sm h-7 w-7 p-0">
            <IconX size={15} />
          </button>
        </header>
        <div className="px-4 py-3">{children}</div>
        {footer ? (
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3" style={{ borderColor: 'var(--color-border)' }}>
            {footer}
          </footer>
        ) : null}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- Tooltip
export function Tooltip({ label, children, side = 'top' }: { label: string; children: ReactNode; side?: 'top' | 'bottom' }) {
  const [show, setShow] = useState(false);
  const id = useId();
  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setShow(true)}
      onMouseLeave={() => setShow(false)}
      onFocus={() => setShow(true)}
      onBlur={() => setShow(false)}
    >
      <span aria-describedby={show ? id : undefined}>{children}</span>
      {show ? (
        <span
          id={id}
          role="tooltip"
          className={`mono pointer-events-none absolute left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded px-2 py-1 text-[10px] ${side === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'}`}
          style={{
            background: 'var(--color-surface-2)',
            border: '1px solid var(--color-border-strong)',
            color: 'var(--color-text)',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          {label}
        </span>
      ) : null}
    </span>
  );
}

// ------------------------------------------------------------------- Toast
type Toast = { id: string; message: string; tone: 'ok' | 'error' | 'info' };
const ToastCtx = createContext<{ push: (message: string, tone?: Toast['tone']) => void }>({ push: () => undefined });
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((message: string, tone: Toast['tone'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setItems((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 5200);
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-3 sm:inset-x-auto sm:right-0 sm:items-end"
        aria-live="polite"
        aria-atomic="false"
      >
        {items.map((t) => {
          const colour = t.tone === 'ok' ? 'var(--color-success)' : t.tone === 'error' ? 'var(--color-error)' : 'var(--color-info)';
          const Icon = t.tone === 'ok' ? IconCheck : t.tone === 'error' ? IconAlert : IconInfo;
          return (
            <div
              key={t.id}
              className="pointer-events-auto flex max-w-sm items-start gap-2 rounded-md px-3 py-2 text-sm shadow-lg"
              style={{ background: 'var(--color-surface)', border: `1px solid ${colour}66`, color: 'var(--color-text)' }}
            >
              <Icon size={15} className="mt-0.5 shrink-0" style={{ color: colour }} />
              <span className="flex-1">{t.message}</span>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}
                className="shrink-0 text-2"
              >
                <IconX size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}

// ------------------------------------------------------------- Confirm hook
export function useConfirm() {
  const [state, setState] = useState<{ open: boolean; title: string; body: string; resolve?: (v: boolean) => void }>({ open: false, title: '', body: '' });
  const confirm = useCallback(
    (title: string, body: string) =>
      new Promise<boolean>((resolve) => {
        setState({ open: true, title, body, resolve });
      }),
    [],
  );
  const close = (v: boolean) => {
    state.resolve?.(v);
    setState((s) => ({ ...s, open: false }));
  };
  const dialog = (
    <Dialog
      open={state.open}
      onClose={() => close(false)}
      title={state.title}
      description={state.body}
      width="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => close(true)}>
            Confirm
          </Button>
        </>
      }
    >
      <p className="text-sm text-2">This action cannot be undone.</p>
    </Dialog>
  );
  return { confirm, dialog };
}

// ---------------------------------------------------------------- utilities
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function formatBytes(n: number | null | undefined): string {
  if (!n || n <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return '—';
  const s = Math.round(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
