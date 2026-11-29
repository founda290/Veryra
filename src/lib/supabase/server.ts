// Supabase server client (cookie-based auth via @supabase/ssr).
// Used for session resolution and, when RLS is the enforcement layer, for
// user-scoped reads. Administrative/worker paths use the service-role client.
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

export function supabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return { url, anon, service, configured: Boolean(url && anon), serviceConfigured: Boolean(url && service) };
}

export async function supabaseServer() {
  const { url, anon, configured } = supabaseEnv();
  if (!configured) return null;
  const store = await cookies();
  return createServerClient(url!, anon!, {
    cookies: {
      getAll() {
        return store.getAll();
      },
      setAll(list) {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Called from a Server Component — the request proxy refreshes the session instead.
        }
      },
    },
  });
}

export function supabaseAdmin() {
  const { url, service, serviceConfigured } = supabaseEnv();
  if (!serviceConfigured) return null;
  // Imported lazily by the store; kept here so the service-role key is never
  // reachable from client bundles.
  return { url: url!, key: service! };
}
