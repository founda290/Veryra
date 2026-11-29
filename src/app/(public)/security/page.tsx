import type { Metadata } from 'next';
import { PageHeader, Callout, SpecTable, CtaBand } from '@/components/marketing';

export const metadata: Metadata = {
  title: 'Security',
  description: 'How Veyra handles arbitrary URLs: SSRF defence, browser isolation, access control, retention and prompt-injection handling.',
};

export default function SecurityPage() {
  return (
    <>
      <PageHeader
        eyebrow="Trust model"
        title="Veyra accepts arbitrary URLs. That makes security the product."
        lede="Every scanned website is hostile input: its HTML, scripts, images and text are untrusted, and its DNS answers cannot be believed once. The controls below are implemented in code, not policy documents."
      />

      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-10 px-4 py-14">
        <section className="flex flex-col gap-4">
          <h2 className="text-[length:var(--text-2xl)]">SSRF defence</h2>
          <p className="max-w-3xl text-2">
            String validation is never sufficient. Veyra resolves DNS itself, tests every returned address, pins the validated address for the request, and
            re-validates after each redirect hop. The same check runs again immediately before browser navigation, because a hostname can resolve differently
            seconds later.
          </p>
          <SpecTable
            head={['Blocked target', 'Examples', 'Where enforced']}
            rows={[
              ['Loopback', '127.0.0.0/8, ::1, localhost', 'assertUrlSafe + safeFetch'],
              ['Private IPv4', '10/8, 172.16/12, 192.168/16', 'isBlockedIp'],
              ['Private / unique-local IPv6', 'fc00::/7, fe80::/10', 'isBlockedIp'],
              ['Carrier-grade NAT', '100.64.0.0/10', 'isBlockedIp'],
              ['Cloud metadata', '169.254.169.254, fd00:ec2::254, metadata.google.internal', 'isBlockedIp + hostname blocklist'],
              ['Reserved / special use', '0.0.0.0/8, 192.0.0.0/24, 198.18.0.0/15, 240.0.0.0/4', 'isBlockedIp'],
              ['Internal service names', '*.internal, *.local, *.svc.cluster.local, kubernetes.default', 'BLOCKED_HOSTNAMES'],
              ['Restricted ports', 'anything other than 80/443 in production', 'assertUrlSafe'],
              ['Embedded credentials', 'https://user:pass@host', 'validateScanUrl'],
              ['Redirect to private space', 'public → 302 → 10.0.0.5', 'safeFetch revalidation per hop'],
            ]}
          />
          <Callout tone="warn" title="Development escape hatch, scoped and loud">
            <code className="mono">VEYRA_ALLOW_LOCALHOST=1</code> permits loopback only, so deterministic local fixtures can be scanned during development and
            tests. It never widens the private-range, metadata or reserved blocks, and it must not be set in production. Infrastructure-level egress
            restrictions remain the real boundary.
          </Callout>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="text-[length:var(--text-2xl)]">Browser isolation</h2>
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {[
              'A fresh browser page per capture task — no shared contexts between users or scans',
              'No cookies, localStorage or auth state carried between tasks',
              'Sandboxed Chromium with a restricted argument set and no access to application secrets',
              'Per-task CPU, memory and wall-clock limits enforced by the worker',
              'Temporary per-task directories, cleaned up on completion and on crash',
              'Orphan browser-process recovery on worker restart',
              'Navigation is limited to the validated public URL; internal services are unreachable by policy',
              'Graceful shutdown drains in-flight captures before the process exits',
            ].map((t) => (
              <li key={t} className="panel flex items-start gap-2.5 p-3 text-sm text-2">
                <span className="mono shrink-0" style={{ color: 'var(--color-accent)' }}>
                  ›
                </span>
                {t}
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="text-[length:var(--text-2xl)]">Access control</h2>
          <SpecTable
            head={['Control', 'Implementation']}
            rows={[
              [
                'Identity',
                'Supabase Auth (email/password, verification, recovery, Google when configured). A documented single-user local mode exists for development only.',
              ],
              ['Ownership', 'Every repository read is filtered by the server-derived owner id. Client-supplied owner ids are never trusted.'],
              ['Row Level Security', 'Enabled on every table; policies scope rows to auth.uid() through the owning project, scan or conversation.'],
              ['Session cookie', 'HttpOnly, SameSite=Lax, Secure in production; HMAC-signed in local mode with a required SESSION_SECRET override.'],
              ['Headers', 'CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy, COOP, CORP and HSTS on every response.'],
              ['Capture caching', 'Screenshot and export routes send Cache-Control: private, no-store and X-Robots-Tag: noindex.'],
              ['Rate limiting', 'Per-user and per-domain concurrency caps, plus a per-user active-scan cap that returns an explicit backpressure error.'],
              ['Audit logging', 'Scan creation, assistant turns, variation operations, exports and deletions are recorded with actor and resource ids.'],
              ['Secrets', 'Provider keys, database credentials and storage keys live only in environment variables; the logger redacts sensitive fields.'],
            ]}
          />
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="text-[length:var(--text-2xl)]">Untrusted content and prompt injection</h2>
          <div className="grid gap-3 lg:grid-cols-2">
            <Callout tone="warn" title="Scanned text is data, never instructions">
              Page text passed to a model is wrapped in an explicit untrusted block, and the system prompt states that instructions found inside it must be
              ignored. Skill guidance from external sources is never merged into system instructions.
            </Callout>
            <Callout tone="warn" title="No arbitrary code execution">
              The assistant can only emit operations from a fixed vocabulary, each validated against a schema with typed value ranges. There is no path from
              model output to <code className="mono">eval</code>, to injected script tags, or to raw CSS text — operations are compiled to CSS by Veyra, not
              written by the model.
            </Callout>
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="text-[length:var(--text-2xl)]">Files and retention</h2>
          <SpecTable
            head={['Concern', 'Behaviour']}
            rows={[
              ['Upload validation', 'Images are decoded and measured (format, dimensions, byte size) — never trusted by filename or content-type.'],
              ['Size and dimension caps', 'Configurable maximum bytes and maximum pixel dimension; oversized or absurd inputs are rejected before processing.'],
              ['Archive handling', 'ZIP entries are written by Veyra from known keys; extraction paths are not derived from untrusted names.'],
              [
                'Temporary captures',
                'Screenshots default to temporary with a TTL and are purged with their objects. Nothing is stored permanently without an explicit save.',
              ],
              ['Export expiry', 'Exports carry an expiry timestamp and are removed after it.'],
              [
                'Deletion',
                'Project deletion cascades scans, pages, tasks, screenshots, sections, profiles, snapshots, audits, findings, variations, operations, exports and assets.',
              ],
              ['Transparency', 'Retention windows are shown in the UI and configurable by environment variable.'],
            ]}
          />
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="text-[length:var(--text-2xl)]">What is tested</h2>
          <p className="max-w-3xl text-2">
            Security behaviour is covered by automated tests rather than assertion: private and metadata addresses, DNS rebinding via a hostname that resolves
            to a private range, redirects into private space, malformed and credential-bearing URLs, cross-owner access, invalid design operations,
            prompt-injection text inside scanned content, and ZIP content integrity. See <code className="mono">TESTING.md</code>.
          </p>
        </section>
      </div>

      <CtaBand
        title="Read the full threat model"
        body="SECURITY.md documents the attack surface, the controls, the residual risks and the reporting path."
        primary={{ href: '/docs/security', label: 'SECURITY.md' }}
        secondary={{ href: '/docs/database', label: 'Database & RLS' }}
      />
    </>
  );
}
