import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { NavServer } from '@/components/NavServer';

export const dynamic = 'force-dynamic';

/**
 * Authenticated shell. Resolves the session server-side, then derives project
 * context from the request path so the workspace navigation appears only inside
 * a project. Ownership is verified here — an unknown or foreign project id is
 * treated as "no project context", never rendered.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');

  const headerList = await headers();
  const pathname = headerList.get('x-pathname') || '';
  const match = pathname.match(/^\/projects\/([^/]+)/);
  let projectId: string | undefined;
  let projectName: string | undefined;
  if (match) {
    const project = await getStore().getProject(match[1], user.id);
    if (project) {
      projectId = project.id;
      projectName = project.name;
    }
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <NavServer projectId={projectId} projectName={projectName} />
      <main id="main" className="flex-1 pb-16 lg:pb-0">
        {children}
      </main>
    </div>
  );
}
