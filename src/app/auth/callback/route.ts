import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Supabase email-confirmation / OAuth redirect handler: exchanges the code for a session. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const next = url.searchParams.get('next') || '/dashboard';

  if (!code) {
    return NextResponse.redirect(new URL('/login?error=missing_code', url.origin));
  }
  const supabase = await supabaseServer();
  if (!supabase) {
    logger.error('auth', 'callback invoked without Supabase configuration');
    return NextResponse.redirect(new URL('/login?error=supabase_not_configured', url.origin));
  }
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    logger.warn('auth', 'code exchange failed', { error: error.message });
    return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(error.message)}`, url.origin));
  }
  // Only allow same-origin relative redirects.
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
  return NextResponse.redirect(new URL(safeNext, url.origin));
}
