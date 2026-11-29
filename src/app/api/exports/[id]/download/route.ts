import { getStore } from '@/lib/store';
import { getObject } from '@/lib/storage';
import { forbidden, notFound, requireUserOr401, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const store = getStore();
    const record = await store.getExport(id);
    if (!record) return notFound('Export');
    if (record.ownerId !== auth.user.id) return forbidden('You do not have access to this export.');
    if (record.status !== 'ready') {
      return new Response(
        JSON.stringify({
          error: `Export is not ready (status: ${record.status}).`,
          detail: record.error ?? 'Generation is still in progress or failed; check GET /api/exports/{id}.',
        }),
        { status: 409, headers: { 'content-type': 'application/json' } },
      );
    }
    if (record.expiresAt && record.expiresAt < new Date().toISOString()) {
      return new Response(JSON.stringify({ error: 'This export has expired. Generate a new one.' }), {
        status: 410,
        headers: { 'content-type': 'application/json' },
      });
    }
    const buf = await getObject(record.storageKey);
    if (!buf) return notFound('Export object');

    const fileName = record.fileName || `veyra-export-${record.id.slice(0, 8)}`;
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        'content-type': record.mimeType || 'application/octet-stream',
        'content-length': String(buf.length),
        'content-disposition': `attachment; filename="${fileName.replace(/"/g, '')}"`,
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  } catch (e) {
    return serverError(e, 'download export');
  }
}
