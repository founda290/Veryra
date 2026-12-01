/** @type {import('next').NextConfig} */
const isProd = process.env.NODE_ENV === 'production';

/**
 * Build the Content-Security-Policy from an environment map.
 *
 * The browser talks to Supabase directly for auth (@supabase/ssr's browser client
 * calls `${NEXT_PUBLIC_SUPABASE_URL}/auth/v1/*`). With `connect-src 'self'` those
 * requests are blocked before they leave the page, so sign-in and sign-up failed
 * with a bare network error and no explanation — the form looked broken rather
 * than misconfigured. Allow exactly that one origin, never a wildcard, and only
 * when it is genuinely configured: a malformed or absent value stays closed.
 *
 * Exported (not just used below) so tests/csp.test.ts can pin the rule against a
 * fake environment instead of relying on whatever the build happened to see.
 */
/**
 * @param {{ [key: string]: string | undefined }} [env]
 * @param {{ production?: boolean }} [options]
 * @returns {string}
 */
export function buildCsp(env = process.env, { production = env.NODE_ENV === 'production' } = {}) {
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
    // No 'unsafe-inline' for scripts: the pre-paint theme bootstrap is an
    // external file in /public precisely so it satisfies this policy
    // (public/theme-init.js, wired in app/layout.tsx).
    "script-src 'self'",
    connectSrc,
    'upgrade-insecure-requests',
  ].join('; ');
}

const csp = buildCsp();

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Dev-server origins allowed to load assets/HMR when the app is served
  // through a preview proxy (e.g. the sandbox preview host). Dev only.
  allowedDevOrigins: process.env.VEYRA_ALLOWED_DEV_ORIGINS
    ? process.env.VEYRA_ALLOWED_DEV_ORIGINS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : ['*.e2b.app', 'localhost', '127.0.0.1'],
  serverExternalPackages: ['@sparticuz/chromium', 'puppeteer-core', 'sharp', 'pdfkit'],
  // On Vercel the browser cannot run at all (src/lib/browser.ts refuses before
  // importing it), so shipping ~60 MB of compressed Chromium and puppeteer-core
  // into every function would only risk the platform's function-size limit.
  // Containers and VMs keep the full trace — the worker needs those packages.
  ...(process.env.VERCEL
    ? {
        outputFileTracingExcludes: {
          // Turbopack records externals under hashed package names
          // (`puppeteer-core-3cc12a7b2479c6f0`), so the patterns cover both the
          // plain and the aliased directory, and the bare entry as well as its
          // contents.
          '**': ['node_modules/@sparticuz/**', 'node_modules/puppeteer-core*', 'node_modules/puppeteer-core*/**'],
        },
      }
    : {}),
  output: process.env.VEYRA_OUTPUT_STANDALONE === '1' ? 'standalone' : undefined,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          ...(isProd ? [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }] : []),
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), browsing-topics=(), interest-cohort=()' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
          // HSTS only makes sense behind TLS; sending it on a plain-HTTP dev
          // server would pin the developer's browser to https for that host.
          ...(isProd ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }] : []),
        ],
      },
      {
        // Captured screenshots are private; never let a shared cache store them.
        source: '/api/screenshots/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      {
        source: '/api/exports/:path*',
        headers: [{ key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' }],
      },
      // No Cache-Control override for /_next/static: Next.js already serves
      // those content-hashed assets as `public, max-age=31536000, immutable`,
      // and declaring our own makes Next warn that it "can break development
      // behavior" (stale HMR chunks) on every dev and build run.
    ];
  },
};

export default nextConfig;
