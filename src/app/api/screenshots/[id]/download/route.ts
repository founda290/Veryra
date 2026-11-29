import { getStore } from '@/lib/store';
import { getObject } from '@/lib/storage';
import { convert, SUPPORTED_FORMATS, type ImageFormat } from '@/lib/image';
import { badRequest, forbidden, notFound, requireUserOr401, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const EXT: Record<string, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', avif: 'avif' };
const MIME: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };

/** Download a screenshot, optionally converted, as an attachment. */
export async function GET(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const url = new URL(request.url);
    const formatParam = (url.searchParams.get('format') || '').toLowerCase();
    if (formatParam && !SUPPORTED_FORMATS.includes(formatParam as ImageFormat)) {
      return badRequest(`Unsupported format. Supported: ${SUPPORTED_FORMATS.join(', ')}.`);
    }

    const store = getStore();
    const shot = await store.getScreenshot(id);
    if (!shot) return notFound('Screenshot');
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
    if (!owned) return forbidden('You do not have access to this screenshot.');

    const buf = await getObject(shot.storageKey);
    if (!buf) return notFound('Screenshot object');

    const target = (formatParam || shot.format) as ImageFormat;
    const out = target === shot.format || EXT[target] === shot.storageKey.split('.').pop() ? buf : await convert(buf, target, 92);
    const safeName =
      (shot.name || `${shot.kind}-${shot.devicePreset}-${shot.id.slice(0, 8)}`)
        .replace(/[^\w\-. ]+/g, '')
        .trim()
        .replace(/\s+/g, '-')
        .slice(0, 80) || 'veyra-capture';
    const fileName = `${safeName}.${EXT[target] || 'png'}`;

    return new Response(new Uint8Array(out), {
      status: 200,
      headers: {
        'content-type': MIME[target] || 'application/octet-stream',
        'content-length': String(out.length),
        'content-disposition': `attachment; filename="${fileName}"`,
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  } catch (e) {
    return serverError(e, 'download screenshot');
  }
}
