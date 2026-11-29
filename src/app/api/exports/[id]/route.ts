import { getStore } from '@/lib/store';
import { getObject } from '@/lib/storage';
import { forbidden, json, notFound, requireUserOr401, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Export status. Poll this until status is "ready", then use the download URL. */
export async function GET(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const store = getStore();
    const record = await store.getExport(id);
    if (!record) return notFound('Export');
    if (record.ownerId !== auth.user.id) return forbidden('You do not have access to this export.');

    const object = record.storageKey ? await getObject(record.storageKey) : null;
    return json({
      export: record,
      downloadUrl: record.status === 'ready' ? `/api/exports/${record.id}/download` : null,
      object: { present: Boolean(object), bytes: object?.length ?? record.bytes ?? null },
      expiresAt: record.expiresAt,
      expired: record.expiresAt < new Date().toISOString(),
    });
  } catch (e) {
    return serverError(e, 'get export');
  }
}
