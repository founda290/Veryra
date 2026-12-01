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
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

  const next = params.get('next') || '/dashboard';
  const minPassword = mode === 'signup' && supabaseEnabled ? 8 : 1;

  function switchMode(m: 'signin' | 'signup') {
    setMode(m);
    setError(null);
    setNotice(null);
    setFieldErrors({});
  }

  function focusField(id: string) {
    // The inputs carry stable ids; focusing by id avoids threading refs through
    // the shared Input primitive.
    const el = document.getElementById(id);
    if (el instanceof HTMLInputElement) el.focus();
  }

  /**
   * Validate on submit instead of disabling the button. A disabled submit gives
   * no reason and no focus target, and with `noValidate` on the form the browser
   * cannot supply one either — the control just looks broken. The button stays
   * active except while a request is genuinely in flight.
   */
  function validate(): boolean {
    const problems: { email?: string; password?: string } = {};
    const address = email.trim();
    if (!address) problems.email = 'Enter your email address.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) problems.email = 'That does not look like a valid email address.';
    if (!password) problems.password = 'Enter your password.';
    else if (password.length < minPassword) problems.password = `Use at least ${minPassword} characters.`;
    setFieldErrors(problems);
    if (problems.email) {
      focusField('email');
      return false;
    }
    if (problems.password) {
      focusField('password');
      return false;
    }
    return true;
  }

  /** Name the real cause rather than surfacing a bare "Failed to fetch". */
  function describe(err: unknown): string {
    const message = err instanceof Error ? err.message : String(err);
    if (/failed to fetch|networkerror|load failed|network request failed/i.test(message)) {
      return 'Could not reach the authentication service. Either this deployment has no network route to Supabase, or its Content-Security-Policy connect-src does not allow the Supabase origin (see next.config.mjs).';
    }
    if (/not configured/i.test(message)) return message;
    return message || 'Authentication failed.';
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!validate()) return;
    setBusy(true);
    try {
      if (supabaseEnabled) {
        const { supabaseBrowser } = await import('@/lib/supabase/client');
        const supabase = supabaseBrowser();
        if (!supabase) throw new Error('Supabase is not configured in this deployment.');
        const address = email.trim();
        if (mode === 'signup') {
          const { data, error: err } = await supabase.auth.signUp({
            email: address,
            password,
            options: { data: { full_name: fullName.trim() || undefined }, emailRedirectTo: `${window.location.origin}/auth/callback` },
          });
          if (err) throw new Error(err.message);
          if (!data.session) {
            setNotice('Account created. Check your inbox to verify the address, then sign in.');
            setMode('signin');
            return;
          }
        } else {
          const { error: err } = await supabase.auth.signInWithPassword({ email: address, password });
          if (err) throw new Error(err.message);
        }
        router.push(next);
        router.refresh();
        return;
      }

      const res = await fetch('/api/auth/local', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password, mode }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `Sign-in failed (HTTP ${res.status})`);
      router.push(next);
      router.refresh();
    } catch (err) {
      setError(describe(err));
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

      {/* A tablist is only valid with a panel it controls, ids on both, one
          tabbable tab, and arrow-key movement — none of which this had, so the
          "Create account" switch was invisible to assistive tech. */}
      <div role="tablist" aria-label="Authentication mode" className="flex gap-1 rounded-md p-1" style={{ background: 'var(--color-surface)' }}>
        {(['signin', 'signup'] as const).map((m) => (
          <button
            key={m}
            id={`auth-tab-${m}`}
            type="button"
            role="tab"
            aria-selected={mode === m}
            aria-controls="auth-panel"
            tabIndex={mode === m ? 0 : -1}
            onClick={() => switchMode(m)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              const target = mode === 'signin' ? 'signup' : 'signin';
              switchMode(target);
              document.getElementById(`auth-tab-${target}`)?.focus();
            }}
            className="flex-1 rounded px-3 py-1.5 text-sm transition-colors"
            style={{ background: mode === m ? 'var(--color-bg-2)' : 'transparent', color: mode === m ? 'var(--color-text)' : 'var(--color-text-muted)' }}
          >
            {m === 'signin' ? 'Sign in' : 'Create account'}
          </button>
        ))}
      </div>

      <form id="auth-panel" role="tabpanel" aria-labelledby={`auth-tab-${mode}`} onSubmit={submit} className="flex flex-col gap-3.5" noValidate>
        {mode === 'signup' && supabaseEnabled ? (
          <Field label="Full name" htmlFor="fullName">
            <Input id="fullName" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ada Lovelace" />
          </Field>
        ) : null}

        <Field label="Email" htmlFor="email" required error={fieldErrors.email}>
          <Input
            id="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) setFieldErrors((f) => ({ ...f, email: undefined }));
            }}
            placeholder="you@company.com"
            invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? 'email-error' : undefined}
          />
        </Field>

        <Field
          label="Password"
          htmlFor="password"
          required
          hint={mode === 'signup' && supabaseEnabled ? 'At least 8 characters.' : supabaseEnabled ? undefined : 'LOCAL_USER_PASSWORD from the environment.'}
          error={fieldErrors.password}
        >
          <Input
            id="password"
            type="password"
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            required
            minLength={mode === 'signup' ? 8 : undefined}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password) setFieldErrors((f) => ({ ...f, password: undefined }));
            }}
            placeholder="••••••••"
            invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? 'password-error' : undefined}
          />
        </Field>

        {error ? <ErrorNote>{error}</ErrorNote> : null}
        {notice ? <InfoNote tone="ok">{notice}</InfoNote> : null}

        {/* Never disabled for empty fields — see validate(). Only an in-flight
            request makes it inert, and that state shows a spinner. */}
        <Button type="submit" variant="primary" size="lg" loading={busy} disabled={busy} className="w-full">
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
