'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Field, InfoNote, Input, Select } from './ui';
import { IconCheck, IconLock, IconAlert } from './icons';
import type { ByokPreset, ProviderKeyMeta } from '@/lib/types';

/**
 * Dashboard BYOK surface: paste a provider API key, see it masked, delete it.
 * The key itself is written once and never rendered — the API returns only a
 * hint (last 4 characters) and this component never holds more than the
 * in-progress form field.
 */
export function ByokProviders({ presets, storageReady }: { presets: ByokPreset[]; storageReady: boolean }) {
  const [keys, setKeys] = useState<ProviderKeyMeta[]>([]);
  const [veyraEnabled, setVeyraEnabled] = useState(true);
  const [veyraLoaded, setVeyraLoaded] = useState(false);
  const [veyraBusy, setVeyraBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [provider, setProvider] = useState(presets[0]?.id ?? 'custom');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [veyraNote, setVeyraNote] = useState<string | null>(null);

  const selected = presets.find((p) => p.id === provider);
  const custom = provider === 'custom';

  const reload = useCallback(async () => {
    const res = await fetch('/api/settings/providers');
    if (res.ok) {
      const data = (await res.json()) as { keys: ProviderKeyMeta[]; veyraLocal?: { enabled: boolean } };
      setKeys(data.keys);
      if (data.veyraLocal) {
        setVeyraEnabled(data.veyraLocal.enabled);
        setVeyraLoaded(true);
      }
    }
    setLoaded(true);
  }, []);

  // Loading the saved keys on mount is a genuine "synchronise with an external
  // system" effect: the keys live in the API, not in React state, and the
  // setState calls happen after the awaits inside `reload`, not synchronously
  // here — the directive sits on the call the analyser cannot see through.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const res = await fetch('/api/settings/providers', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider, apiKey, baseUrl: baseUrl || undefined, model: model || undefined }),
      });
      const data = (await res.json()) as { key?: ProviderKeyMeta; error?: string };
      if (!res.ok) throw new Error(data.error || 'Saving the key failed.');
      setApiKey('');
      setBaseUrl('');
      setModel('');
      setSaved(`${data.key?.label ?? data.key?.provider} saved — ends in …${data.key?.keyHint}`);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/settings/providers?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 204) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || 'Deleting the key failed.');
      }
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleVeyra(next: boolean) {
    const prev = veyraEnabled;
    setVeyraEnabled(next);
    setVeyraBusy(true);
    setVeyraNote(null);
    try {
      const res = await fetch('/api/settings/providers', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ veyraLocalEnabled: next }),
      });
      const data = (await res.json()) as { veyraLocal?: { enabled: boolean }; error?: string };
      if (!res.ok) throw new Error(data.error || 'Changing the setting failed.');
      setVeyraEnabled(data.veyraLocal?.enabled ?? next);
      setVeyraNote(next ? 'Veyra AI (built-in) is on — it answers from your real scan data.' : 'Veyra AI (built-in) is off.');
    } catch (e) {
      setVeyraEnabled(prev);
      setVeyraNote(e instanceof Error ? e.message : String(e));
    } finally {
      setVeyraBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border p-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm">
            <strong>Veyra AI (built-in)</strong>
            <span className="rounded bg-accent/15 px-1.5 py-0.5 text-xs text-accent">no key needed</span>
          </div>
          <p className="mt-1 text-xs text-2">
            Works without any API key. It reads your real scan data — progress, pages, findings — and answers in plain English. It never invents numbers and
            never changes your design. Providers below are only used when you add your own key.
          </p>
          {veyraNote ? <p className="mt-1 text-xs text-accent">{veyraNote}</p> : null}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={veyraEnabled}
          aria-label="Veyra AI (built-in)"
          disabled={!veyraLoaded || veyraBusy}
          onClick={() => void toggleVeyra(!veyraEnabled)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-150 ${veyraEnabled ? 'bg-accent' : 'bg-border'} disabled:opacity-50`}
        >
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-150 ${veyraEnabled ? 'left-[22px]' : 'left-0.5'}`} />
        </button>
      </div>

      <InfoNote tone={storageReady ? 'info' : 'warn'}>
        {storageReady ? (
          <>
            <IconLock size={13} className="inline mr-1.5" />
            Your key is encrypted (AES-256-GCM) before it is stored and is never sent back to the browser — only the last 4 characters are ever shown. Requests
            using your key are billed by the provider, not by Veyra.
          </>
        ) : (
          <>
            <IconAlert size={13} className="inline mr-1.5" />
            Key storage is disabled: this deployment has no SESSION_SECRET. The operator must set one before keys can be saved.
          </>
        )}
      </InfoNote>

      {saved ? (
        <InfoNote tone="ok">
          <IconCheck size={13} className="inline mr-1.5" />
          {saved}
        </InfoNote>
      ) : null}
      {error ? (
        <InfoNote tone="warn">
          <IconAlert size={13} className="inline mr-1.5" />
          {error}
        </InfoNote>
      ) : null}

      {loaded && keys.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm">
              <span>
                <strong>{k.label}</strong>
                <span className="text-2 ml-2">
                  {k.model} · …{k.keyHint}
                </span>
              </span>
              <Button variant="secondary" size="sm" onClick={() => void remove(k.id)} disabled={busy}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Provider" htmlFor="byok-provider">
          <Select
            id="byok-provider"
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value);
              setError(null);
            }}
          >
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
                {p.devOnly ? ' (dev only)' : ''}
              </option>
            ))}
            <option value="custom">Custom OpenAI-compatible…</option>
          </Select>
        </Field>
        <Field label="API key" htmlFor="byok-key" required>
          <Input
            id="byok-key"
            type="password"
            autoComplete="off"
            placeholder={selected ? `${selected.label} key` : 'sk-…'}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
        </Field>
        {selected ? (
          <div className="text-xs text-2 sm:col-span-2">
            Default model <code>{selected.defaultModel}</code> ·{' '}
            <a href={selected.keyUrl} target="_blank" rel="noreferrer" className="underline">
              get a key
            </a>
          </div>
        ) : null}
        {custom ? (
          <>
            <Field label="Base URL" htmlFor="byok-baseurl" required hint="OpenAI-compatible endpoint, e.g. https://api.example.com/v1">
              <Input id="byok-baseurl" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://…" />
            </Field>
            <Field label="Model id" htmlFor="byok-model" required>
              <Input id="byok-model" value={model} onChange={(e) => setModel(e.target.value)} placeholder="model-id" />
            </Field>
          </>
        ) : null}
      </div>

      <div>
        <Button
          variant="primary"
          onClick={() => void save()}
          loading={busy}
          disabled={!storageReady || !apiKey.trim() || (custom && (!baseUrl.trim() || !model.trim()))}
        >
          Save key
        </Button>
      </div>
    </div>
  );
}
