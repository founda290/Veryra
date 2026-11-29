import { getSessionUser } from '@/lib/auth';
import { AppNav, type NavUser } from './AppNav';

/** Server component: resolves the authenticated identity and renders the shell nav. */
export async function NavServer({ projectId, projectName }: { projectId?: string; projectName?: string } = {}) {
  const session = await getSessionUser();
  const user: NavUser | null = session ? { email: session.email, displayName: session.displayName, mode: session.mode } : null;
  return <AppNav user={user} projectId={projectId} projectName={projectName} />;
}

export async function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="mt-auto border-t" style={{ borderColor: 'var(--color-border)' }}>
      <div className="mx-auto grid w-full max-w-[1800px] gap-6 px-4 py-8 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col gap-2">
          <span className="font-display text-md font-semibold">Veyra</span>
          <p className="text-sm text-2">See deeper. Design better.</p>
          <p className="mono text-[10px] text-muted">Website intelligence · visual inspection · redesign studio</p>
        </div>
        <FooterCol
          title="Product"
          links={[
            ['/features', 'Features'],
            ['/how-it-works', 'How it works'],
            ['/pricing', 'Pricing & quotas'],
            ['/dashboard', 'Dashboard'],
          ]}
        />
        <FooterCol
          title="Trust"
          links={[
            ['/security', 'Security model'],
            ['/docs', 'Documentation'],
            ['/docs/api', 'API reference'],
            ['/docs/scaling', 'Scaling & reliability'],
          ]}
        />
        <FooterCol
          title="Engineering"
          links={[
            ['/docs/architecture', 'Architecture'],
            ['/docs/browser-engine', 'Browser engine'],
            ['/docs/ai-orchestration', 'AI orchestration'],
            ['/docs/testing', 'Testing'],
          ]}
        />
      </div>
      <div className="border-t px-4 py-4" style={{ borderColor: 'var(--color-border)' }}>
        <p className="mono mx-auto max-w-[1800px] text-[10px] text-muted">
          © {year} Veyra · MIT licensed · Scans only publicly accessible URLs · The original website is never modified
        </p>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <nav aria-label={title} className="flex flex-col gap-1.5">
      <span className="label">{title}</span>
      {links.map(([href, label]) => (
        <a key={href} href={href} className="text-sm text-2 transition-colors hover:text-veyra-accent">
          {label}
        </a>
      ))}
    </nav>
  );
}
