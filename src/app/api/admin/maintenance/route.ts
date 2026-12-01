import { purgeTemporaryAssets } from '@/lib/scanner';
import { reapStaleJobs } from '@/lib/queue';
import { requireUserOr401, json, serverError, forbidden } from '@/lib/api';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isAdmin(email: string): boolean {
  const list = (process.env.VEYRA_ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!list.length) return false;
  return list.includes(email.toLowerCase());
}

/**
 * Retention maintenance: purge expired temporary screenshots and their objects,
 * and re-queue jobs left stale in `processing` by a crashed worker. Invoked by
 * the worker on a schedule; exposed here for cron/monitoring and for
 * administrators. Requires VEYRA_ADMIN_EMAILS to include the caller.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const token = request.headers.get('x-veyra-maintenance-token');
    const configuredToken = process.env.VEYRA_MAINTENANCE_TOKEN;
    const authorised = (configuredToken && token === configuredToken) || isAdmin(auth.user.email);
    if (!authorised) {
      logger.warn('maintenance', 'unauthorised maintenance attempt', { userId: auth.user.id });
      return forbidden('Maintenance requires VEYRA_MAINTENANCE_TOKEN or an administrator identity listed in VEYRA_ADMIN_EMAILS.');
    }
    const result = await purgeTemporaryAssets();
    const reaped = await reapStaleJobs();
    logger.info('maintenance', 'purge complete', { removed: result.removed, reaped: reaped.reclaimed });
    return json({ ok: true, removed: result.removed, reapedJobs: reaped.reclaimed, at: new Date().toISOString() });
  } catch (e) {
    return serverError(e, 'maintenance');
  }
}
