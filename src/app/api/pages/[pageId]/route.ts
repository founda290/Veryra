import { getStore } from '@/lib/store';
import { json, notFound, requireUserOr401, serverError, forbidden } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ pageId: string }> };

/** Page detail: status, sections, design profile, captures. Ownership is verified through the scan. */
export async function GET(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { pageId } = await ctx.params;
    const store = getStore();
    const page = await store.getPage(pageId);
    if (!page) return notFound('Page');
    const scan = await store.getScan(page.scanId, auth.user.id);
    if (!scan) return forbidden('You do not have access to this page.');

    const [sections, profile, screenshots, tasks] = await Promise.all([
      store.listSections(pageId),
      store.getProfile(pageId),
      store.listScreenshots(page.scanId),
      store.listTasks(page.scanId),
    ]);
    return json({
      page,
      scan: { id: scan.id, projectId: scan.projectId, sourceUrl: scan.sourceUrl, status: scan.status },
      sections,
      profile,
      screenshots: screenshots.filter((s) => s.pageId === pageId),
      tasks: tasks.filter((t) => t.pageId === pageId),
    });
  } catch (e) {
    return serverError(e, 'get page');
  }
}
