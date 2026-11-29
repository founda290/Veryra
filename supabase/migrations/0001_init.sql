-- Veyra initial schema (Postgres / Supabase)
-- Applied via `npm run db:migrate` (scripts/migrate.ts) or the Supabase connector.
-- Every table has RLS enabled; ownership is enforced by policy, never by client input.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------- users
create table if not exists public.users (
  id uuid primary key,
  email text not null unique,
  display_name text,
  created_at timestamptz not null default now()
);
alter table public.users enable row level security;
drop policy if exists users_select_own on public.users;
create policy users_select_own on public.users for select using (auth.uid() = id);
drop policy if exists users_insert_own on public.users;
create policy users_insert_own on public.users for insert with check (auth.uid() = id);
drop policy if exists users_update_own on public.users;
create policy users_update_own on public.users for update using (auth.uid() = id);

-- -------------------------------------------------------------- projects
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists projects_owner_idx on public.projects (owner_id, updated_at desc);
alter table public.projects enable row level security;
drop policy if exists projects_owner_all on public.projects;
create policy projects_owner_all on public.projects for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- ----------------------------------------------------------------- scans
create table if not exists public.scans (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null,
  source_url text not null,
  normalized_domain text not null,
  status text not null default 'queued'
    check (status in ('queued','discovering','capturing','analysing','completed','failed','cancelled')),
  configuration jsonb not null default '{}'::jsonb,
  progress jsonb not null default '{}'::jsonb,
  notes jsonb not null default '[]'::jsonb,
  limit_reached boolean not null default false,
  started_at timestamptz,
  completed_at timestamptz,
  error_summary text,
  created_at timestamptz not null default now()
);
create index if not exists scans_project_idx on public.scans (project_id, created_at desc);
create index if not exists scans_status_idx on public.scans (status);
alter table public.scans enable row level security;
drop policy if exists scans_owner_all on public.scans;
create policy scans_owner_all on public.scans for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- ------------------------------------------------------- discovered_pages
create table if not exists public.discovered_pages (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  url text not null,
  normalized_url text not null,
  depth integer not null default 0,
  discovery_source text not null default 'link' check (discovery_source in ('seed','sitemap','link','custom')),
  status text not null default 'discovered'
    check (status in ('discovered','queued','processing','captured','failed','skipped','blocked')),
  error_code text,
  title text,
  http_status integer,
  final_url text,
  unique (scan_id, normalized_url)
);
create index if not exists pages_scan_idx on public.discovered_pages (scan_id, status);
alter table public.discovered_pages enable row level security;
drop policy if exists pages_owner_all on public.discovered_pages;
create policy pages_owner_all on public.discovered_pages for all
  using (exists (select 1 from public.scans s where s.id = scan_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.scans s where s.id = scan_id and s.owner_id = auth.uid()));

-- --------------------------------------------------------- capture_tasks
create table if not exists public.capture_tasks (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  page_id uuid not null references public.discovered_pages(id) on delete cascade,
  browser_engine text not null check (browser_engine in ('chromium','firefox','webkit')),
  viewport_width integer not null,
  viewport_height integer not null,
  device_scale_factor numeric(4,2) not null default 1,
  device_preset text not null,
  capture_type text not null default 'full-page',
  status text not null default 'queued' check (status in ('queued','processing','captured','failed')),
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  error text
);
create index if not exists tasks_scan_idx on public.capture_tasks (scan_id, status);
alter table public.capture_tasks enable row level security;
drop policy if exists tasks_owner_all on public.capture_tasks;
create policy tasks_owner_all on public.capture_tasks for all
  using (exists (select 1 from public.scans s where s.id = scan_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.scans s where s.id = scan_id and s.owner_id = auth.uid()));

-- ----------------------------------------------------------- screenshots
create table if not exists public.screenshots (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null,
  page_id uuid not null,
  capture_task_id uuid,
  storage_key text not null,
  thumb_key text,
  width integer not null,
  height integer not null,
  format text not null default 'png',
  checksum text,
  temporary boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  saved boolean not null default false,
  name text,
  url text not null default '',
  page_url text not null default '',
  device_preset text not null default '',
  browser_engine text not null default 'chromium',
  capture_type text not null default 'full-page',
  viewport_width integer not null default 0,
  viewport_height integer not null default 0,
  device_scale_factor numeric(4,2) not null default 1,
  title text,
  partial boolean not null default false,
  kind text not null default 'capture'
    check (kind in ('capture','thumbnail','section','preview','heatmap','overlay','side-by-side')),
  parent_screenshot_id uuid references public.screenshots(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb
);
create index if not exists screenshots_scan_idx on public.screenshots (scan_id, kind);
create index if not exists screenshots_page_idx on public.screenshots (page_id);
create index if not exists screenshots_expiry_idx on public.screenshots (expires_at) where temporary and not saved;
alter table public.screenshots enable row level security;
drop policy if exists screenshots_owner_all on public.screenshots;
-- Ownership is resolved through the parent scan. Variation previews and
-- comparison artefacts are written with the scan_id of the page they derive
-- from, so one rule covers every screenshot kind.
create policy screenshots_owner_all on public.screenshots for all
  using (exists (select 1 from public.scans s where s.id = scan_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.scans s where s.id = scan_id and s.owner_id = auth.uid()));

-- --------------------------------------------------------- page_sections
create table if not exists public.page_sections (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.discovered_pages(id) on delete cascade,
  section_type text not null,
  selector_reference text not null default '',
  bounding_box jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  confidence numeric(4,3) not null default 0.5
);
create index if not exists sections_page_idx on public.page_sections (page_id);
alter table public.page_sections enable row level security;
drop policy if exists sections_owner_all on public.page_sections;
create policy sections_owner_all on public.page_sections for all
  using (exists (
    select 1 from public.discovered_pages dp join public.scans s on s.id = dp.scan_id
    where dp.id = page_id and s.owner_id = auth.uid()))
  with check (exists (
    select 1 from public.discovered_pages dp join public.scans s on s.id = dp.scan_id
    where dp.id = page_id and s.owner_id = auth.uid()));

-- ------------------------------------------------------- design_profiles
create table if not exists public.design_profiles (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null unique references public.discovered_pages(id) on delete cascade,
  typography jsonb not null default '{}'::jsonb,
  colors jsonb not null default '{}'::jsonb,
  spacing jsonb not null default '{}'::jsonb,
  layout jsonb not null default '{}'::jsonb,
  accessibility jsonb not null default '{}'::jsonb,
  design_tokens jsonb not null default '{}'::jsonb
);
alter table public.design_profiles enable row level security;
drop policy if exists profiles_owner_all on public.design_profiles;
create policy profiles_owner_all on public.design_profiles for all
  using (exists (
    select 1 from public.discovered_pages dp join public.scans s on s.id = dp.scan_id
    where dp.id = page_id and s.owner_id = auth.uid()))
  with check (exists (
    select 1 from public.discovered_pages dp join public.scans s on s.id = dp.scan_id
    where dp.id = page_id and s.owner_id = auth.uid()));

-- ------------------------------------------------------- html_snapshots
-- Captured markup used only for isolated redesign previews. Retention-limited.
create table if not exists public.html_snapshots (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null unique references public.discovered_pages(id) on delete cascade,
  html text not null,
  created_at timestamptz not null default now()
);
alter table public.html_snapshots enable row level security;
drop policy if exists html_owner_all on public.html_snapshots;
create policy html_owner_all on public.html_snapshots for all
  using (exists (
    select 1 from public.discovered_pages dp join public.scans s on s.id = dp.scan_id
    where dp.id = page_id and s.owner_id = auth.uid()))
  with check (exists (
    select 1 from public.discovered_pages dp join public.scans s on s.id = dp.scan_id
    where dp.id = page_id and s.owner_id = auth.uid()));

-- ---------------------------------------------------------------- audits
create table if not exists public.audits (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  scan_id uuid,
  page_id uuid,
  category text not null default 'design',
  status text not null default 'pending' check (status in ('pending','completed','failed')),
  scope text not null default 'page',
  summary text,
  ai_enhanced boolean not null default false,
  ai_model text,
  device_preset text,
  section_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists audits_project_idx on public.audits (project_id, created_at desc);
alter table public.audits enable row level security;
drop policy if exists audits_owner_all on public.audits;
create policy audits_owner_all on public.audits for all
  using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid()))
  with check (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid()));

-- -------------------------------------------------------- recommendations
create table if not exists public.recommendations (
  id uuid primary key default gen_random_uuid(),
  audit_id uuid not null references public.audits(id) on delete cascade,
  page_id uuid,
  section_id uuid,
  category text not null,
  priority text not null check (priority in ('critical','high','medium','low','informational')),
  description text not null,
  evidence text not null default '',
  recommendation text not null default '',
  expected_benefit text not null default '',
  affected_devices jsonb not null default '[]'::jsonb,
  confidence numeric(4,3) not null default 0.5,
  confidence_basis text not null default 'estimated' check (confidence_basis in ('measured','estimated')),
  implementation text not null default '',
  preview_available boolean not null default false,
  status text not null default 'open' check (status in ('open','accepted','rejected','dismissed','revisited')),
  created_at timestamptz not null default now()
);
create index if not exists recs_audit_idx on public.recommendations (audit_id, priority);
create index if not exists recs_status_idx on public.recommendations (status);
alter table public.recommendations enable row level security;
drop policy if exists recs_owner_all on public.recommendations;
create policy recs_owner_all on public.recommendations for all
  using (exists (select 1 from public.audits a where a.id = audit_id
                 and exists (select 1 from public.projects p where p.id = a.project_id and p.owner_id = auth.uid())))
  with check (exists (select 1 from public.audits a where a.id = audit_id
                 and exists (select 1 from public.projects p where p.id = a.project_id and p.owner_id = auth.uid())));

-- ------------------------------------------------------ design_variations
create table if not exists public.design_variations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  page_id uuid not null,
  parent_variation_id uuid references public.design_variations(id) on delete set null,
  name text not null,
  direction text not null default '',
  rationale text not null default '',
  device_assessment text not null default '',
  origin text not null default 'manual' check (origin in ('manual','ai')),
  design_tokens jsonb not null default '{}'::jsonb,
  revision integer not null default 0,
  undo_pointer integer not null default 0,
  preview_screenshot_id uuid,
  status text not null default 'draft' check (status in ('draft','rendered','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists variations_project_idx on public.design_variations (project_id, created_at desc);
alter table public.design_variations enable row level security;
drop policy if exists variations_owner_all on public.design_variations;
create policy variations_owner_all on public.design_variations for all
  using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid()))
  with check (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = auth.uid()));

-- ------------------------------------------------------ design_operations
create table if not exists public.design_operations (
  id uuid primary key default gen_random_uuid(),
  variation_id uuid not null references public.design_variations(id) on delete cascade,
  operation_type text not null,
  operation_payload jsonb not null default '{}'::jsonb,
  operation_order integer not null,
  created_at timestamptz not null default now(),
  unique (variation_id, operation_order)
);
alter table public.design_operations enable row level security;
drop policy if exists operations_owner_all on public.design_operations;
create policy operations_owner_all on public.design_operations for all
  using (exists (select 1 from public.design_variations v join public.projects p on p.id = v.project_id
                 where v.id = variation_id and p.owner_id = auth.uid()))
  with check (exists (select 1 from public.design_variations v join public.projects p on p.id = v.project_id
                 where v.id = variation_id and p.owner_id = auth.uid()));

-- ----------------------------------------------------- ai_conversations
create table if not exists public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null,
  created_at timestamptz not null default now(),
  unique (project_id, owner_id)
);
alter table public.ai_conversations enable row level security;
drop policy if exists conversations_owner_all on public.ai_conversations;
create policy conversations_owner_all on public.ai_conversations for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- ------------------------------------------------------------ ai_messages
create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant','system')),
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists messages_conversation_idx on public.ai_messages (conversation_id, created_at);
alter table public.ai_messages enable row level security;
drop policy if exists messages_owner_all on public.ai_messages;
create policy messages_owner_all on public.ai_messages for all
  using (exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.owner_id = auth.uid()))
  with check (exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.owner_id = auth.uid()));

-- ------------------------------------------------------------ saved_assets
create table if not exists public.saved_assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  project_id uuid references public.projects(id) on delete cascade,
  storage_key text not null,
  asset_type text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists assets_owner_idx on public.saved_assets (owner_id, created_at desc);
alter table public.saved_assets enable row level security;
drop policy if exists assets_owner_all on public.saved_assets;
create policy assets_owner_all on public.saved_assets for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- ---------------------------------------------------------------- exports
create table if not exists public.exports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null,
  export_type text not null,
  storage_key text not null default '',
  status text not null default 'pending' check (status in ('pending','ready','failed')),
  file_name text,
  mime_type text,
  bytes integer,
  error text,
  options jsonb,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists exports_project_idx on public.exports (project_id, created_at desc);
alter table public.exports enable row level security;
drop policy if exists exports_owner_all on public.exports;
create policy exports_owner_all on public.exports for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- ----------------------------------------------------------- usage_events
create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  project_id uuid,
  operation text not null,
  provider text not null default '',
  model text not null default '',
  units integer not null default 0,
  estimated_cost numeric(12,6) not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists usage_owner_idx on public.usage_events (owner_id, created_at desc);
alter table public.usage_events enable row level security;
drop policy if exists usage_owner_all on public.usage_events;
create policy usage_owner_all on public.usage_events for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- ----------------------------------------------------------- audit_logs
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  action text not null,
  resource_type text not null,
  resource_id text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_actor_idx on public.audit_logs (actor_id, created_at desc);
alter table public.audit_logs enable row level security;
drop policy if exists audit_logs_owner_select on public.audit_logs;
create policy audit_logs_owner_select on public.audit_logs for select using (actor_id = auth.uid());
-- Inserts come from the service role (worker/API), bypassing RLS by design.

-- ------------------------------------------------------------------- jobs
-- Durable queue when Redis is unavailable. Redis/BullMQ is preferred in
-- production; this table backs recovery, auditability and the poll-mode worker.
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  owner_id uuid not null,
  project_id uuid,
  scan_id uuid,
  priority integer not null default 5,
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  status text not null default 'queued' check (status in ('queued','processing','completed','failed','dead')),
  idempotency_key text not null unique,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  error text
);
create index if not exists jobs_queue_idx on public.jobs (status, priority, created_at);
create index if not exists jobs_scan_idx on public.jobs (scan_id);
alter table public.jobs enable row level security;
drop policy if exists jobs_owner_select on public.jobs;
create policy jobs_owner_select on public.jobs for select using (owner_id = auth.uid());

-- ------------------------------------------------------- updated_at trigger
create or replace function public.set_updated_at() returns trigger as $$
begin new.updated_at = now(); return new; end;
$$ language plpgsql;

drop trigger if exists projects_updated_at on public.projects;
create trigger projects_updated_at before update on public.projects
  for each row execute function public.set_updated_at();
drop trigger if exists variations_updated_at on public.design_variations;
create trigger variations_updated_at before update on public.design_variations
  for each row execute function public.set_updated_at();
drop trigger if exists jobs_updated_at on public.jobs;
create trigger jobs_updated_at before update on public.jobs
  for each row execute function public.set_updated_at();

-- --------------------------------------------------- retention (expiry jobs)
-- Temporary screenshots and exports expire. Run by the worker; safe to repeat.
create or replace function public.purge_expired_screenshots() returns integer as $$
declare removed integer;
begin
  delete from public.screenshots
   where temporary and not saved and expires_at is not null and expires_at < now();
  get diagnostics removed = row_count;
  return removed;
end;
$$ language plpgsql security definer;
