import type { NextResponse } from 'next/server';
import { getStore } from '@/lib/store';
import { renderVariationPreview } from '@/lib/scanner';
import { audit, badRequest, forbidden, json, notFound, readJson, requireUserOr401, serverError } from '@/lib/api';
import { DEVICE_PRESETS, getDevice } from '@/lib/devices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Rendering a preview launches a real browser; allow time for it.
export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };

/** Render (or re-render) the isolated preview for a variation on a device preset. */
export async function POST(request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const store = getStore();
    const variation = await store.getVariation(id);
    if (!variation) return notFound('Variation');
    const project = await store.getProject(variation.projectId, auth.user.id);
    if (!project) return forbidden('You do not have access to this variation.');

    interface PreviewBody {
      devicePreset?: string;
    }
    const parsed: { ok: true; body: PreviewBody } | { ok: false; error: NextResponse } = await readJson<PreviewBody>(request).catch(() => ({
      ok: true as const,
      body: {} as PreviewBody,
    }));
    if (!parsed.ok) return parsed.error;
    const devicePreset = parsed.body.devicePreset || 'desktop-1440';
    if (!getDevice(devicePreset)) {
      return badRequest(`Unknown device preset. Available: ${DEVICE_PRESETS.map((d) => d.id).join(', ')}.`);
    }

    try {
      const shot = await renderVariationPreview(id, devicePreset);
      await audit(auth.user, 'variation.render_preview', 'variation', id, { devicePreset, revision: variation.revision });
      return json({ preview: shot, variation: await store.getVariation(id) });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Report honestly: the preview was NOT rendered.
      return json(
        {
          error: 'Preview rendering failed. No change has been visually confirmed.',
          detail: message.slice(0, 500),
          variation: await store.getVariation(id),
        },
        { status: 502 },
      );
    }
  } catch (e) {
    return serverError(e, 'render preview');
  }
}
