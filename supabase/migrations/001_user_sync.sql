-- Melora Movies — Phase 2 Per-User Cloud Sync & TV Pairing Migration
-- Run this in your Supabase Dashboard -> SQL Editor (do NOT run automatically on production).

create table if not exists public.melora_user_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  saved jsonb not null default '[]'::jsonb,
  removed jsonb not null default '{}'::jsonb,
  progress jsonb not null default '{}'::jsonb,
  prefs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.melora_user_state enable row level security;

drop policy if exists "melora_user_state_own_select" on public.melora_user_state;
create policy "melora_user_state_own_select"
  on public.melora_user_state for select
  using (auth.uid() = user_id);

drop policy if exists "melora_user_state_own_insert" on public.melora_user_state;
create policy "melora_user_state_own_insert"
  on public.melora_user_state for insert
  with check (auth.uid() = user_id);

drop policy if exists "melora_user_state_own_update" on public.melora_user_state;
create policy "melora_user_state_own_update"
  on public.melora_user_state for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "melora_user_state_own_delete" on public.melora_user_state;
create policy "melora_user_state_own_delete"
  on public.melora_user_state for delete
  using (auth.uid() = user_id);

-- Short-lived 6-character TV pairing codes (10 minute TTL)
create table if not exists public.melora_pair_codes (
  code text primary key check (char_length(code) between 6 and 12),
  user_id uuid references auth.users(id) on delete cascade,
  refresh_token text,
  status text not null default 'pending' check (status in ('pending', 'approved')),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  created_at timestamptz not null default now()
);

alter table public.melora_pair_codes enable row level security;

drop policy if exists "melora_pair_create" on public.melora_pair_codes;
create policy "melora_pair_create"
  on public.melora_pair_codes for insert
  with check (status = 'pending' and user_id is null);

drop policy if exists "melora_pair_poll" on public.melora_pair_codes;
create policy "melora_pair_poll"
  on public.melora_pair_codes for select
  using (expires_at > now());

drop policy if exists "melora_pair_approve" on public.melora_pair_codes;
create policy "melora_pair_approve"
  on public.melora_pair_codes for update
  using (auth.uid() is not null and status = 'pending' and expires_at > now())
  with check (auth.uid() = user_id and status = 'approved');

drop policy if exists "melora_pair_cleanup" on public.melora_pair_codes;
create policy "melora_pair_cleanup"
  on public.melora_pair_codes for delete
  using (auth.uid() = user_id or expires_at <= now());

-- Safe self-service account & cloud data deletion RPC
create or replace function public.delete_my_melora_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;
  delete from public.melora_pair_codes where user_id = uid;
  delete from public.melora_user_state where user_id = uid;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_melora_account() from public;
grant execute on function public.delete_my_melora_account() to authenticated;
