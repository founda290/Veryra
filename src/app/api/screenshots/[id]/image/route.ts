import { getStore } from '@/lib/store';
import { getObject } from '@/lib/storage';
import { forbidden, notFound, requireUserOr401, serverError } from '@/lib/api';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const MIME: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
};

/** Serves the image bytes for an owned screenshot. Never cached by a shared cache. */
export async function GET(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const store = getStore();
    const shot = await store.getScreenshot(id);
    if (!shot) return notFound('Screenshot');

    // Ownership: via the parent scan, via a project (previews) or via a variation.
    const projects = await store.listProjects(auth.user.id);
    const projectIds = new Set(projects.map((p) => p.id));
    let owned = projectIds.has(shot.scanId);
    if (!owned && shot.scanId) {
      for (const pid of projectIds) {
        const scans = await store.listScans(pid, auth.user.id);
        if (scans.some((s) => s.id === shot.scanId)) {
          owned = true;
          break;
        }
      }
    }
    if (!owned) {
      const variationId = (shot.metadata as { variationId?: string } | null)?.variationId;
      if (variationId) {
        const variation = await store.getVariation(variationId);
        owned = Boolean(variation && projectIds.has(variation.projectId));
      }
    }
    if (!owned) {
      logger.warn('api', 'screenshot image access denied', { screenshotId: id, userId: auth.user.id });
      return forbidden('You do not have access to this screenshot.');
    }

    const buf = await getObject(shot.storageKey);
    if (!buf) {
      return notFound('Screenshot object (it may have expired — temporary captures are purged after their TTL)');
    }
    const ext = shot.storageKey.split('.').pop()?.toLowerCase() || shot.format;
    const url = new URL(request.url);
    const isThumb = url.searchParams.get('thumb') === '1' && shot.thumbKey;
    const body = isThumb ? ((await getObject(shot.thumbKey!)) ?? buf) : buf;
    const type = isThumb ? 'image/webp' : MIME[ext] || MIME[shot.format] || 'application/octet-stream';

    return new Response(new Uint8Array(body), {
      status: 200,
      headers: {
        'content-type': type,
        'content-length': String(body.length),
        'cache-control': 'private, no-store, max-age=0, must-revalidate',
        'x-robots-tag': 'noindex, nofollow',
        'x-veyra-kind': shot.kind,
        'x-veyra-dimensions': `${shot.width}x${shot.height}`,
        etag: `"${shot.checksum || shot.id}"`,
      },
    });
  } catch (e) {
    return serverError(e, 'serve screenshot image');
  }
}
