/** @type {import('next').NextConfig} */
const isProd = process.env.NODE_ENV === 'production';

// Framing is locked down in production. In development the app is routinely
// viewed through a local proxy or an editor preview iframe on another origin,
// so a strict frame-ancestors would blank the page. The relaxation is
// dev-only and documented in SECURITY.md §9.
const frameAncestors = isProd ? "frame-ancestors 'self'" : 'frame-ancestors *';

const csp = [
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
  "script-src 'self'",
  "connect-src 'self'",
  'upgrade-insecure-requests',
].join('; ');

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
