import type { ReactNode } from 'react';
import Link from 'next/link';

export function PageHeader({ eyebrow, title, lede, actions }: { eyebrow: string; title: string; lede: string; actions?: ReactNode }) {
  return (
    <header className="relative overflow-hidden border-b" style={{ borderColor: 'var(--color-border)' }}>
      <div className="grid-lines pointer-events-none absolute inset-0 opacity-25" aria-hidden />
      <div className="relative mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-4 py-14 lg:py-16">
        <span className="label">{eyebrow}</span>
        <h1 className="max-w-3xl text-[length:var(--text-3xl)] font-semibold tracking-[-0.03em]">{title}</h1>
        <p className="max-w-2xl text-lg text-2">{lede}</p>
        {actions ? <div className="mt-2 flex flex-wrap gap-2.5">{actions}</div> : null}
      </div>
    </header>
  );
}

export function FeatureSection({ id, title, body, points, children }: { id: string; title: string; body: string; points: string[]; children?: ReactNode }) {
  return (
    <section
      id={id}
      className="grid gap-6 border-b py-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]"
      style={{ borderColor: 'var(--color-border)', scrollMarginTop: 88 }}
    >
      <div className="flex flex-col gap-3">
        <h2 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">{title}</h2>
        <p className="text-2">{body}</p>
        {children}
      </div>
      <ul className="panel flex flex-col gap-2.5 p-4">
        {points.map((p) => (
          <li key={p} className="flex items-start gap-2.5 text-sm text-2">
            <span className="mono mt-0.5 shrink-0" style={{ color: 'var(--color-accent)' }}>
              ›
            </span>
            <span>{p}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SpecTable({ head, rows, caption }: { head: string[]; rows: (string | number)[][]; caption?: string }) {
  return (
    <div className="overflow-x-auto rounded-md border" style={{ borderColor: 'var(--color-border)' }}>
      <table className="table">
        {caption ? <caption className="label px-3 py-2 text-left">{caption}</caption> : null}
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            // Row index is a stable key here: the table is server-rendered from
            // static configuration and rows are never reordered.
            <tr key={i}>
              {r.map((cell, ci) => (
                <td key={ci} className={ci === 0 ? '' : 'mono text-xs'}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Callout({ tone = 'info', title, children }: { tone?: 'info' | 'warn' | 'ok'; title: string; children: ReactNode }) {
  const colour = tone === 'warn' ? 'var(--color-warning)' : tone === 'ok' ? 'var(--color-success)' : 'var(--color-info)';
  return (
    <aside className="flex flex-col gap-1.5 rounded-md border-l-2 p-4" style={{ borderColor: colour, background: 'var(--color-bg-2)' }}>
      <span className="label" style={{ color: colour }}>
        {title}
      </span>
      <div className="text-sm text-2">{children}</div>
    </aside>
  );
}

export function StepList({ steps }: { steps: { title: string; body: string; meta?: string }[] }) {
  return (
    <ol className="flex flex-col gap-3">
      {steps.map((s, i) => (
        <li key={s.title} className="panel flex gap-4 p-4">
          <span className="mono shrink-0 text-xl" style={{ color: 'var(--color-accent)' }}>
            {String(i + 1).padStart(2, '0')}
          </span>
          <div className="flex flex-col gap-1">
            <h3 className="text-md">{s.title}</h3>
            <p className="text-sm text-2">{s.body}</p>
            {s.meta ? <span className="mono text-[10px] text-muted">{s.meta}</span> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function CtaBand({
  title,
  body,
  primary,
  secondary,
}: {
  title: string;
  body: string;
  primary: { href: string; label: string };
  secondary?: { href: string; label: string };
}) {
  return (
    <section className="border-t py-14" style={{ borderColor: 'var(--color-border)', background: 'var(--color-bg-2)' }}>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col items-start gap-5 px-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-1.5">
          <h2 className="text-[length:var(--text-2xl)]">{title}</h2>
          <p className="max-w-xl text-2">{body}</p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link href={primary.href} className="btn btn-primary btn-lg">
            {primary.label}
          </Link>
          {secondary ? (
            <Link href={secondary.href} className="btn btn-secondary btn-lg">
              {secondary.label}
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}
