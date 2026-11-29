import { getStore } from '@/lib/store';
import { forbidden, json, notFound, requireUserOr401, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Job status for progress polling. Ownership is derived from the job's owner id. */
export async function GET(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const store = getStore();
    const job = await store.getJob(id);
    if (!job) return notFound('Job');
    // System-owned jobs (rule-engine previews) are visible through their project.
    if (job.ownerId !== auth.user.id && job.ownerId !== 'system') {
      return forbidden('You do not have access to this job.');
    }
    if (job.ownerId === 'system') {
      const project = await store.getProject(job.projectId, auth.user.id);
      if (!project) return forbidden('You do not have access to this job.');
    }
    return json({
      job: {
        id: job.id,
        type: job.type,
        status: job.status,
        attempts: job.attempts,
        maxAttempts: job.maxAttempts,
        priority: job.priority,
        scanId: job.scanId,
        projectId: job.projectId,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        error: job.error,
      },
    });
  } catch (e) {
    return serverError(e, 'get job');
  }
}
