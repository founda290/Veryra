import { getSessionUser, supabaseAuthConfigured, localAuthAllowed } from '@/lib/auth';
import { getStore } from '@/lib/store';
import { aiStatus } from '@/lib/ai';
import { queueStats } from '@/lib/queue';
import { json, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await getSessionUser();
    const store = getStore();
    const usage = user ? await store.listUsage(user.id) : [];
    return json({
      user: user ? { id: user.id, email: user.email, displayName: user.displayName, mode: user.mode } : null,
      auth: {
        supabaseConfigured: supabaseAuthConfigured(),
        localAuthAllowed: localAuthAllowed(),
        mode: supabaseAuthConfigured() ? 'supabase' : localAuthAllowed() ? 'local' : 'none',
      },
      store: { backend: store.backend },
      ai: aiStatus(),
      queue: { ...queueStats(), mode: queueStats().redisConfigured ? 'redis' : 'in-process' },
      usage: {
        requests: usage.length,
        units: usage.reduce((sum, u) => sum + u.units, 0),
        estimatedCost: Math.round(usage.reduce((sum, u) => sum + u.estimatedCost, 0) * 1e6) / 1e6,
      },
    });
  } catch (e) {
    return serverError(e, 'session lookup');
  }
}
