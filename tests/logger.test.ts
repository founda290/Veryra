import { describe, expect, it, vi, afterEach } from 'vitest';
import { redact, log } from '@/lib/logger';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('redact', () => {
  it('redacts secret-bearing field names', () => {
    const out = redact({
      apiKey: 'sk-live-123',
      supabaseKey: 'x',
      accessToken: 'y',
      SESSION_SECRET: 'z',
      cookie: 'a=b',
      authorization: 'Bearer t',
      password: 'hunter2',
      csrfToken: 'tok',
      serviceRoleKey: 'k',
      userCredentials: 'c',
      sessionId: 'abc',
    });
    for (const value of Object.values(out)) expect(value).toBe('[redacted]');
  });

  it('redacts values that look like credentials even under innocent names', () => {
    const out = redact({
      a: 'sk-proj-ABCDEFGHIJKLMNOP',
      b: 'ghp_1234567890abcdefghijkl',
      c: 'xoxb-1234567890-abcdefghij',
      d: 'AIzaSyABCDEFGHIJKLMNOPQRSTUV',
      e: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0',
    });
    for (const value of Object.values(out)) expect(value).toBe('[redacted-value]');
  });

  it('keeps ordinary values and truncates long ones', () => {
    const out = redact({ scanId: 'abc', count: 3, ok: true, html: 'x'.repeat(900) });
    expect(out.scanId).toBe('abc');
    expect(out.count).toBe(3);
    expect(out.ok).toBe(true);
    expect(String(out.html).length).toBeLessThanOrEqual(502);
    expect(String(out.html).endsWith('…')).toBe(true);
  });

  it('redacts nested objects one level deep', () => {
    const out = redact({ payload: { screenshotId: 'x', apiKey: 'sk-1' } }) as { payload: Record<string, unknown> };
    expect(out.payload.screenshotId).toBe('x');
    expect(out.payload.apiKey).toBe('[redacted]');
  });
});

describe('log level', () => {
  it('writes JSON lines to the matching stream', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.stubEnv('VEYRA_LOG_LEVEL', 'info');
    log('info', 'test', 'hello', { a: 1 });
    expect(out).toHaveBeenCalledOnce();
    const parsed = JSON.parse(out.mock.calls[0][0] as string);
    expect(parsed).toMatchObject({ level: 'info', service: 'test', message: 'hello', a: 1 });
    expect(parsed.ts).toBeTruthy();
  });

  it('suppresses everything below the configured level', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubEnv('VEYRA_LOG_LEVEL', 'warn');
    log('info', 'test', 'ignored');
    log('warn', 'test', 'kept');
    expect(out).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('supports a silent level for tests', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('VEYRA_LOG_LEVEL', 'silent');
    log('info', 'test', 'x');
    log('warn', 'test', 'y');
    log('error', 'test', 'z');
    expect(out).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
  });

  it('never emits a secret passed as a field', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.stubEnv('VEYRA_LOG_LEVEL', 'info');
    log('info', 'test', 'sign-in', { apiKey: 'sk-live-secret', email: 'dev@veyra.local' });
    const line = out.mock.calls[0][0] as string;
    expect(line).not.toContain('sk-live-secret');
    expect(line).toContain('dev@veyra.local');
  });
});
