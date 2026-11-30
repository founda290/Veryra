import { getStore } from '@/lib/store';
import { storageInfo, storageRoot } from '@/lib/storage';
import { promises as fs } from 'node:fs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Readiness: can this instance accept work right now?
 *
 * Deliberately cheap — orchestrators poll this every few seconds, so it must not
 * do real object-store I/O. It confirms the database answers and, on the local
 * backend, that the storage directory can be created. The deep object-store
 * probe (write → read → verify → delete) lives in /api/health, which is called
 * rarely; running it here would hammer Supabase Storage on every poll.
 */
export async function GET() {
  try {
    // Local backend: prove the writable dir is creatable. Remote backend has no
    // local dir to make — its reachability is /api/health's job, not readiness's.
    if (!storageInfo().remote) await fs.mkdir(storageRoot(), { recursive: true });
    await getStore().listProjects('00000000-0000-0000-0000-000000000000');
    return new Response(JSON.stringify({ ready: true }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return new Response(JSON.stringify({ ready: false, reason: message.slice(0, 300) }), {
      status: 503,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }
}
