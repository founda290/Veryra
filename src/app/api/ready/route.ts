import { getStore } from '@/lib/store';
import { storageRoot } from '@/lib/storage';
import { promises as fs } from 'node:fs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Readiness: can this instance accept work right now? */
export async function GET() {
  try {
    await fs.mkdir(storageRoot(), { recursive: true });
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
