-- Veyra BYOK provider keys
--
-- Users store their own AI provider API keys from the dashboard. The key is
-- encrypted (AES-256-GCM) by the application before it reaches this table, so
-- the database only ever holds ciphertext; no policy here needs to protect
-- plaintext because none is ever written. Reads go through the service role
-- with the same ownership checks every other table uses.
--
-- Idempotent, like the earlier migrations.

-- ---------------------------------------------------------- provider_keys
create table if not exists public.provider_keys (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  provider text not null,
  label text not null default '',
  base_url text not null,
  model text not null,
  capabilities jsonb not null default '["text"]'::jsonb,
  encrypted_key text not null,
  key_hint text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, provider, base_url)
);
create index if not exists provider_keys_owner_idx on public.provider_keys (owner_id, provider);
alter table public.provider_keys enable row level security;
drop policy if exists provider_keys_owner_all on public.provider_keys;
create policy provider_keys_owner_all on public.provider_keys for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop trigger if exists provider_keys_updated_at on public.provider_keys;
create trigger provider_keys_updated_at before update on public.provider_keys
  for each row execute function public.set_updated_at();
