'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Chip, ErrorNote, InfoNote, Skeleton, useToast } from './ui';
import { IconChat, IconSpark, IconUndo, IconRedo, IconAlert } from './icons';
import type { AiMessage } from '@/lib/types';

const SUGGESTIONS = [
  'Make this hero section more premium.',
  'Change the background to forest green.',
  'Replace the typography with Inter.',
  'Make the navbar shorter.',
  'Increase whitespace between the cards.',
  'Make the footer less crowded.',
  'Create a dark editorial alternative.',
];

interface AppliedOp {
  operation: string;
  target: string;
  changes: Record<string, string | number>;
  reason?: string;
}

export function AiChat({
  projectId,
  pageId,
  sectionId,
  devicePreset,
  variationId,
  onVariationCreated,
  onPreviewRendered,
}: {
  projectId: string;
  pageId: string | null;
  sectionId: string | null;
  devicePreset: string | null;
  variationId: string | null;
  onVariationCreated?: (id: string) => void;
  onPreviewRendered?: (screenshotId: string) => void;
}) {
  const { push } = useToast();
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Provider status is one snapshot, updated in a single state write.
  const [aiState, setAiState] = useState<{
    configured: boolean | null;
    engine: { mode: 'model' | 'local-parser'; provider?: string; model?: string; skills: string[] } | null;
  }>({ configured: null, engine: null });
  const { engine, configured: aiConfigured } = aiState;
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    try {
      const [hist, status] = await Promise.all([
        fetch(`/api/assistant?projectId=${encodeURIComponent(projectId)}`).then((r) => (r.ok ? r.json() : null)),
        fetch('/api/ai/status').then((r) => (r.ok ? r.json() : null)),
      ]);
      if (hist?.messages) setMessages(hist.messages);
      if (status) setAiState({ configured: Boolean(status.configured), engine: status.engine ?? null });
    } catch {
      setError('Could not load the assistant history.');
    }
  }, [projectId]);

  // Loading the transcript on mount is a genuine "synchronise with an external
  // system" effect: the history lives in the API, not in React state, and the
  // setState calls happen after the awaits inside `load`, not synchronously
  // here — the directive sits on the call the analyser cannot see through.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  async function send(text: string, direct?: 'undo' | 'redo') {
    const instruction = direct === 'undo' ? 'Undo the last change.' : direct === 'redo' ? 'Redo the change I undid.' : text.trim();
    if (!instruction) {
      // Say why instead of returning silently: the Send button is no longer
      // disabled while the box is empty, so this path is now reachable.
      setError('Type an instruction for the assistant first.');
      inputRef.current?.focus();
      return;
    }
    if (!pageId) {
      setError('Select a page in the left panel first — the assistant needs a captured page to work on.');
      return;
    }
    setError(null);
    setInput('');
    setBusy(true);
    const optimistic: AiMessage = {
      id: `tmp-${Date.now()}`,
      conversationId: '',
      role: 'user',
      content: instruction,
      metadata: {},
      createdAt: new Date().toISOString(),
    };
    setMessages((m) => [...m, optimistic]);
    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId, pageId, sectionId, devicePreset, variationId, instruction }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        setError(json?.error || `Assistant request failed (HTTP ${res.status}).`);
        setMessages((m) => m.filter((x) => x.id !== optimistic.id));
        return;
      }
      setMessages((m) => [...m.filter((x) => x.id !== optimistic.id), json.userMessage, json.assistantMessage].filter(Boolean));
      if (json.engine) setAiState((prev) => ({ ...prev, engine: json.engine }));
      if (json.variationId && !variationId) onVariationCreated?.(json.variationId);
      if (json.preview?.rendered && json.preview.screenshotId) onPreviewRendered?.(json.preview.screenshotId);
      if (json.preview?.error) push(`Preview render failed: ${json.preview.error.slice(0, 120)}`, 'error');
      if (json.operationsRejected?.length) push(`${json.operationsRejected.length} operation(s) rejected by the schema validator`, 'error');
      if (json.operationsApplied?.length) push(`${json.operationsApplied.length} operation(s) applied to the isolated preview`, 'ok');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Assistant request failed.');
      setMessages((m) => m.filter((x) => x.id !== optimistic.id));
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  const contextBits = [
    pageId ? 'page selected' : 'no page selected',
    sectionId ? 'section selected' : null,
    devicePreset ? devicePreset : null,
    variationId ? 'variation active' : null,
  ].filter(Boolean) as string[];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--color-border)' }}>
        <div className="flex items-center gap-2">
          <IconChat size={15} style={{ color: 'var(--color-accent)' }} />
          <h2 className="label">Design assistant</h2>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => send('', 'undo')}
            disabled={busy || !variationId}
            title={!variationId ? 'Create or select a variation before undoing' : 'Undo the last change'}
            aria-label="Undo last change"
          >
            <IconUndo size={14} />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => send('', 'redo')}
            disabled={busy || !variationId}
            title={!variationId ? 'Create or select a variation before redoing' : 'Redo the change you undid'}
            aria-label="Redo change"
          >
            <IconRedo size={14} />
          </Button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-1.5" style={{ borderColor: 'var(--color-border)' }}>
        <span className="mono text-[10px] text-muted">CONTEXT</span>
        {contextBits.map((c) => (
          <Chip key={c}>{c}</Chip>
        ))}
        {engine ? <Chip active={engine.mode === 'model'}>{engine.mode === 'model' ? `${engine.provider}/${engine.model}` : 'local parser'}</Chip> : null}
      </div>

      {aiConfigured === false ? (
        <div className="border-b px-3 py-2" style={{ borderColor: 'var(--color-border)' }}>
          <InfoNote tone="warn">
            No AI provider is configured, so the assistant uses Veyra’s deterministic instruction parser. It handles colour, font, spacing, radius,
            container-width, dark-theme and undo/redo instructions. Open-ended design reasoning needs a provider — see{' '}
            <span className="mono">AI-ORCHESTRATION.md</span>.
          </InfoNote>
        </div>
      ) : null}

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {messages.length === 0 && !busy ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-2">
              Describe a change in plain language. The assistant maps it to validated design operations, applies them to an isolated preview of the captured
              page, then renders the result. The live website is never modified.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="chip transition-colors hover:border-veyra-accent"
                  style={{ cursor: 'pointer' }}
                  onClick={() => void send(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {messages.map((m) => {
          const meta = (m.metadata || {}) as {
            appliedCount?: number;
            rejectedCount?: number;
            operations?: AppliedOp[];
            preview?: { rendered: boolean; error?: string | null };
            mode?: string;
            skills?: string[];
          };
          const mine = m.role === 'user';
          return (
            <article key={m.id} className={`flex flex-col gap-1.5 ${mine ? 'items-end' : 'items-start'}`}>
              <div
                className="max-w-full rounded-md px-3 py-2 text-sm"
                style={{
                  background: mine ? 'var(--color-surface)' : 'var(--color-bg)',
                  border: `1px solid ${mine ? 'var(--color-border-strong)' : 'var(--color-border)'}`,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {m.content}
              </div>
              {!mine && meta.operations?.length ? (
                <div className="flex w-full flex-col gap-1">
                  {meta.operations.map((op, i) => (
                    <div
                      key={`${m.id}-${i}`}
                      className="mono rounded border px-2 py-1 text-[11px]"
                      style={{ borderColor: 'var(--color-border)', background: 'var(--color-bg-2)', color: 'var(--color-text-2)' }}
                    >
                      <span style={{ color: 'var(--color-accent)' }}>{op.operation}</span> → {op.target} ·{' '}
                      {Object.entries(op.changes)
                        .map(([k, v]) => `${k}:${v}`)
                        .join(', ')}
                      {op.reason ? <span className="text-muted"> — {op.reason}</span> : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {!mine && meta.preview?.error ? (
                <div className="w-full">
                  <ErrorNote>Renderer failed — changes recorded but not visually confirmed: {meta.preview.error}</ErrorNote>
                </div>
              ) : null}
              {!mine && meta.rejectedCount ? (
                <span className="mono flex items-center gap-1 text-[10px]" style={{ color: 'var(--color-error)' }}>
                  <IconAlert size={11} /> {meta.rejectedCount} operation(s) rejected
                </span>
              ) : null}
              {!mine && meta.skills?.length ? <span className="mono text-[10px] text-muted">skills: {meta.skills.join(', ')}</span> : null}
            </article>
          );
        })}

        {busy ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-14 w-full" />
            <span className="mono flex items-center gap-1.5 text-[10px] text-muted">
              <IconSpark size={11} className="pulse" /> validating operations → rendering isolated preview
            </span>
          </div>
        ) : null}
      </div>

      {error ? (
        <div className="px-3 pb-2">
          <ErrorNote onDismiss={() => setError(null)}>{error}</ErrorNote>
        </div>
      ) : null}

      <form
        className="flex items-end gap-2 border-t px-3 py-2"
        style={{ borderColor: 'var(--color-border)' }}
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <label htmlFor="assistant-input" className="sr-only">
          Instruction for the design assistant
        </label>
        <textarea
          id="assistant-input"
          ref={inputRef}
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }}
          placeholder={pageId ? 'e.g. Make this hero more premium…' : 'Select a page first…'}
          className="field flex-1 resize-none"
          style={{ minHeight: 44 }}
          disabled={busy}
        />
        <Button type="submit" variant="primary" disabled={busy} loading={busy}>
          Send
        </Button>
      </form>
    </div>
  );
}
