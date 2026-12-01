/**
 * The Content-Security-Policy, defined once.
 *
 * Plain JavaScript with JSDoc rather than TypeScript: `next.config.mjs` is loaded
 * by Node before any build step exists, and both it and `src/proxy.ts` must import
 * the *same* function. A policy defined in two places is a policy that drifts.
 *
 * Two things this module exists to get right.
 *
 * **connect-src.** The browser talks to Supabase directly for auth — @supabase/ssr's
 * browser client calls `${NEXT_PUBLIC_SUPABASE_URL}/auth/v1/*`. Under
 * `connect-src 'self'` those requests are blocked before they leave the page, so
 * sign-in and sign-up failed with a bare network error and the login form looked
 * broken rather than misconfigured. Exactly one origin is allowed: never a
 * wildcard, never `*.supabase.co`, origin only (a configured URL with a path
 * contributes no path to the policy), and an absent or malformed value stays
 * closed rather than silently widening the policy.
 *
 * **script-src and the nonce.** Next.js App Router inlines its flight data as
 * `<script>` tags in every HTML document it serves. Under a bare `script-src 'self'`
 * the browser refuses to execute them, React never bootstraps, and the entire
 * interface is inert: the page paints perfectly, no console call is made by our own
 * code, and not one button works. That is exactly how this shipped for five
 * releases — every verification was HTTP-level, and only a real browser could see
 * it (`scripts/ui-audit.ts` now asserts it two ways).
 *
 * `'unsafe-inline'` would "fix" that by giving up the control entirely, and this
 * app renders third-party website content, so it is not an option. The policy
 * carries a per-request **nonce** instead: `src/proxy.ts` generates one, publishes
 * it on the request headers, Next stamps it onto the inline scripts it emits (see
 * `getScriptNonceFromHeaders` in Next's app-render), and the same value goes out
 * on the response header. Omitting the nonce yields a document-less policy, which
 * is only correct for responses that carry no HTML — the API.
 *
 * `'strict-dynamic'` is deliberately absent: it would make the browser ignore
 * `'self'`, and then our own external scripts (`/theme-init.js`, the
 * `/_next/static/chunks/*` bundles) would each need a nonce they cannot receive.
 * Keeping `'self'` alongside the nonce means same-origin externals load normally
 * while inline scripts still require the per-request secret.
 */

/**
 * @param {{ [key: string]: string | undefined }} [env]
 * @param {{ production?: boolean, nonce?: string }} [options]
 * @returns {string}
 */
export function buildCsp(env = process.env, { production = env.NODE_ENV === 'production', nonce } = {}) {
  const supabaseOrigin = (() => {
    const url = env.NEXT_PUBLIC_SUPABASE_URL;
    if (!url) return null;
    try {
      const origin = new URL(url).origin;
      return origin === 'null' ? null : origin;
    } catch {
      return null;
    }
  })();
  const connectSrc = ["connect-src 'self'", supabaseOrigin].filter(Boolean).join(' ');
  // Framing is locked down in production. In development the app is routinely
  // viewed through a local proxy or an editor preview iframe on another origin,
  // so a strict frame-ancestors would blank the page (SECURITY.md §9).
  const frameAncestors = production ? "frame-ancestors 'self'" : 'frame-ancestors *';
  const scriptSrc = ["script-src 'self'", nonce ? `'nonce-${nonce}'` : null].filter(Boolean).join(' ');

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    frameAncestors,
    "form-action 'self'",
    // Images are served from our own API and object storage; remote captures are
    // rendered server-side, so no third-party image origins are needed.
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    // No 'unsafe-inline' for scripts, ever. Inline scripts are Next's own flight
    // data and are admitted by nonce; the pre-paint theme bootstrap stays an
    // external file in /public so it is admitted by 'self'.
    scriptSrc,
    connectSrc,
    'upgrade-insecure-requests',
  ].join('; ');
}
