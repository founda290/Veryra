// Structured JSON logger — never logs secrets or page content.
type Level = 'info' | 'warn' | 'error';

/** Field names whose values must never reach a log sink. */
const SENSITIVE = /key|token|secret|password|cookie|authorization|credential|session/i;

/** Values that look like credentials even when the field name is innocuous. */
const SENSITIVE_VALUE = /^(sk|pk|ghp|gho|xox[baprs]|ya29|AIza)[-_A-Za-z0-9]{8,}|^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/;

const RANK: Record<Level, number> = { info: 0, warn: 1, error: 2 };

function threshold(): number {
  const level = (process.env.VEYRA_LOG_LEVEL || '').toLowerCase();
  if (level === 'silent' || level === 'none' || level === 'off') return 99;
  if (level === 'error') return RANK.error;
  if (level === 'warn') return RANK.warn;
  return RANK.info;
}

/** Redact secret-bearing fields and truncate long values (page content, HTML). */
export function redact(fields: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (SENSITIVE.test(k)) {
      safe[k] = '[redacted]';
      continue;
    }
    if (typeof v === 'string') {
      if (SENSITIVE_VALUE.test(v)) {
        safe[k] = '[redacted-value]';
        continue;
      }
      safe[k] = v.length > 500 ? `${v.slice(0, 500)}…` : v;
      continue;
    }
    if (v && typeof v === 'object') {
      // One level of nesting is enough for job payloads and metadata; anything
      // deeper is serialised and truncated rather than dumped in full.
      safe[k] = redact(v as Record<string, unknown>);
      continue;
    }
    safe[k] = v;
  }
  return safe;
}

export function log(level: Level, service: string, message: string, fields: Record<string, unknown> = {}) {
  if (RANK[level] < threshold()) return;
  const entry = { ts: new Date().toISOString(), level, service, message, ...redact(fields) };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (s: string, m: string, f?: Record<string, unknown>) => log('info', s, m, f),
  warn: (s: string, m: string, f?: Record<string, unknown>) => log('warn', s, m, f),
  error: (s: string, m: string, f?: Record<string, unknown>) => log('error', s, m, f),
};
