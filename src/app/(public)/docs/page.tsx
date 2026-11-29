import type { Metadata } from 'next';
import Link from 'next/link';
import { DOCS, readDoc } from '@/lib/docs';
import { PageHeader, Callout } from '@/components/marketing';
import { IconCode, IconLayers, IconShield, IconSliders } from '@/components/marketing-icons';

export const metadata: Metadata = {
  title: 'Documentation',
  description:
    'The engineering documents behind Veyra: architecture, database, security, browser engine, AI orchestration, API, testing, scaling and deployment.',
};
export const dynamic = 'force-dynamic';

const GROUP_ICON: Record<string, React.ReactNode> = {
  Overview: <IconCode size={16} />,
  Engineering: <IconLayers size={16} />,
  Operations: <IconShield size={16} />,
  Design: <IconSliders size={16} />,
};

export default async function DocsIndexPage() {
  // Report honestly which documents exist in this checkout right now.
  const present = await Promise.all(DOCS.map(async (d) => ({ entry: d, exists: (await readDoc(d.slug)) !== null })));
  const groups = Array.from(new Set(DOCS.map((d) => d.group)));
  const missing = present.filter((p) => !p.exists).map((p) => p.entry.file);
  const written = present.filter((p) => p.exists).length;

  return (
    <>
      <PageHeader
        eyebrow="Documentation"
        title="The engineering record, not a brochure"
        lede="Veyra ships with its own documents: architecture, database schema and RLS, the browser capture pipeline, AI orchestration and its failure modes, the API contract, testing strategy, scaling notes, deployment runbook, security policy and the design system."
        actions={
          <Link href="/docs/architecture" className="btn btn-primary">
            Start with the architecture
          </Link>
        }
      />

      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-10">
        {missing.length ? (
          <Callout tone="warn" title={`${written} of ${DOCS.length} documents present in this checkout`}>
            <p>
              The reader serves markdown files from the repository root through an allowlist — arbitrary paths are never accepted. These documents are required
              by the specification but are not written yet, so their pages state the gap instead of rendering placeholder prose:{' '}
              <span className="mono">{missing.join(', ')}</span>.
            </p>
          </Callout>
        ) : (
          <Callout tone="ok" title={`All ${DOCS.length} documents present`}>
            <p>Every document listed in the specification is in this checkout and rendered here from source.</p>
          </Callout>
        )}

        <div className="grid gap-6 md:grid-cols-2">
          {groups.map((group) => (
            <section key={group} className="flex flex-col gap-3">
              <h2 className="flex items-center gap-2 text-lg tracking-[-0.01em]">
                {GROUP_ICON[group]} {group}
              </h2>
              <ul className="flex flex-col gap-2">
                {present
                  .filter((p) => p.entry.group === group)
                  .map(({ entry, exists }) => (
                    <li key={entry.slug}>
                      {exists ? (
                        <Link href={`/docs/${entry.slug}`} className="panel flex flex-col gap-1 p-3 transition-colors hover:border-veyra-accent">
                          <span className="text-md">{entry.title}</span>
                          <span className="text-sm text-2">{entry.summary}</span>
                          <span className="mono text-[10px] text-muted">{entry.file}</span>
                        </Link>
                      ) : (
                        <div className="panel flex flex-col gap-1 p-3" style={{ opacity: 0.55 }}>
                          <span className="text-md">{entry.title}</span>
                          <span className="text-sm text-2">{entry.summary}</span>
                          <span className="mono text-[10px]" style={{ color: 'var(--color-warning)' }}>
                            {entry.file} — not written yet
                          </span>
                        </div>
                      )}
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}
