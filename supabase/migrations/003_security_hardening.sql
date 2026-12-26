-- Melora Movies — Security Hardening Migration (003)
-- Replaces insecure anon SELECT/UPDATE RLS policies with scoped SECURITY DEFINER RPCs
-- and tightens telemetry constraints.

-- 1. TV Pairing Codes: remove public SELECT of refresh_token; use atomic claim RPC
drop policy if exists "melora_pair_poll" on public.melora_pair_codes;

create or replace function public.claim_melora_pair_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := upper(trim(coalesce(p_code, '')));
  v_user_id uuid;
  v_refresh_token text;
begin
  if char_length(v_code) < 6 or char_length(v_code) > 12 then
    return jsonb_build_object('status', 'invalid');
  end if;

  -- Atomically claim and delete an approved, unexpired pairing code so refresh_token is returned at most once.
  delete from public.melora_pair_codes
  where code = v_code
    and status = 'approved'
    and expires_at > now()
  returning user_id, refresh_token into v_user_id, v_refresh_token;

  if found then
    return jsonb_build_object(
      'status', 'approved',
      'user_id', v_user_id,
      'refresh_token', v_refresh_token
    );
  end if;

  if exists (
    select 1 from public.melora_pair_codes
    where code = v_code and expires_at > now()
  ) then
    return jsonb_build_object('status', 'pending');
  end if;

  return jsonb_build_object('status', 'not_found');
end;
$$;

revoke all on function public.claim_melora_pair_code(text) from public;
grant execute on function public.claim_melora_pair_code(text) to anon, authenticated;

-- 2. Legacy melora_sync table: revoke unauthenticated enumeration/overwrite if table exists
do $$
begin
  if to_regclass('public.melora_sync') is not null then
    drop policy if exists "melora_sync_select" on public.melora_sync;
    drop policy if exists "melora_sync_update" on public.melora_sync;
    drop policy if exists "melora_sync_insert" on public.melora_sync;
    revoke select, insert, update, delete on public.melora_sync from anon;
  end if;
end $$;

-- 3. Anonymous App Pings: replace open UPDATE USING (true) with safe upsert RPC (if table exists)
do $$
begin
  if to_regclass('public.melora_app_pings') is not null then
    drop policy if exists "anon update app ping" on public.melora_app_pings;
  end if;
end $$;

create or replace function public.record_melora_app_ping(
  p_install_id text,
  p_platform text,
  p_app_version text default 'unknown'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text := trim(coalesce(p_install_id, ''));
  v_ver text := left(coalesce(nullif(trim(p_app_version), ''), 'unknown'), 40);
begin
  if to_regclass('public.melora_app_pings') is null then
    return;
  end if;
  if char_length(v_id) < 8 or char_length(v_id) > 64 then
    raise exception 'Invalid install_id';
  end if;
  if p_platform not in ('android-mobile', 'android-tv', 'desktop') then
    raise exception 'Invalid platform';
  end if;

  insert into public.melora_app_pings (install_id, platform, app_version, first_seen_at, last_seen_at)
  values (v_id, p_platform, v_ver, now(), now())
  on conflict (install_id) do update
    set platform = excluded.platform,
        app_version = excluded.app_version,
        last_seen_at = now();
end;
$$;

revoke all on function public.record_melora_app_ping(text, text, text) from public;
grant execute on function public.record_melora_app_ping(text, text, text) to anon, authenticated;

-- 4. Download Events: constrain platform values (if table exists)
do $$
begin
  if to_regclass('public.melora_download_events') is not null then
    alter table public.melora_download_events
      drop constraint if exists melora_download_events_platform_check;

    alter table public.melora_download_events
      add constraint melora_download_events_platform_check
      check (platform in ('android-mobile', 'android-tv', 'linux', 'windows-setup', 'macos-arm64', 'macos-x64', 'desktop'));
  end if;
end $$;
