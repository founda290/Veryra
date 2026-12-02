// BYOK provider key management for the dashboard.
// Auth gate → validation → lib call → response. Key material is write-only:
// save accepts it, every read returns only masked metadata, and the response
// of a save is the masked record, never the key.
import { BYOK_PRESETS, byokConfigured, listProviderKeys, saveProviderKey, deleteProviderKey } from '@/lib/byok';
import { badRequest, guardRate, json, noStore, readJson, requireUserOr401, serverError, audit } from '@/lib/api';
import { getStore } from '@/lib/store';
import { setVeyraLocalEnabled, veyraLocalEnabled } from '@/lib/veyra-ai';
import type { ProviderKeyInput } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const keys = await listProviderKeys(auth.user.id);
    const veyraLocal = await veyraLocalEnabled(getStore(), auth.user.id);
    return json({ configured: byokConfigured(), presets: BYOK_PRESETS, keys, veyraLocal: { available: true, enabled: veyraLocal } });
  } catch (e) {
    return serverError(e, 'GET /api/settings/providers');
  }
}

export async function PUT(req: Request) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const limited = guardRate(auth.user, 'byok-save', 10, 60_000);
    if (limited) return limited;
    const body = await readJson<ProviderKeyInput & { veyraLocalEnabled?: boolean }>(req);
    if (!body.ok) return body.error;
    if (typeof body.body.veyraLocalEnabled === 'boolean') {
      await setVeyraLocalEnabled(getStore(), auth.user.id, body.body.veyraLocalEnabled);
      await audit(auth.user, 'veyra_ai.toggle', 'user_preferences', auth.user.id, { enabled: body.body.veyraLocalEnabled });
      return json({ veyraLocal: { available: true, enabled: body.body.veyraLocalEnabled } });
    }
    if (!byokConfigured()) {
      return badRequest('Key storage is not available: SESSION_SECRET is not set on this deployment.');
    }
    const meta = await saveProviderKey(auth.user.id, body.body);
    await audit(auth.user, 'provider_key.save', 'provider_key', meta.id, { provider: meta.provider });
    return json({ key: meta });
  } catch (e) {
    return serverError(e, 'PUT /api/settings/providers');
  }
}

export async function DELETE(req: Request) {
  try {
    const auth = await requireUserOr401();
    if ('error' in auth) return auth.error;
    const id = new URL(req.url).searchParams.get('id');
    if (!id) return badRequest('A key id is required.');
    const ok = await deleteProviderKey(auth.user.id, id);
    if (!ok) return json({ error: 'Key not found' }, { status: 404 });
    await audit(auth.user, 'provider_key.delete', 'provider_key', id, {});
    return noStore();
  } catch (e) {
    return serverError(e, 'DELETE /api/settings/providers');
  }
}
