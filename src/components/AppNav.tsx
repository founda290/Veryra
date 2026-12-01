'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ThemeToggle } from './ThemeToggle';
import { CommandPalette, type Command } from './CommandPalette';
import { Button, useToast } from './ui';
import {
  IconLogo,
  IconMenu,
  IconX,
  IconSearch,
  IconScan,
  IconFolder,
  IconImage,
  IconLayers,
  IconSpark,
  IconSliders,
  IconExport,
  IconGauge,
  IconUser,
  IconLogout,
  IconCommand,
  IconShield,
  IconCode,
} from './icons';

export interface NavUser {
  email: string;
  displayName: string;
  mode: 'supabase' | 'local';
}

const PUBLIC_LINKS = [
  { href: '/features', label: 'Features' },
  { href: '/how-it-works', label: 'How it works' },
  { href: '/security', label: 'Security' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/docs', label: 'Docs' },
];

const WORKSPACE_LINKS = (projectId: string) => [
  { href: `/projects/${projectId}`, label: 'Overview', icon: <IconFolder size={15} /> },
  { href: `/projects/${projectId}/scan`, label: 'Scan', icon: <IconScan size={15} /> },
  { href: `/projects/${projectId}/pages`, label: 'Pages', icon: <IconLayers size={15} /> },
  { href: `/projects/${projectId}/inspect`, label: 'Inspect', icon: <IconImage size={15} /> },
  { href: `/projects/${projectId}/audit`, label: 'Audit', icon: <IconSpark size={15} /> },
  { href: `/projects/${projectId}/redesign`, label: 'Redesign', icon: <IconSliders size={15} /> },
  { href: `/projects/${projectId}/exports`, label: 'Exports', icon: <IconExport size={15} /> },
];

export function AppNav({ user, projectId, projectName }: { user: NavUser | null; projectId?: string; projectName?: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const { push } = useToast();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  // Close the mobile menu on navigation. Done during render (React's
  // "adjust state when a prop changes" pattern) so no stale frame is painted.
  const [lastPathname, setLastPathname] = useState(pathname);
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setMobileOpen(false);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  /**
   * While the mobile menu is open the page behind it must not scroll: an
   * overlay that lets the document drift underneath reads as the whole layout
   * swaying. Escape closes it and returns focus to the disclosure button.
   * `scrollbar-gutter: stable` on <html> means locking overflow does not shift
   * the page sideways either.
   *
   * Why `hidden` and not the stricter `clip`: per CSS Overflow, `hidden` still
   * allows *programmatic* scrolling (`window.scrollTo`), while `clip` allows
   * none. `clip` would be the stronger lock, but it stops the root being a scroll
   * container — and then the sticky header above stops sticking. The header is
   * z-40 and the overlay z-30, so the header stays on screen for the whole time
   * the menu is open and a jump there would be plainly visible. What `hidden`
   * does guarantee is the part that matters: wheel, touch-drag and scroll-key
   * input cannot move the document, and `overscroll-contain` on the overlay stops
   * the menu's own scrolling from chaining into it. `scripts/ui-audit.ts` asserts
   * exactly that, with real input events rather than a programmatic scrollBy.
   *
   * Known limit: iOS Safari can still rubber-band the document behind an overlay
   * despite `overflow: hidden`. A `position: fixed` body lock would stop it and
   * would break the sticky header for the reason above, so this is recorded
   * rather than papered over (README, "Known limitations").
   */
  useEffect(() => {
    if (!mobileOpen) return;
    const { documentElement, body } = document;
    const scrollY = window.scrollY;
    const previous = { html: documentElement.style.overflow, body: body.style.overflow };
    documentElement.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setMobileOpen(false);
      menuButtonRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);

    return () => {
      document.removeEventListener('keydown', onKey);
      documentElement.style.overflow = previous.html;
      body.style.overflow = previous.body;
      // Restoring overflow can drop the offset in some browsers; put it back.
      if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);
    };
  }, [mobileOpen]);

  const commands = useCallback((): Command[] => {
    const base: Command[] = [
      {
        id: 'palette-home',
        group: 'Navigate',
        label: 'Go to dashboard',
        hint: '/dashboard',
        icon: <IconGauge size={14} />,
        run: () => router.push('/dashboard'),
      },
      {
        id: 'palette-projects',
        group: 'Navigate',
        label: 'Go to projects',
        hint: '/projects',
        icon: <IconFolder size={14} />,
        run: () => router.push('/projects'),
      },
      {
        id: 'palette-usage',
        group: 'Navigate',
        label: 'Usage & quota',
        hint: '/settings/usage',
        icon: <IconGauge size={14} />,
        run: () => router.push('/settings/usage'),
      },
      { id: 'palette-settings', group: 'Navigate', label: 'Settings', hint: '/settings', icon: <IconUser size={14} />, run: () => router.push('/settings') },
      { id: 'palette-docs', group: 'Reference', label: 'Documentation index', hint: '/docs', icon: <IconCode size={14} />, run: () => router.push('/docs') },
      {
        id: 'palette-security',
        group: 'Reference',
        label: 'Security model',
        hint: '/security',
        icon: <IconShield size={14} />,
        run: () => router.push('/security'),
      },
      {
        id: 'palette-health',
        group: 'System',
        label: 'Open system health',
        hint: '/api/health',
        icon: <IconGauge size={14} />,
        run: () => window.open('/api/health', '_blank', 'noopener'),
      },
    ];
    if (projectId) {
      for (const l of WORKSPACE_LINKS(projectId)) {
        base.push({
          id: `palette-${l.href}`,
          group: 'Workspace',
          label: `${projectName ? `${projectName}: ` : ''}${l.label}`,
          hint: l.href.replace(`/projects/${projectId}`, ''),
          icon: l.icon,
          run: () => router.push(l.href),
        });
      }
      base.push({
        id: 'palette-new-scan',
        group: 'Actions',
        label: 'Start a new scan in this project',
        icon: <IconScan size={14} />,
        run: async () => {
          const url = window.prompt('Public website URL to scan');
          if (!url) return;
          const res = await fetch(`/api/projects/${projectId}/scans`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url }),
          });
          const json = await res.json().catch(() => null);
          if (!res.ok) {
            push(json?.error || 'Scan request failed', 'error');
            return;
          }
          push('Scan queued', 'ok');
          router.push(`/projects/${projectId}/scan?scanId=${json.scan.id}`);
          router.refresh();
        },
      });
    }
    base.push({
      id: 'palette-signout',
      group: 'Account',
      label: 'Sign out',
      icon: <IconLogout size={14} />,
      run: async () => {
        await fetch('/api/auth/signout', { method: 'POST' });
        router.push('/login');
        router.refresh();
      },
    });
    return base;
  }, [projectId, projectName, push, router]);

  const workspaceLinks = projectId ? WORKSPACE_LINKS(projectId) : [];
  const isActive = (href: string) => (href === `/projects/${projectId}` ? pathname === href : pathname.startsWith(href));

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-[80] focus:rounded focus:px-3 focus:py-2"
        style={{ background: 'var(--color-accent)', color: 'var(--color-accent-ink)' }}
      >
        Skip to main content
      </a>

      <header
        className="sticky top-0 z-40 border-b backdrop-blur"
        style={{
          borderColor: 'var(--color-border)',
          background: 'color-mix(in srgb, var(--color-bg) 88%, transparent)',
          // A sticky element with backdrop-filter is re-rasterised against the
          // scrolling content beneath it, which reads as the whole bar (and the
          // controls in it) trembling while scrolling. Promoting it to its own
          // compositing layer stops that. It has no fixed descendants, so the
          // containing block this creates changes nothing.
          transform: 'translateZ(0)',
        }}
      >
        <div className="mx-auto flex h-14 w-full max-w-[1800px] items-center gap-3 px-3 sm:px-4">
          <Link href={user ? '/dashboard' : '/'} className="flex shrink-0 items-center gap-2" aria-label="Veyra home">
            <span style={{ color: 'var(--color-accent)' }}>
              <IconLogo size={20} />
            </span>
            <span className="font-display text-lg font-semibold tracking-tight">Veyra</span>
          </Link>

          <nav aria-label="Primary" className="no-scrollbar hidden items-center gap-0.5 overflow-x-auto lg:flex">
            {user ? (
              <>
                <Link
                  href="/dashboard"
                  className="btn btn-ghost btn-sm"
                  style={pathname.startsWith('/dashboard') ? { color: 'var(--color-accent)' } : undefined}
                >
                  Dashboard
                </Link>
                <Link href="/projects" className="btn btn-ghost btn-sm" style={pathname.startsWith('/projects') ? { color: 'var(--color-accent)' } : undefined}>
                  Projects
                </Link>
              </>
            ) : (
              PUBLIC_LINKS.map((l) => (
                <Link key={l.href} href={l.href} className="btn btn-ghost btn-sm" style={pathname === l.href ? { color: 'var(--color-accent)' } : undefined}>
                  {l.label}
                </Link>
              ))
            )}
          </nav>

          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="btn btn-ghost h-8 gap-1.5 px-2 text-xs"
              aria-label="Open command palette"
              title="Command palette (⌘K)"
            >
              <IconSearch size={14} />
              <span className="hidden sm:inline text-muted">Search</span>
              <kbd className="mono hidden rounded border px-1 text-[10px] text-muted sm:inline" style={{ borderColor: 'var(--color-border)' }}>
                ⌘K
              </kbd>
            </button>
            <ThemeToggle />
            {user ? (
              <>
                <Link href="/settings" className="btn btn-ghost h-8 gap-1.5 px-2" title={user.email}>
                  <IconUser size={14} />
                  <span className="mono hidden max-w-[9rem] truncate text-xs md:inline">{user.displayName}</span>
                </Link>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0"
                  aria-label="Sign out"
                  onClick={async () => {
                    await fetch('/api/auth/signout', { method: 'POST' });
                    router.push('/login');
                    router.refresh();
                  }}
                >
                  <IconLogout size={14} />
                </Button>
              </>
            ) : (
              <>
                <Link href="/login" className="btn btn-ghost btn-sm hidden sm:inline-flex">
                  Sign in
                </Link>
                <Link href="/login?mode=signup" className="btn btn-primary btn-sm">
                  Get started
                </Link>
              </>
            )}
            <button
              type="button"
              ref={menuButtonRef}
              className="btn btn-ghost h-8 w-8 p-0 lg:hidden"
              aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'}
              aria-expanded={mobileOpen}
              aria-controls="mobile-nav"
              onClick={() => setMobileOpen((v) => !v)}
            >
              {mobileOpen ? <IconX size={16} /> : <IconMenu size={16} />}
            </button>
          </div>
        </div>

        {projectId && workspaceLinks.length ? (
          <div className="no-scrollbar hidden overflow-x-auto border-t lg:block" style={{ borderColor: 'var(--color-border)' }}>
            <nav aria-label="Project workspace" className="mx-auto flex w-full max-w-[1800px] items-center gap-0.5 px-3 sm:px-4">
              {projectName ? <span className="mono mr-2 max-w-[16rem] truncate py-1.5 text-xs text-muted">{projectName}</span> : null}
              {workspaceLinks.map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  className="flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-sm transition-colors"
                  style={{
                    borderColor: isActive(l.href) ? 'var(--color-accent)' : 'transparent',
                    color: isActive(l.href) ? 'var(--color-accent)' : 'var(--color-text-2)',
                  }}
                  aria-current={isActive(l.href) ? 'page' : undefined}
                >
                  {l.icon}
                  {l.label}
                </Link>
              ))}
            </nav>
          </div>
        ) : null}
      </header>

      {mobileOpen ? (
        <div
          id="mobile-nav"
          className="fixed inset-0 z-30 overflow-y-auto overscroll-contain lg:hidden"
          style={{ top: 'var(--header-h)', background: 'var(--color-bg)' }}
        >
          {/* `overscroll-contain` stops the menu's own scroll from chaining into
              the document; the extra bottom padding keeps the last links clear of
              the fixed workspace tab bar on project routes. */}
          <nav aria-label="Mobile" className={`flex flex-col gap-0.5 p-3${workspaceLinks.length ? ' pb-24' : ''}`}>
            {(user
              ? [
                  { href: '/dashboard', label: 'Dashboard' },
                  { href: '/projects', label: 'Projects' },
                  { href: '/settings', label: 'Settings' },
                  { href: '/settings/usage', label: 'Usage' },
                  ...PUBLIC_LINKS,
                ]
              : [{ href: '/login', label: 'Sign in' }, ...PUBLIC_LINKS]
            ).map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="btn btn-ghost justify-start text-md"
                style={pathname === l.href ? { color: 'var(--color-accent)' } : undefined}
              >
                {l.label}
              </Link>
            ))}
            {projectId ? (
              <>
                <div className="label mt-3 mb-1">Workspace</div>
                {workspaceLinks.map((l) => (
                  <Link
                    key={l.href}
                    href={l.href}
                    className="btn btn-ghost justify-start gap-2 text-md"
                    style={isActive(l.href) ? { color: 'var(--color-accent)' } : undefined}
                  >
                    {l.icon}
                    {l.label}
                  </Link>
                ))}
              </>
            ) : null}
          </nav>
        </div>
      ) : null}

      {/* Mobile workspace tab bar */}
      {projectId && workspaceLinks.length ? (
        <nav
          aria-label="Workspace sections"
          className="no-scrollbar fixed inset-x-0 bottom-0 z-30 flex overflow-x-auto border-t lg:hidden"
          style={{ borderColor: 'var(--color-border)', background: 'var(--color-bg-2)' }}
        >
          {workspaceLinks.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="flex min-w-[64px] flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[10px]"
              style={{ color: isActive(l.href) ? 'var(--color-accent)' : 'var(--color-text-muted)' }}
              aria-current={isActive(l.href) ? 'page' : undefined}
            >
              {l.icon}
              {l.label}
            </Link>
          ))}
        </nav>
      ) : null}

      <CommandPalette commands={commands()} open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <span className="sr-only">
        <IconCommand size={12} />
      </span>
    </>
  );
}
