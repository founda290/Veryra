'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button, Field, Input, ErrorNote, InfoNote } from './ui';
import { IconLock, IconUser, IconShield } from './icons';

export function AuthForm({ mode: initialMode, supabaseEnabled }: { mode: 'signin' | 'signup'; supabaseEnabled: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const [mode, setMode] = useState<'signin' | 'signup'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const next = params.get('next') || '/dashboard';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (supabaseEnabled) {
        const { supabaseBrowser } = await import('@/lib/supabase/client');
        const supabase = supabaseBrowser();
        if (!supabase) throw new Error('Supabase is not configured in this deployment.');
        if (mode === 'signup') {
          const { data, error: err } = await supabase.auth.signUp({
            email,
            password,
            options: { data: { full_name: fullName || undefined }, emailRedirectTo: `${window.location.origin}/auth/callback` },
          });
          if (err) throw new Error(err.message);
          if (!data.session) {
            setNotice('Account created. Check your inbox to verify the address, then sign in.');
            setMode('signin');
            return;
          }
        } else {
          const { error: err } = await supabase.auth.signInWithPassword({ email, password });
          if (err) throw new Error(err.message);
        }
        router.push(next);
        router.refresh();
        return;
      }

      const res = await fetch('/api/auth/local', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, mode }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `Sign-in failed (HTTP ${res.status})`);
      router.push(next);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel flex flex-col gap-4 p-5">
      {!supabaseEnabled ? (
        <InfoNote tone="warn">
          Supabase credentials are not configured on this deployment, so Veyra is running in <strong>local single-identity mode</strong>. The password comes
          from <code className="mono">LOCAL_USER_PASSWORD</code> (default <code className="mono">veyra-local-dev</code>) and every record belongs to one
          documented development identity. Configure <code className="mono">NEXT_PUBLIC_SUPABASE_URL</code> and{' '}
          <code className="mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to switch to real Supabase Auth with email verification, recovery and Google sign-in.
        </InfoNote>
      ) : null}

      <div role="tablist" aria-label="Authentication mode" className="flex gap-1 rounded-md p-1" style={{ background: 'var(--color-surface)' }}>
        {(['signin', 'signup'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => {
              setMode(m);
              setError(null);
              setNotice(null);
            }}
            className="flex-1 rounded px-3 py-1.5 text-sm transition-colors"
            style={{ background: mode === m ? 'var(--color-bg-2)' : 'transparent', color: mode === m ? 'var(--color-text)' : 'var(--color-text-muted)' }}
          >
            {m === 'signin' ? 'Sign in' : 'Create account'}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="flex flex-col gap-3.5" noValidate>
        {mode === 'signup' && supabaseEnabled ? (
          <Field label="Full name" htmlFor="fullName">
            <Input id="fullName" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ada Lovelace" />
          </Field>
        ) : null}

        <Field label="Email" htmlFor="email" required error={null}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            invalid={!email && busy}
          />
        </Field>

        <Field
          label="Password"
          htmlFor="password"
          required
          hint={mode === 'signup' && supabaseEnabled ? 'At least 8 characters.' : supabaseEnabled ? undefined : 'LOCAL_USER_PASSWORD from the environment.'}
          error={null}
        >
          <Input
            id="password"
            type="password"
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            required
            minLength={mode === 'signup' ? 8 : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
        </Field>

        {error ? <ErrorNote>{error}</ErrorNote> : null}
        {notice ? <InfoNote tone="ok">{notice}</InfoNote> : null}

        <Button type="submit" variant="primary" size="lg" loading={busy} disabled={busy || !email || !password} className="w-full">
          <IconLock size={15} />
          {mode === 'signup' ? 'Create account' : 'Sign in'}
        </Button>
      </form>

      <ul className="flex flex-col gap-1.5 border-t pt-3 text-xs text-muted" style={{ borderColor: 'var(--color-border)' }}>
        <li className="flex items-center gap-2">
          <IconShield size={13} /> Sessions are HttpOnly, SameSite=Lax and Secure in production.
        </li>
        <li className="flex items-center gap-2">
          <IconUser size={13} /> Ownership is derived server-side; client-supplied owner ids are never trusted.
        </li>
        <li className="flex items-center gap-2">
          <IconLock size={13} /> Row Level Security scopes every table to the authenticated identity.
        </li>
      </ul>
    </div>
  );
}
