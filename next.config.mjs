/** @type {import('next').NextConfig} */
const isProd = process.env.NODE_ENV === 'production';

// The policy itself lives in src/lib/csp.js, next to the code that adds its
// per-request nonce (src/proxy.ts). Defining it in both places would let them
// drift, and a drifted CSP fails in exactly the way this one already did: the
// page looks fine and nothing works. Re-exported for anything that reached it
// through the config before.
import { buildCsp } from './src/lib/csp.mjs';

export { buildCsp };

/** No nonce: this policy is only ever applied to responses that carry no document. */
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
  // VMs and worker hosts keep the full trace — the worker needs those packages.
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
          // Content-Security-Policy is deliberately NOT set here for documents.
          // src/proxy.ts sets it with a per-request nonce, and a browser enforces
          // *every* CSP header it receives — so a second, nonce-free policy from
          // here would re-block Next's inline flight-data scripts and leave the
          // interface inert again. The API is excluded from the proxy matcher, so
          // it takes its policy from the block below instead.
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
        // API responses are never documents, so they need no nonce; they still
        // get the full policy because the proxy matcher excludes `api`.
        source: '/api/:path*',
        headers: [{ key: 'Content-Security-Policy', value: csp }],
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
