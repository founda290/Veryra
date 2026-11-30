-- Veyra cascade integrity
--
-- Why this migration exists: `deleteProject` in the file backend removes the
-- project's screenshots and jobs along with everything else (src/lib/store.ts).
-- The Postgres schema cascaded through scans → pages → tasks but **not** through
-- screenshots or jobs, whose `scan_id` / `page_id` / `project_id` columns carried
-- no foreign key. On a real database a project delete therefore left behind:
--   • screenshot rows pointing at a scan that no longer exists, each still
--     holding object-storage bytes that nothing can reach or purge, and
--   • job rows a worker could claim for a project that no longer exists.
-- The two backends must agree, so the database now enforces the same cascade.
--
-- Idempotent, like 0001: constraints are dropped before being re-added, and any
-- pre-existing orphan rows are removed first because a foreign key cannot be
-- added while dangling references exist. Orphans are unreachable by definition —
-- every read path joins through the project — so removing them loses nothing.

-- ------------------------------------------------------------ orphan cleanup
delete from public.screenshots s
 where not exists (select 1 from public.scans sc where sc.id = s.scan_id);

delete from public.screenshots s
 where not exists (select 1 from public.discovered_pages p where p.id = s.page_id);

update public.screenshots s
   set capture_task_id = null
 where s.capture_task_id is not null
   and not exists (select 1 from public.capture_tasks t where t.id = s.capture_task_id);

delete from public.jobs j
 where j.project_id is not null
   and not exists (select 1 from public.projects p where p.id = j.project_id);

delete from public.jobs j
 where j.scan_id is not null
   and not exists (select 1 from public.scans s where s.id = j.scan_id);

-- ------------------------------------------------------------- screenshots
alter table public.screenshots drop constraint if exists screenshots_scan_fk;
alter table public.screenshots
  add constraint screenshots_scan_fk foreign key (scan_id)
  references public.scans(id) on delete cascade;

alter table public.screenshots drop constraint if exists screenshots_page_fk;
alter table public.screenshots
  add constraint screenshots_page_fk foreign key (page_id)
  references public.discovered_pages(id) on delete cascade;

alter table public.screenshots drop constraint if exists screenshots_task_fk;
alter table public.screenshots
  add constraint screenshots_task_fk foreign key (capture_task_id)
  references public.capture_tasks(id) on delete set null;

create index if not exists screenshots_task_idx on public.screenshots (capture_task_id);

-- -------------------------------------------------------------------- jobs
alter table public.jobs drop constraint if exists jobs_project_fk;
alter table public.jobs
  add constraint jobs_project_fk foreign key (project_id)
  references public.projects(id) on delete cascade;

alter table public.jobs drop constraint if exists jobs_scan_fk;
alter table public.jobs
  add constraint jobs_scan_fk foreign key (scan_id)
  references public.scans(id) on delete cascade;

create index if not exists jobs_project_idx on public.jobs (project_id);
