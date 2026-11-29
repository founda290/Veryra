import { cookies } from 'next/headers';
import { SESSION_COOKIE, supabaseAuthConfigured } from '@/lib/auth';
import { supabaseServer } from '@/lib/supabase/server';
import { json, serverError } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    const store = await cookies();
    if (supabaseAuthConfigured()) {
      const supabase = await supabaseServer();
      if (supabase) await supabase.auth.signOut();
    }
    store.delete(SESSION_COOKIE);
    return json({ ok: true });
  } catch (e) {
    return serverError(e, 'sign out');
  }
}
