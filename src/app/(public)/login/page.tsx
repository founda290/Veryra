import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getSessionUser, supabaseAuthConfigured } from '@/lib/auth';
import { AuthForm } from '@/components/AuthForm';

export const metadata: Metadata = {
  title: 'Sign in',
  description: 'Sign in to Veyra to create projects, scan websites and export design handoffs.',
  robots: { index: false, follow: false },
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await searchParams;
  const session = await getSessionUser();
  if (session) redirect('/dashboard');

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-6 px-4 py-12 lg:py-20">
      <div className="flex flex-col gap-1.5">
        <span className="label">{mode === 'signup' ? 'Create account' : 'Welcome back'}</span>
        <h1 className="text-[length:var(--text-2xl)] tracking-[-0.02em]">{mode === 'signup' ? 'Start inspecting websites' : 'Sign in to Veyra'}</h1>
        <p className="text-sm text-2">
          {mode === 'signup'
            ? 'Create an account to keep projects, scans and exports private to you.'
            : 'Your projects, captures and handoffs are scoped to your account and enforced at the database layer.'}
        </p>
      </div>
      <AuthForm mode={mode === 'signup' ? 'signup' : 'signin'} supabaseEnabled={supabaseAuthConfigured()} />
    </div>
  );
}
