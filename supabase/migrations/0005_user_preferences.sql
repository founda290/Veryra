-- Veyra AI user preferences
--
-- One row per user for engine-level choices that are theirs to make. The first
-- one is the built-in Veyra AI toggle: a keyless, rules-based engine that runs
-- inside the app, reads only the user's own measured data, and never invents
-- numbers. Default ON — the product works fully without an external AI key.
--
-- Idempotent, like the earlier migrations.

-- ------------------------------------------------------- user_preferences
create table if not exists public.user_preferences (
  owner_id uuid primary key references public.users(id) on delete cascade,
  veyra_local_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists user_preferences_owner_idx on public.user_preferences (owner_id);

alter table public.user_preferences enable row level security;

drop policy if exists user_preferences_owner_all on public.user_preferences;
create policy user_preferences_owner_all on public.user_preferences
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

drop trigger if exists user_preferences_updated_at on public.user_preferences;
create trigger user_preferences_updated_at
  before update on public.user_preferences
  for each row execute function public.set_updated_at();
