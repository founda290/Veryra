-- 0003_storage_bucket.sql
-- Private Supabase Storage bucket for object bytes (captures, previews,
-- thumbnails, exports) so a serverless / multi-replica deployment shares and
-- persists artefacts instead of writing them to per-instance local disk.
--
-- ROADMAP.md item 5 · DEPLOYMENT.md §5.2 · SECURITY.md §8b.
--
-- Idempotent: safe to re-run. The app targets this bucket by name; set
-- SUPABASE_STORAGE_BUCKET to override (lib/storage.ts → storageBucket()).
--
-- The bucket is PRIVATE and deliberately has NO storage policies. The app reads
-- and writes it with the service-role key, which bypasses storage RLS, so every
-- access is already ownership-checked in the API route before it reaches here.
-- Leaving policies absent means a publishable/anon key that somehow obtained a
-- bucket name still cannot list or download any object — defence in depth, not
-- the only layer.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types, avif_autodetection)
values (
  coalesce(nullif(current_setting('veyra.storage_bucket', true), ''), 'veyra-artefacts'),
  coalesce(nullif(current_setting('veyra.storage_bucket', true), ''), 'veyra-artefacts'),
  false,
  -- 25 MB, matching MAX_IMAGE_BYTES in the API layer; a single capture or
  -- export bundle never legitimately exceeds this.
  26214400,
  null, -- any mime type; lib/storage.ts sets the content type per object
  false
)
on conflict (id) do update
  set
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    updated_at = now();
