// Plan profiles.
//
// Veyra does not sell anything and has no billing. A "plan" here is the quota
// profile a deployment runs with, mirroring the three postures on /pricing:
//
//   self-hosted — the highest plan. One operator on their own infrastructure:
//   ceilings are uncapped (0 = unlimited within the host's own hardware), and
//   the operator carries the resource risk.
//
//   managed — the default free-tier posture for a multi-user deployment:
//   bounded scans, temporary screenshots, AI only behind the daily token gate.
//
//   team — designed for, not implemented; behaves like managed. It exists so
//   the pricing page and this registry stay in sync rather than promising a
//   tier that does not resolve.
//
// Resolution order: an explicit VEYRA_PLAN wins; otherwise the auth mode
// decides — a deployment without Supabase auth has no multi-user identity and
// is by construction a self-hosted, single-operator install. The active plan
// and its numbers are reported by /api/meta and /api/usage, never hidden.
import { supabaseEnv } from './supabase/server';
import { logger } from './logger';

export type PlanId = 'self-hosted' | 'managed' | 'team';

export interface Plan {
  id: PlanId;
  name: string;
  description: string;
  /** Concurrent scans per user. 0 = uncapped. */
  maxActiveScans: number;
  /** Discovered pages per scan. 0 = uncapped. */
  maxPages: number;
  /** Capture tasks per scan. 0 = uncapped. */
  maxCaptures: number;
  /** Hours a temporary screenshot lives before the retention purge. */
  screenshotTtlHours: number;
  /** Hours an export archive lives before it is deleted. */
  exportTtlHours: number;
  /** Per-user daily AI token budget feeding the runAi gate. 0 = uncapped. */
  aiDailyTokens: number;
}

export const PLANS: Record<PlanId, Plan> = {
  'self-hosted': {
    id: 'self-hosted',
    name: 'Self-hosted',
    description: 'Your infrastructure, your limits: scan and capture ceilings are uncapped and nothing expires early.',
    maxActiveScans: 0,
    maxPages: 0,
    maxCaptures: 0,
    screenshotTtlHours: 24,
    exportTtlHours: 72,
    aiDailyTokens: 0,
  },
  managed: {
    id: 'managed',
    name: 'Managed free',
    description: 'Shared-hosting posture: bounded scans, 24 h temporary screenshots, AI behind the daily token gate.',
    maxActiveScans: 2,
    maxPages: 40,
    maxCaptures: 240,
    screenshotTtlHours: 24,
    exportTtlHours: 72,
    aiDailyTokens: 500_000,
  },
  team: {
    id: 'team',
    name: 'Team (roadmap)',
    description: 'Designed for, not implemented: resolves to the managed profile until group ownership ships.',
    maxActiveScans: 2,
    maxPages: 40,
    maxCaptures: 240,
    screenshotTtlHours: 24,
    exportTtlHours: 72,
    aiDailyTokens: 500_000,
  },
};

export function resolvePlan(): Plan {
  const override = (process.env.VEYRA_PLAN || '').trim().toLowerCase();
  if (override) {
    if (override in PLANS) return PLANS[override as PlanId];
    logger.warn('plan', 'unknown VEYRA_PLAN; falling back to the auth-mode default', { requested: override });
  }
  // Deliberately not auth.ts's supabaseAuthConfigured(): that module pulls in
  // next/headers, which the standalone worker (no Next request context) cannot
  // import. The raw env check answers the same question safely there.
  return supabaseEnv().configured ? PLANS.managed : PLANS['self-hosted'];
}

/** Format a plan cap for operators: 0 reads as "uncapped", never as a lie. */
export function formatCap(n: number): string {
  return n > 0 ? String(n) : 'uncapped';
}
