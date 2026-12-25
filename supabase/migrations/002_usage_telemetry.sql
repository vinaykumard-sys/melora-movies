-- Melora Movies — Anonymous Install & Download Telemetry (No PII, no IP, no watch history)
-- Run in Supabase SQL Editor: https://supabase.com/dashboard/project/shayisuhjkpuulmouxju/sql

create table if not exists public.melora_app_pings (
  install_id text primary key,
  platform text not null check (platform in ('android-mobile', 'android-tv', 'desktop')),
  app_version text not null default 'unknown',
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists idx_melora_pings_last_seen on public.melora_app_pings (last_seen_at desc);

create table if not exists public.melora_download_events (
  id bigint generated always as identity primary key,
  platform text not null,
  app_version text not null default 'unknown',
  created_at timestamptz not null default now()
);

alter table public.melora_app_pings enable row level security;
alter table public.melora_download_events enable row level security;

-- Allow apps to upsert their own anonymous install ping (no select of individual rows)
drop policy if exists "anon insert app ping" on public.melora_app_pings;
create policy "anon insert app ping"
  on public.melora_app_pings for insert
  with check (char_length(install_id) between 8 and 64);

drop policy if exists "anon update app ping" on public.melora_app_pings;
create policy "anon update app ping"
  on public.melora_app_pings for update
  using (true)
  with check (char_length(install_id) between 8 and 64);

-- Allow website to log anonymous download button clicks
drop policy if exists "anon insert download event" on public.melora_download_events;
create policy "anon insert download event"
  on public.melora_download_events for insert
  with check (char_length(platform) between 2 and 32);

-- Public aggregate summary RPC (returns counts only, never individual install_ids)
create or replace function public.get_melora_usage_summary()
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'total_installs', (select count(*) from public.melora_app_pings),
    'active_24h', (select count(*) from public.melora_app_pings where last_seen_at >= now() - interval '24 hours'),
    'active_7d', (select count(*) from public.melora_app_pings where last_seen_at >= now() - interval '7 days'),
    'by_platform', jsonb_build_object(
      'android-mobile', (select count(*) from public.melora_app_pings where platform = 'android-mobile'),
      'android-tv', (select count(*) from public.melora_app_pings where platform = 'android-tv'),
      'desktop', (select count(*) from public.melora_app_pings where platform = 'desktop')
    ),
    'web_download_clicks', (select count(*) from public.melora_download_events)
  );
$$;

grant execute on function public.get_melora_usage_summary() to anon, authenticated;
