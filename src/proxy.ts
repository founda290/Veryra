// Request proxy (Next.js 16 renamed the `middleware.ts` convention to
// `proxy.ts`; it runs on the Node.js runtime before the matched route).
// Responsibilities: the per-request Content-Security-Policy nonce, the
// correlation id, the pathname hint server layouts use for nav context, Supabase
// session refresh, and the unauthenticated redirect for app routes.
import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { buildCsp } from '@/lib/csp.mjs';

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
/**
 * The per-request script nonce.
 *
 * Next.js App Router inlines its flight data as `<script>` tags in every HTML
 * document. A bare `script-src 'self'` blocks all of them, React never
 * bootstraps, and the interface is inert — painted perfectly, entirely dead.
 * That is how this app shipped for five releases: every check was HTTP-level,
 * and an inert page returns HTTP 200 with all the right markup.
 *
 * `'unsafe-inline'` would restore the buttons by abandoning the control, and
 * this product renders third-party website content, so it is not on the table.
 * Instead: 16 random bytes per request, published on the *request* CSP header
 * (which is where Next's `getScriptNonceFromHeaders` reads it from and stamps
 * onto the scripts it emits) and repeated on the *response* header the browser
 * enforces. Base64 is the alphabet Next's own parser accepts.
 */
function scriptNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function redirect(to: URL, requestId: string, csp: string): NextResponse {
  const response = NextResponse.redirect(to);
  response.headers.set('x-request-id', requestId);
  response.headers.set('Content-Security-Policy', csp);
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

  // The document policy for this request. next.config.mjs deliberately does not
  // set Content-Security-Policy on documents: a browser enforces *every* CSP
  // header it receives, so a second nonce-free policy would block the inline
  // scripts the nonced one just permitted.
  const csp = buildCsp(process.env, { nonce: scriptNonce() });
  headers.set('content-security-policy', csp);

  // Local (non-Supabase) mode: the HMAC cookie is verified in route handlers.
  if (!url || !anon) {
    const response = NextResponse.next({ request: { headers } });
    response.headers.set('x-request-id', requestId);
    response.headers.set('x-pathname', pathname);
    response.headers.set('Content-Security-Policy', csp);
    if (isProtected(pathname) && !request.cookies.get('veyra_session')) {
      const login = new URL('/login', request.url);
      login.searchParams.set('next', `${pathname}${search}`);
      return redirect(login, requestId, csp);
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
        // Must carry the modified headers. Rebuilding from the bare `request`
        // dropped x-request-id, x-pathname and — critically — the CSP nonce, so
        // on exactly the requests where Supabase refreshed a cookie Next would
        // emit unnonced inline scripts and the page would go inert again.
        // Intermittent by nature: only some sessions, only some requests.
        response = NextResponse.next({ request: { headers } });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });

  // Refreshes the session and tells us whether a user is signed in.
  const { data } = await supabase.auth.getUser();
  // `setAll` may have replaced the response object, so stamp every return path.
  response.headers.set('x-request-id', requestId);
  response.headers.set('x-pathname', pathname);
  response.headers.set('Content-Security-Policy', csp);

  if (!data.user && isProtected(pathname)) {
    const login = new URL('/login', request.url);
    login.searchParams.set('next', `${pathname}${search}`);
    return redirect(login, requestId, csp);
  }
  if (data.user && AUTH_ROUTES.includes(pathname)) {
    return redirect(new URL('/dashboard', request.url), requestId, csp);
  }
  return response;
}

// No `runtime` key: a proxy file always runs on Node.js and Next rejects
// segment config that tries to say otherwise.
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api|.*\\.(?:png|jpg|jpeg|webp|svg|ico|woff2?)$).*)'],
};
