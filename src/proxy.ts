// Request proxy (Next.js 16 renamed the `middleware.ts` convention to
// `proxy.ts`; it runs on the Node.js runtime before the matched route).
// Responsibilities: per-request correlation id, the pathname hint server
// layouts use for nav context, Supabase session refresh, and the
// unauthenticated redirect for app routes.
import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

const PROTECTED_PREFIXES = ['/dashboard', '/projects', '/settings'];
const AUTH_ROUTES = ['/login', '/signup'];

function isProtected(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Redirects must carry the correlation id too, otherwise exactly the requests
 * an operator most wants to trace (bounced, unauthenticated) leave no link
 * between the access log and the response.
 */
function redirect(to: URL, requestId: string): NextResponse {
  const response = NextResponse.redirect(to);
  response.headers.set('x-request-id', requestId);
  return response;
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  const requestId = crypto.randomUUID();
  const headers = new Headers(request.headers);
  headers.set('x-request-id', requestId);
  // Lets server layouts know which route they are rendering (nav context).
  headers.set('x-pathname', pathname);

  // Local (non-Supabase) mode: the HMAC cookie is verified in route handlers.
  if (!url || !anon) {
    const response = NextResponse.next({ request: { headers } });
    response.headers.set('x-request-id', requestId);
    response.headers.set('x-pathname', pathname);
    if (isProtected(pathname) && !request.cookies.get('veyra_session')) {
      const login = new URL('/login', request.url);
      login.searchParams.set('next', `${pathname}${search}`);
      return redirect(login, requestId);
    }
    return response;
  }

  let response = NextResponse.next({ request: { headers } });
  response.headers.set('x-pathname', pathname);
  const supabase = createServerClient(url, anon, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(list) {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });

  // Refreshes the session and tells us whether a user is signed in.
  const { data } = await supabase.auth.getUser();
  response.headers.set('x-request-id', requestId);

  if (!data.user && isProtected(pathname)) {
    const login = new URL('/login', request.url);
    login.searchParams.set('next', `${pathname}${search}`);
    return redirect(login, requestId);
  }
  if (data.user && AUTH_ROUTES.includes(pathname)) {
    return redirect(new URL('/dashboard', request.url), requestId);
  }
  return response;
}

// No `runtime` key: a proxy file always runs on Node.js and Next rejects
// segment config that tries to say otherwise.
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api|.*\\.(?:png|jpg|jpeg|webp|svg|ico|woff2?)$).*)'],
};
