/**
 * Plan resolution and plan-aware limits.
 *
 * Veyra has no billing: a plan is the quota profile a deployment runs with.
 * These tests pin the resolution order (explicit env > auth-mode default),
 * the self-hosted profile's uncapped semantics, and that the scanner's
 * mergeConfig honours a cap of 0 as "uncapped" rather than clamping to 0.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

beforeEach(() => {
  delete process.env.VEYRA_PLAN;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.MAX_PAGES_PER_SCAN;
  delete process.env.MAX_ACTIVE_SCANS_PER_USER;
  delete process.env.MAX_CAPTURES_PER_SCAN;
});

afterEach(() => {
  delete process.env.VEYRA_PLAN;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  delete process.env.MAX_PAGES_PER_SCAN;
});

describe('resolvePlan', () => {
  it('defaults to self-hosted for a single-operator deployment without Supabase auth', async () => {
    const { resolvePlan } = await import('@/lib/plans');
    const plan = resolvePlan();
    expect(plan.id).toBe('self-hosted');
    expect(plan.maxPages).toBe(0);
    expect(plan.maxCaptures).toBe(0);
    expect(plan.maxActiveScans).toBe(0);
    expect(plan.aiDailyTokens).toBe(0);
  });

  it('defaults to managed when Supabase auth is configured', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key';
    const { resolvePlan } = await import('@/lib/plans');
    const plan = resolvePlan();
    expect(plan.id).toBe('managed');
    expect(plan.maxPages).toBe(40);
    expect(plan.maxCaptures).toBe(240);
    expect(plan.maxActiveScans).toBe(2);
  });

  it('an explicit VEYRA_PLAN overrides the auth-mode default', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key';
    process.env.VEYRA_PLAN = 'self-hosted';
    const { resolvePlan } = await import('@/lib/plans');
    expect(resolvePlan().id).toBe('self-hosted');
  });

  it('an unknown VEYRA_PLAN falls back to the auth-mode default', async () => {
    process.env.VEYRA_PLAN = 'enterprise-unlimited';
    const { resolvePlan } = await import('@/lib/plans');
    expect(resolvePlan().id).toBe('self-hosted');
  });
});

describe('plan-aware scan limits', () => {
  it('reports the plan with the resolved numbers', async () => {
    process.env.VEYRA_PLAN = 'managed';
    const { scanLimits } = await import('@/lib/scanner');
    const limits = scanLimits();
    expect(limits.planId).toBe('managed');
    expect(limits.maxPages).toBe(40);
    expect(limits.maxCaptures).toBe(240);
    expect(limits.maxActiveScans).toBe(2);
    expect(limits.screenshotTtlHours).toBe(24);
    expect(limits.exportTtlHours).toBe(72);
  });

  it('an explicit environment variable overrides the plan, and 0 means uncapped', async () => {
    process.env.VEYRA_PLAN = 'managed';
    process.env.MAX_PAGES_PER_SCAN = '0';
    const { scanLimits } = await import('@/lib/scanner');
    expect(scanLimits().maxPages).toBe(0);
  });
});

describe('mergeConfig under each plan', () => {
  it('clamps maxPages to the managed cap', async () => {
    process.env.VEYRA_PLAN = 'managed';
    const { mergeConfig } = await import('@/lib/scanner');
    expect(mergeConfig({ maxPages: 500 }).maxPages).toBe(40);
  });

  it('treats an uncapped plan cap as uncapped, not as zero pages', async () => {
    const { mergeConfig } = await import('@/lib/scanner');
    const merged = mergeConfig({ maxPages: 500 });
    expect(merged.maxPages).toBe(500);
  });

  it('treats maxPages 0 as no explicit limit, resolved by the plan', async () => {
    delete process.env.VEYRA_PLAN;
    const { mergeConfig } = await import('@/lib/scanner');
    expect(mergeConfig({ maxPages: 0 }).maxPages).toBe(0);
    process.env.VEYRA_PLAN = 'managed';
    expect(mergeConfig({ maxPages: 0 }).maxPages).toBe(40);
  });

  it('respects a custom page limit within the plan cap', async () => {
    process.env.VEYRA_PLAN = 'managed';
    const { mergeConfig } = await import('@/lib/scanner');
    expect(mergeConfig({ maxPages: 25 }).maxPages).toBe(25);
  });

  it('keeps the full device matrix and maximum depth by default', async () => {
    const { mergeConfig } = await import('@/lib/scanner');
    const { DEVICE_PRESETS } = await import('@/lib/devices');
    const merged = mergeConfig();
    expect(merged.devices).toHaveLength(DEVICE_PRESETS.length);
    expect(merged.maxDepth).toBe(6);
    expect(merged.extractSections).toBe(true);
    expect(merged.captureTypes).toEqual(['full-page', 'viewport']);
  });
});
