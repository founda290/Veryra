'use client';

import { useState } from 'react';
import { PriorityBadge, Button, Chip, useToast } from './ui';
import { IconCheck, IconX, IconChevron, IconCode } from './icons';
import type { Recommendation } from '@/lib/types';

const CATEGORY_LABEL: Record<string, string> = {
  colour: 'Colour',
  typography: 'Typography',
  spacing: 'Spacing',
  layout: 'Layout',
  navigation: 'Navigation',
  components: 'Components',
  assets: 'Visual assets',
  responsiveness: 'Responsiveness',
  accessibility: 'Accessibility',
};

export function RecommendationCard({
  rec,
  projectId,
  onChange,
  compact,
}: {
  rec: Recommendation;
  projectId: string;
  onChange?: () => void;
  compact?: boolean;
}) {
  const { push } = useToast();
  const [open, setOpen] = useState(!compact);
  const [busy, setBusy] = useState(false);

  async function setStatus(status: 'accepted' | 'rejected' | 'dismissed' | 'revisited' | 'open') {
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/recommendations/${rec.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error || `HTTP ${res.status}`);
      }
      push(`Recommendation ${status}`, 'ok');
      onChange?.();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Could not update recommendation', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="panel flex flex-col gap-2 p-3" aria-labelledby={`rec-${rec.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <PriorityBadge priority={rec.priority} />
            <Chip>{CATEGORY_LABEL[rec.category] || rec.category}</Chip>
            <Chip>{rec.confidenceBasis === 'measured' ? 'measured' : 'estimate'}</Chip>
            <span className="mono text-[10px] text-muted">{Math.round(rec.confidence * 100)}% confidence</span>
          </div>
          <h3 id={`rec-${rec.id}`} className="text-md leading-snug">
            {rec.description}
          </h3>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Collapse details' : 'Expand details'}>
          <IconChevron size={14} className={`transition-transform ${open ? 'rotate-90' : ''}`} />
        </Button>
      </div>

      {open ? (
        <div className="flex flex-col gap-2 border-t pt-2 text-sm" style={{ borderColor: 'var(--color-border)' }}>
          <Detail label="Evidence" body={rec.evidence} mono />
          <Detail label="Explanation" body={rec.recommendation} />
          <Detail label="Expected benefit" body={rec.expectedBenefit} />
          <Detail label="Affected devices" body={rec.affectedDevices.join(', ') || 'all captured'} mono />
          <Detail label="Implementation" body={rec.implementation} icon={<IconCode size={12} />} />
          {rec.confidenceBasis === 'estimated' ? (
            <p className="text-xs" style={{ color: 'var(--color-warning)' }}>
              This finding is an estimate derived from captured styles, not a verified accessibility or performance measurement.
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5 border-t pt-2" style={{ borderColor: 'var(--color-border)' }}>
        <span className="mono mr-auto text-[10px] text-muted">status: {rec.status}</span>
        <Button size="sm" variant={rec.status === 'accepted' ? 'primary' : 'secondary'} disabled={busy} onClick={() => void setStatus('accepted')}>
          <IconCheck size={13} /> Accept
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void setStatus(rec.status === 'revisited' ? 'open' : 'revisited')}>
          Revisit
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void setStatus('dismissed')}>
          Dismiss
        </Button>
        <Button size="sm" variant="danger" disabled={busy} onClick={() => void setStatus('rejected')}>
          <IconX size={13} /> Reject
        </Button>
      </div>
    </article>
  );
}

function Detail({ label, body, mono, icon }: { label: string; body: string; mono?: boolean; icon?: React.ReactNode }) {
  if (!body) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="label">{label}</span>
      <p className={`${mono ? 'mono' : ''} text-2`} style={{ fontSize: mono ? 12 : undefined }}>
        {icon} {body}
      </p>
    </div>
  );
}
