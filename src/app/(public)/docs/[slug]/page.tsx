import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DOCS, readDoc } from '@/lib/docs';
import { renderMarkdown, extractToc } from '@/lib/markdown';
import { Callout } from '@/components/marketing';
import { IconArrowless } from '@/components/marketing-icons';

export const dynamic = 'force-dynamic';

export async function generateStaticParams() {
  return DOCS.map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const entry = DOCS.find((d) => d.slug === slug);
  if (!entry) return { title: 'Document not found' };
  return { title: entry.title, description: entry.summary };
}

export default async function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const entry = DOCS.find((d) => d.slug === slug);
  if (!entry) notFound();

  const doc = await readDoc(slug);
  const index = DOCS.findIndex((d) => d.slug === slug);
  const prev = index > 0 ? DOCS[index - 1] : null;
  const next = index >= 0 && index < DOCS.length - 1 ? DOCS[index + 1] : null;

  if (!doc) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-14">
        <nav aria-label="Breadcrumb" className="mono text-xs text-muted">
          <Link href="/docs" className="hover:underline">
            docs
          </Link>{' '}
          / {entry.file}
        </nav>
        <h1 className="text-[length:var(--text-3xl)] font-semibold tracking-[-0.03em]">{entry.title}</h1>
        <Callout tone="warn" title="This document is not written yet">
          <p>
            <span className="mono">{entry.file}</span> is required by the specification and is listed in the in-app documentation allowlist, but the file does
            not exist in this checkout. Veyra does not render placeholder prose in place of a missing document — the gap is reported instead.
          </p>
          <p className="mt-2">Intended scope: {entry.summary}</p>
        </Callout>
        <Link href="/docs" className="btn btn-secondary w-fit">
          <IconArrowless size={15} /> Back to all documents
        </Link>
      </div>
    );
  }

  const html = renderMarkdown(doc.content);
  const toc = extractToc(doc.content);
  const words = doc.content.split(/\s+/).filter(Boolean).length;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] gap-8 px-4 py-10">
      <aside
        className="sticky top-20 hidden max-h-[calc(100dvh-6rem)] w-64 shrink-0 flex-col gap-4 overflow-auto lg:flex"
        aria-label="Documentation navigation"
      >
        <nav className="flex flex-col gap-3">
          {Array.from(new Set(DOCS.map((d) => d.group))).map((group) => (
            <div key={group} className="flex flex-col gap-1">
              <span className="label">{group}</span>
              {DOCS.filter((d) => d.group === group).map((d) => (
                <Link
                  key={d.slug}
                  href={`/docs/${d.slug}`}
                  aria-current={d.slug === slug ? 'page' : undefined}
                  className="rounded px-2 py-1 text-sm transition-colors"
                  style={{
                    background: d.slug === slug ? 'var(--color-surface-2)' : 'transparent',
                    color: d.slug === slug ? 'var(--color-accent)' : 'var(--color-text-2)',
                  }}
                >
                  {d.title}
                </Link>
              ))}
            </div>
          ))}
        </nav>
      </aside>

      <article className="min-w-0 flex-1">
        <nav aria-label="Breadcrumb" className="mono mb-3 text-xs text-muted">
          <Link href="/docs" className="hover:underline">
            docs
          </Link>{' '}
          / {entry.group.toLowerCase()} / {entry.file}
        </nav>
        <header className="mb-6 flex flex-col gap-2 border-b pb-5" style={{ borderColor: 'var(--color-border)' }}>
          <span className="label">{entry.group}</span>
          <h1 className="text-[length:var(--text-3xl)] font-semibold tracking-[-0.03em]">{entry.title}</h1>
          <p className="max-w-2xl text-md text-2">{entry.summary}</p>
          <span className="mono text-[10px] text-muted">
            {words.toLocaleString()} words · rendered from {entry.file} at request time
          </span>
        </header>

        <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_220px]">
          <div className="md" dangerouslySetInnerHTML={{ __html: html }} />

          {toc.length ? (
            <nav className="hidden xl:block" aria-label="On this page">
              <span className="label sticky top-20 block">On this page</span>
              <ul className="sticky top-28 flex max-h-[calc(100dvh-9rem)] flex-col gap-1 overflow-auto">
                {toc.map((h) => (
                  <li key={h.slug} style={{ paddingLeft: h.level === 3 ? '0.75rem' : 0 }}>
                    <a
                      href={`#${h.slug}`}
                      className="block border-l pl-2 text-xs transition-colors hover:text-veyra-accent"
                      style={{ borderColor: 'var(--color-border)', color: 'var(--color-text-muted)' }}
                    >
                      {h.text}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
        </div>

        <nav
          className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t pt-5"
          style={{ borderColor: 'var(--color-border)' }}
          aria-label="Document pagination"
        >
          {prev ? (
            <Link href={`/docs/${prev.slug}`} className="panel flex flex-col gap-0.5 p-3 transition-colors hover:border-veyra-accent">
              <span className="mono text-[10px] text-muted">Previous</span>
              <span className="text-sm">{prev.title}</span>
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link href={`/docs/${next.slug}`} className="panel flex flex-col gap-0.5 p-3 text-right transition-colors hover:border-veyra-accent">
              <span className="mono text-[10px] text-muted">Next</span>
              <span className="text-sm">{next.title}</span>
            </Link>
          ) : (
            <span />
          )}
        </nav>
      </article>
    </div>
  );
}
