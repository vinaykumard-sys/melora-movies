-- Melora Movies — Supabase Cross-Device Cloud Sync Schema
-- Run this once in your Supabase Dashboard -> SQL Editor.

create table if not exists public.melora_sync (
  sync_code text primary key check (char_length(sync_code) between 4 and 64),
  saved jsonb not null default '[]'::jsonb,
  progress jsonb not null default '{}'::jsonb,
  pref_lang text not null default 'Original',
  updated_at timestamptz not null default now()
);

alter table public.melora_sync enable row level security;

-- Allow client apps using the publishable key to read & upsert by sync_code.
drop policy if exists "melora_sync_select" on public.melora_sync;
create policy "melora_sync_select"
  on public.melora_sync for select
  using (true);

drop policy if exists "melora_sync_insert" on public.melora_sync;
create policy "melora_sync_insert"
  on public.melora_sync for insert
  with check (char_length(sync_code) between 4 and 64);

drop policy if exists "melora_sync_update" on public.melora_sync;
create policy "melora_sync_update"
  on public.melora_sync for update
  using (true)
  with check (char_length(sync_code) between 4 and 64);
