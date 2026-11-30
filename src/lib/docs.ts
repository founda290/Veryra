// In-app documentation reader.
// Serves the repository's own engineering documents (the deliverables required by
// the spec) through an allowlist — arbitrary paths are never accepted.
import { promises as fs } from 'node:fs';
import path from 'node:path';

export interface DocEntry {
  slug: string;
  title: string;
  file: string;
  group: string;
  summary: string;
}

export const DOCS: DocEntry[] = [
  {
    slug: 'index',
    title: 'README',
    file: 'README.md',
    group: 'Overview',
    summary: 'What Veyra is, how to run it, and what is genuinely implemented.',
  },
  {
    slug: 'roadmap',
    title: 'Roadmap',
    file: 'ROADMAP.md',
    group: 'Overview',
    summary: 'Phase status, what ships next and known limitations.',
  },
  { slug: 'changelog', title: 'Changelog', file: 'CHANGELOG.md', group: 'Overview', summary: 'Release history.' },
  {
    slug: 'architecture',
    title: 'Architecture',
    file: 'ARCHITECTURE.md',
    group: 'Engineering',
    summary: 'Services, data flow, module boundaries and key decisions.',
  },
  {
    slug: 'database',
    title: 'Database',
    file: 'DATABASE.md',
    group: 'Engineering',
    summary: 'Schema, indexes, RLS policies, migrations and retention.',
  },
  {
    slug: 'browser-engine',
    title: 'Browser engine',
    file: 'BROWSER-ENGINE.md',
    group: 'Engineering',
    summary: 'Capture pipeline, engine availability, readiness strategies, worker isolation.',
  },
  {
    slug: 'ai-orchestration',
    title: 'AI orchestration',
    file: 'AI-ORCHESTRATION.md',
    group: 'Engineering',
    summary: 'Providers, routing, quotas, structured operations, honest failure modes.',
  },
  { slug: 'api', title: 'API reference', file: 'API.md', group: 'Engineering', summary: 'Every route, its contract and error semantics.' },
  {
    slug: 'testing',
    title: 'Testing',
    file: 'TESTING.md',
    group: 'Engineering',
    summary: 'Unit, integration, browser, visual, security and E2E strategy.',
  },
  {
    slug: 'scaling',
    title: 'Scaling',
    file: 'SCALING.md',
    group: 'Operations',
    summary: 'Queues, autoscaling, backpressure, caching layers, reliability.',
  },
  {
    slug: 'deployment',
    title: 'Deployment',
    file: 'DEPLOYMENT.md',
    group: 'Operations',
    summary: 'Environments, secrets, CI/CD, verification and rollback.',
  },
  {
    slug: 'worker',
    title: 'Browser worker',
    file: 'WORKER.md',
    group: 'Operations',
    summary: 'The free, no-Docker worker: a GitHub-Actions runner that drains the capture queue, and its honest limits.',
  },
  {
    slug: 'security',
    title: 'Security',
    file: 'SECURITY.md',
    group: 'Operations',
    summary: 'SSRF policy, browser isolation, auth, retention, threat model.',
  },
  {
    slug: 'design-system',
    title: 'Design system',
    file: 'DESIGN-SYSTEM.md',
    group: 'Design',
    summary: 'Tokens, typography, components, responsive and accessibility rules.',
  },
  {
    slug: 'contributing',
    title: 'Contributing',
    file: 'CONTRIBUTING.md',
    group: 'Design',
    summary: 'How to work on Veyra: conventions, review, phase discipline.',
  },
];

const ALLOWED = new Set(DOCS.map((d) => d.file));

export function docsRoot(): string {
  // Works both in dev (repo root) and in a standalone server bundle.
  const candidates = [process.cwd(), path.join(process.cwd(), '..')];
  return candidates[0];
}

export async function readDoc(slug: string): Promise<{ entry: DocEntry; content: string } | null> {
  const entry = DOCS.find((d) => d.slug === slug);
  if (!entry || !ALLOWED.has(entry.file)) return null;
  // The base directory is resolved at runtime (repo root in dev, the copied
  // document set in a standalone image), so Turbopack cannot scope it
  // statically; without the opt-out it traces the entire project into the
  // server output. `ALLOWED` above is the real guard: only these 15 filenames
  // can ever be read.
  for (const base of [docsRoot(), path.join(docsRoot(), '..')]) {
    try {
      const content = await fs.readFile(path.join(/* turbopackIgnore: true */ base, entry.file), 'utf8');
      return { entry, content };
    } catch {
      /* try next base */
    }
  }
  return null;
}

export async function docExists(slug: string): Promise<boolean> {
  return (await readDoc(slug)) !== null;
}
