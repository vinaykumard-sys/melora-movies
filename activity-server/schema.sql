-- Lagoon Movies activity log (Neon project "lagoon-logs").
-- The apps post batches to the `ingest` function, which only calls ingest() and report() below.

create table if not exists devices (
  id          uuid primary key,
  code        text not null,                 -- the "Log ID" the app shows, so a friend can read it out
  label       text,                          -- who it belongs to; set with: scripts/logs.sh name CODE "Anil's TV"
  platform    text not null,
  model       text,
  os          text,
  app_version text,
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);

create table if not exists events (
  id          bigint generated always as identity primary key,
  device_id   uuid not null references devices(id) on delete cascade,
  session_id  uuid not null,                 -- one per app launch
  seq         int  not null,                 -- order within the launch; makes retries harmless
  play_id     text,                          -- one per press of Play
  at          timestamptz not null,
  received_at timestamptz not null default now(),
  kind        text not null,
  level       text not null default 'info',
  app_version text,
  message     text,
  data        jsonb not null default '{}',
  unique (device_id, session_id, seq)
);
create index if not exists events_play on events (play_id, id) where play_id is not null;
create index if not exists events_kind_at on events (kind, at desc) where kind <> 'log';
create index if not exists events_received on events (received_at);
create index if not exists events_device_received on events (device_id, received_at);

-- Stores one batch. Returns how many events were new, or -1 when the sender is over a limit.
create or replace function ingest(p jsonb) returns int language plpgsql as $$
declare
  dev  jsonb := p->'device';
  did  uuid  := (dev->>'id')::uuid;
  skew interval := now() - to_timestamp((p->>'sent')::bigint / 1000.0);  -- TVs often have a wrong clock
  n    int;
begin
  -- The endpoint is public, so cap what a stranger could store.
  if not exists (select 1 from devices where id = did) and (select count(*) from devices) >= 300 then return -1; end if;
  if (select count(*) from events where device_id = did and received_at > now() - interval '1 day') > 40000 then return -1; end if;

  insert into devices as d (id, code, platform, model, os, app_version)
  values (did, upper(left(did::text, 6)), left(dev->>'platform', 40), left(dev->>'model', 120),
          left(dev->>'os', 120), left(dev->>'version', 40))
  on conflict (id) do update set platform = excluded.platform, model = excluded.model, os = excluded.os,
    app_version = excluded.app_version, last_seen = now();

  insert into events (device_id, session_id, seq, play_id, at, kind, level, app_version, message, data)
  select did, (e->>'s')::uuid, (e->>'n')::int, left(e->>'p', 80),
         to_timestamp((e->>'t')::bigint / 1000.0) + case when abs(extract(epoch from skew)) > 120 then skew else interval '0' end,
         left(e->>'k', 40), left(coalesce(e->>'l', 'info'), 10), left(e->>'v', 40), left(e->>'m', 4000),
         case when jsonb_typeof(e->'d') = 'object' and length((e->'d')::text) <= 12000 then e->'d' else '{}'::jsonb end
  from jsonb_array_elements(p->'events') e
  on conflict (device_id, session_id, seq) do nothing;
  get diagnostics n = row_count;

  -- Raw log lines are kept 30 days, everything else 180 days.
  if random() < 0.01 then
    delete from events where received_at < now() - case when kind = 'log' then interval '30 days' else interval '180 days' end;
  end if;
  return n;
end $$;

-- One row per press of Play.
create or replace view plays as
select
  e.play_id,
  min(e.at) as started,
  coalesce(d.label, d.code) as device,
  d.platform,
  max(e.app_version) as version,
  max(e.data->>'title') filter (where e.kind = 'play')
    || coalesce(' S' || nullif(max(e.data->>'season') filter (where e.kind = 'play'), '0')
             || 'E' || (max(e.data->>'episode') filter (where e.kind = 'play')), '') as title,
  max(e.data->>'language') filter (where e.kind = 'play') as language,
  case
    when bool_or(e.kind = 'failed') and bool_or(e.kind = 'playing') then 'interrupted'
    when bool_or(e.kind = 'failed') then 'never started'
    when bool_or(e.kind = 'playing') then 'played'
    when bool_or(e.kind = 'cancelled') then 'gave up waiting'
    when max(e.at) > now() - interval '2 minutes' then 'loading'
    else 'unknown'
  end as outcome,
  round((min((e.data->>'ms')::numeric) filter (where e.kind = 'playing')) / 1000, 1) as start_sec,
  max((e.data->>'position')::numeric) filter (where e.kind = 'progress') as reached_sec,
  max((e.data->>'duration')::numeric) filter (where e.kind = 'progress') as length_sec,
  count(*) filter (where e.kind = 'source') as sources_tried,
  count(*) filter (where e.kind = 'error') as errors,
  (array_agg(e.message order by e.id desc) filter (where e.kind in ('failed', 'error')))[1] as last_problem
from events e join devices d on d.id = e.device_id
where e.play_id is not null
group by e.play_id, d.id
having bool_or(e.kind = 'play');

-- Everything that went wrong, newest first when ordered by at.
create or replace view problems as
select e.at, coalesce(d.label, d.code) as device, d.platform, e.app_version as version, e.kind,
  (select p.data->>'title' from events p where p.play_id = e.play_id and p.kind = 'play' limit 1) as title,
  e.message, e.data, e.play_id
from events e join devices d on d.id = e.device_id
where e.kind in ('error', 'failed', 'crash', 'wrong_audio') or (e.kind = 'log' and e.level = 'error');

-- Which servers answer, over the last 7 days.
create or replace view servers as
select e.data->>'provider' as server, count(*) as asked,
  count(*) filter (where e.data->>'result' = 'ok') as found,
  count(*) filter (where e.data->>'result' = 'empty') as empty,
  count(*) filter (where e.data->>'result' not in ('ok', 'empty')) as failed,
  round(percentile_cont(0.5) within group (order by (e.data->>'ms')::numeric)::numeric / 1000, 1) as median_sec
from events e where e.kind = 'provider' and e.at > now() - interval '7 days'
group by 1;

create or replace function report(name text, arg text, n int) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  n := least(greatest(coalesce(n, 30), 1), 2000);
  case name
    when 'devices' then
      select jsonb_agg(x) into r from (select code, label, platform, model, os, app_version, first_seen, last_seen
        from devices order by last_seen desc limit n) x;
    when 'plays' then
      select jsonb_agg(x) into r from (select * from plays order by started desc limit n) x;
    when 'problems' then
      select jsonb_agg(x) into r from (select * from problems order by at desc limit n) x;
    when 'servers' then
      select jsonb_agg(x) into r from (select * from servers order by failed desc, asked desc limit n) x;
    when 'play' then
      select jsonb_agg(x) into r from (select at, kind, level, message, data from events
        where play_id = arg order by id limit n) x;
    when 'tail' then
      select jsonb_agg(x order by x.id) into r from (select e.id, e.at, d.code, e.kind, e.level, e.message, e.data
        from events e join devices d on d.id = e.device_id
        where arg is null or arg = '' or d.code = upper(arg)
          or d.label ilike replace(replace(replace(arg, '\', '\\'), '%', '\%'), '_', '\_') escape '\'
        order by e.id desc limit n) x;
    when 'name' then
      update devices set label = nullif(trim(substr(arg, 8)), '') where code = upper(left(arg, 6))
      returning jsonb_build_array(jsonb_build_object('code', code, 'label', label)) into r;
    else raise exception 'unknown report %', name;
  end case;
  return coalesce(r, '[]'::jsonb);
end $$;
