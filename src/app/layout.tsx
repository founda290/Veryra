import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import '@fontsource-variable/jetbrains-mono';
import './globals.css';
import { ToastProvider } from '@/components/ui';

/**
 * Every document route is rendered per request, and this is a security control
 * rather than a preference.
 *
 * Next.js App Router inlines its flight data as `<script>` tags. The CSP refuses
 * `'unsafe-inline'` for scripts (SECURITY.md §9), so those tags are admitted only
 * by a per-request nonce — and a nonce can only be stamped onto a document that is
 * rendered *for that request*. A prerendered page carries HTML baked at build
 * time, so its inline scripts have no nonce, the browser blocks them, React never
 * bootstraps and every control on the page is dead. Verified both ways against a
 * local `next start`: `/login` (dynamic) came back with 15 matching nonce
 * attributes, `/` (static) came back with none.
 *
 * Setting the segment config here inherits it across the whole app instead of
 * repeating it on six marketing pages. The cost is real and recorded: no CDN-cached
 * HTML, every request renders. That is the correct trade — a page served from cache
 * in 40 ms and inert is worth less than one rendered in 90 ms that works.
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'),
  title: { default: 'Veyra — See deeper. Design better.', template: '%s · Veyra' },
  description:
    'Veyra turns any public website into a visual intelligence workspace: multi-device browser captures, section detection, measured design audits, an isolated redesign laboratory and exportable developer handoff.',
  applicationName: 'Veyra',
  keywords: ['website audit', 'design inspection', 'responsive screenshots', 'redesign', 'accessibility', 'design tokens'],
  openGraph: {
    title: 'Veyra — See deeper. Design better.',
    description: 'Website intelligence, visual inspection and redesign studio.',
    type: 'website',
    siteName: 'Veyra',
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#101310' },
    { media: '(prefers-color-scheme: light)', color: '#f6f7f4' },
  ],
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'dark light',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <body className="min-h-dvh bg-app antialiased">
        {/* Applied before first paint so a stored light theme never flashes dark.
            A plain blocking <script>, not next/script: with strategy
            "beforeInteractive" this build emitted only <link rel="preload"> and
            injected the script at runtime, which is far too late to prevent the
            flash. It is an external file because the CSP is `script-src 'self'`,
            so an inline bootstrap would be blocked outright. First child of
            <body> means it runs before any content paints; `suppressHydrationWarning`
            on <html> above covers the attribute it changes before React hydrates. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts -- blocking is the
            entire point: the theme must be applied before first paint, and
            next/script's beforeInteractive only emitted a preload in this build. */}
        <script src="/theme-init.js" />
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
