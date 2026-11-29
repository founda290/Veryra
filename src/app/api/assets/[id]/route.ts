import { getStore } from '@/lib/store';
import { deleteObject } from '@/lib/storage';
import { audit, forbidden, json, notFound, requireUserOr401, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, ctx: Ctx) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const { id } = await ctx.params;
    const store = getStore();
    const projects = await store.listProjects(auth.user.id);
    const assets = (await Promise.all(projects.map((p) => store.listAssets(p.id)))).flat();
    const asset = assets.find((a) => a.id === id);
    if (!asset) return notFound('Asset');
    if (asset.ownerId !== auth.user.id) return forbidden('You do not have access to this asset.');

    await deleteObject(asset.storageKey);
    await store.deleteAsset(id);
    await audit(auth.user, 'asset.delete', 'asset', id, { storageKey: asset.storageKey });
    return json({ ok: true });
  } catch (e) {
    return serverError(e, 'delete asset');
  }
}
