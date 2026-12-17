-- Smart Routine Cube: cloud database.
--
-- People can read only their own rows. Nobody writes to the tables directly: every change goes
-- through one of the functions at the bottom, which check who is asking and what they sent.

create schema if not exists private;
revoke all on schema private from public;

-- ---------- Tables ----------

-- One cube per person: its settings and what it is doing right now.
create table public.cubes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  mode text not null default 'simulator' check (mode in ('simulator', 'device')),
  face text not null default 'TOP' check (face in ('TOP', 'RIGHT', 'BOTTOM', 'LEFT', 'FRONT', 'BACK')),
  face_since timestamptz not null default now(),
  open_since timestamptz,
  last_seen timestamptz not null default now(),
  live jsonb not null default '{}',
  calibration jsonb not null check (jsonb_typeof(calibration) = 'object' and length(calibration::text) < 3000),
  timezone text not null default 'UTC',
  config_version int not null default 1,
  history_version int not null default 1,
  watched_at timestamptz,
  nudged_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp()
);
comment on table public.cubes is 'One row per person: cube settings and current position.';
comment on column public.cubes.open_since is 'Start of the session being recorded now. Moves to the sessions table when it ends.';

-- The task on each side that tracks time.
create table public.faces (
  user_id uuid not null references public.cubes (user_id) on delete cascade,
  face text not null check (face in ('TOP', 'RIGHT', 'BOTTOM', 'LEFT')),
  name text not null check (name = btrim(name) and length(name) between 1 and 40),
  category text not null check (category in ('coding', 'study', 'rest', 'planning', 'reading', 'workout')),
  goal_minutes int not null check (goal_minutes between 0 and 1440),
  description text not null default '' check (length(description) <= 160),
  primary key (user_id, face)
);
comment on table public.faces is 'The task, daily goal and category on each side.';

-- Finished stretches of time.
create table public.sessions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.cubes (user_id) on delete cascade,
  face text not null check (face in ('TOP', 'RIGHT', 'BOTTOM', 'LEFT')),
  task_name text not null check (length(task_name) between 1 and 40),
  category text not null check (category in ('coding', 'study', 'rest', 'planning', 'reading', 'workout')),
  started_at timestamptz not null,
  ended_at timestamptz not null check (ended_at > started_at),
  source text not null check (source in ('sample', 'simulator', 'device'))
);
create index sessions_by_time on public.sessions (user_id, ended_at);
comment on table public.sessions is 'Time tracked. source says whether it came from a real cube, the simulator or sample data.';

-- Keys that let a real cube report without a password. Only a fingerprint (hash) of each key is stored.
create table public.device_keys (
  user_id uuid primary key references public.cubes (user_id) on delete cascade,
  key_hash text not null unique,
  hint text not null,
  created_at timestamptz not null default now()
);

-- ---------- Who can see what ----------

alter table public.cubes enable row level security;
alter table public.faces enable row level security;
alter table public.sessions enable row level security;
alter table public.device_keys enable row level security;

create policy "Own cube only" on public.cubes for select to authenticated using (user_id = (select auth.uid()));
create policy "Own tasks only" on public.faces for select to authenticated using (user_id = (select auth.uid()));
create policy "Own history only" on public.sessions for select to authenticated using (user_id = (select auth.uid()));
-- device_keys has no policy on purpose: only the functions below can reach it.

revoke all on public.cubes, public.faces, public.sessions, public.device_keys from public, anon, authenticated;
grant select on public.cubes, public.faces, public.sessions to authenticated;

-- Pushes changes to open dashboards. The same rules apply, so each person only receives their own row.
alter publication supabase_realtime add table public.cubes;

-- ---------- Internal helpers (not reachable from outside) ----------

create function private.touch() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;
create trigger touch before update on public.cubes for each row execute function private.touch();

create function private.me() returns uuid language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is null then raise exception using errcode = 'PT401', message = 'Sign in first.'; end if;
  return auth.uid();
end $$;

-- A quiet cube counts as offline after this long. Browsers slow down hidden tabs to one
-- message a minute, so the simulator gets more time.
create function private.quiet_limit(p_mode text) returns interval language sql immutable set search_path = '' as
  $$ select case when p_mode = 'device' then interval '25 seconds' else interval '150 seconds' end $$;

create function private.number_in(p_value jsonb, p_min numeric, p_max numeric) returns numeric language plpgsql immutable set search_path = '' as $$
declare n numeric;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'number' then raise exception 'A reading is missing or is not a number.'; end if;
  n := p_value::text::numeric;
  if n not between p_min and p_max then raise exception 'A reading is out of range.'; end if;
  return n;
end $$;

create function private.default_faces(p_user uuid) returns void language sql set search_path = '' as $$
  insert into public.faces (user_id, face, name, category, goal_minutes, description) values
    (p_user, 'TOP', 'Deep Work & Coding', 'coding', 180, 'Programming, firmware and problem solving'),
    (p_user, 'RIGHT', 'Study & Research', 'study', 120, 'Papers, datasheets and lecture notes'),
    (p_user, 'BOTTOM', 'Rest & Meditation', 'rest', 60, 'Tea, a walk, time away from screens'),
    (p_user, 'LEFT', 'Project Planning & Review', 'planning', 45, 'Planning, reviews and note taking')
  on conflict (user_id, face) do update
    set name = excluded.name, category = excluded.category, goal_minutes = excluded.goal_minutes, description = excluded.description
$$;

-- Ends the session in progress. Turns shorter than 10 seconds are dropped.
create function private.close_session(p_user uuid, p_end timestamptz) returns void language plpgsql set search_path = '' as $$
declare c public.cubes;
begin
  select * into c from public.cubes where user_id = p_user for update;
  if c.open_since is null then return; end if;
  if p_end - c.open_since >= interval '10 seconds' then
    insert into public.sessions (user_id, face, task_name, category, started_at, ended_at, source)
      select p_user, f.face, f.name, f.category, c.open_since, p_end, c.mode
      from public.faces f where f.user_id = p_user and f.face = c.face;
    update public.cubes set history_version = history_version + 1 where user_id = p_user;
  end if;
  update public.cubes set open_since = null where user_id = p_user;
end $$;

-- Time today by side and category, in the person's own time zone, including the session in progress.
create function private.today(p_user uuid) returns table (face text, category text, seconds numeric) language sql stable set search_path = '' as $$
  with day as (
    select c.*, date_trunc('day', now() at time zone c.timezone) at time zone c.timezone as start
    from public.cubes c where c.user_id = p_user
  ), spans as (
    select s.face, s.category, greatest(s.started_at, day.start) as a, s.ended_at as b
      from public.sessions s, day where s.user_id = p_user and s.ended_at > day.start
    union all
    select f.face, f.category, greatest(day.open_since, day.start), now()
      from day join public.faces f on f.user_id = p_user and f.face = day.face where day.open_since is not null
  )
  select spans.face, spans.category, sum(extract(epoch from b - a)) from spans group by 1, 2
$$;

-- True, at most once an hour, when focus time has run well ahead of rest. Same rule as shared/analytics.ts.
create function private.nudge(p_user uuid) returns boolean language plpgsql set search_path = '' as $$
declare
  focus constant text[] := array['coding', 'study', 'planning', 'reading'];
  goal_focus numeric; goal_rest numeric; did_focus numeric; did_rest numeric;
begin
  if not exists (
    select 1 from public.cubes c join public.faces f on f.user_id = c.user_id and f.face = c.face
    where c.user_id = p_user and f.category = any (focus) and coalesce(c.nudged_at < now() - interval '1 hour', true)
  ) then return false; end if;
  select coalesce(sum(goal_minutes) filter (where category = any (focus)), 0), coalesce(sum(goal_minutes) filter (where category = 'rest'), 0)
    into goal_focus, goal_rest from public.faces where user_id = p_user;
  select coalesce(sum(seconds) filter (where category = any (focus)), 0), coalesce(sum(seconds) filter (where category = 'rest'), 0)
    into did_focus, did_rest from private.today(p_user);
  if goal_focus = 0 or goal_rest = 0 or did_focus < 3600 or did_focus * goal_rest <= did_rest * goal_focus * 1.5 then return false; end if;
  update public.cubes set nudged_at = now() where user_id = p_user;
  return true;
end $$;

-- A sign of life from the simulator or a real cube. Starts, continues or ends sessions.
create function private.arrive(p_user uuid, p_source text, p_face text, p_live jsonb) returns boolean language plpgsql set search_path = '' as $$
declare c public.cubes; fresh boolean;
begin
  select * into c from public.cubes where user_id = p_user for update;
  fresh := c.mode <> p_source or c.last_seen < now() - private.quiet_limit(c.mode);
  if fresh then perform private.close_session(p_user, c.last_seen);   -- time with no signal must not count
  elsif c.face <> p_face then perform private.close_session(p_user, now());
  end if;
  update public.cubes set
    mode = p_source, face = p_face, live = p_live, last_seen = now(),
    face_since = case when fresh or face <> p_face then now() else face_since end,
    open_since = case when p_face in ('TOP', 'RIGHT', 'BOTTOM', 'LEFT') then coalesce(open_since, now()) end
  where user_id = p_user;
  return private.nudge(p_user);
end $$;

-- ---------- What the dashboard and phone can do (signed-in people only) ----------

-- Everything a screen needs, in one call. Creates the person's cube on their first visit.
create function public.open_cube(p_timezone text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := private.me(); c public.cubes;
begin
  insert into public.cubes (user_id, calibration) values (me, '{
    "offset": {"x": 0, "y": 0, "z": 0}, "alpha": 0.15, "holdMs": 600, "deadzone": 0.04, "screen": "auto",
    "map": {
      "TOP": {"axis": "z", "sign": 1, "threshold": 0.75}, "RIGHT": {"axis": "x", "sign": 1, "threshold": 0.75},
      "BOTTOM": {"axis": "z", "sign": -1, "threshold": 0.75}, "LEFT": {"axis": "x", "sign": -1, "threshold": 0.75},
      "FRONT": {"axis": "y", "sign": 1, "threshold": 0.75}, "BACK": {"axis": "y", "sign": -1, "threshold": 0.75}
    }}') on conflict do nothing;
  if found then perform private.default_faces(me); end if;

  if p_timezone is not null then
    begin
      perform now() at time zone p_timezone;
      update public.cubes set timezone = p_timezone where user_id = me and timezone <> p_timezone;
    exception when invalid_parameter_value then null;   -- unknown name: keep the saved one
    end;
  end if;

  select * into c from public.cubes where user_id = me;
  if c.last_seen < now() - private.quiet_limit(c.mode) then
    perform private.close_session(me, c.last_seen);
    select * into c from public.cubes where user_id = me;
  end if;

  return jsonb_build_object(
    'now', now(),
    'cube', to_jsonb(c),
    'faces', (select jsonb_object_agg(f.face, jsonb_build_object('name', f.name, 'category', f.category, 'goalMinutes', f.goal_minutes, 'description', f.description))
              from public.faces f where f.user_id = me),
    'sessions', (select coalesce(jsonb_agg(jsonb_build_object('face', s.face, 'taskName', s.task_name, 'category', s.category,
                   'start', round(extract(epoch from s.started_at) * 1000), 'end', round(extract(epoch from s.ended_at) * 1000), 'source', s.source) order by s.started_at), '[]')
                 from public.sessions s where s.user_id = me and s.ended_at > now() - interval '190 days'),
    'deviceKey', (select jsonb_build_object('hint', k.hint, 'createdAt', k.created_at) from public.device_keys k where k.user_id = me)
  );
end $$;

-- Called every 15 seconds by an open dashboard, and at once when the simulated cube changes side (p_face).
create function public.dashboard_open(p_face text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := private.me(); c public.cubes;
begin
  update public.cubes set watched_at = now() where user_id = me returning * into c;
  if c.mode = 'simulator' then
    perform private.arrive(me, 'simulator', coalesce(p_face, c.face), '{}');
    select * into c from public.cubes where user_id = me;
  end if;
  return to_jsonb(c);
end $$;

create function public.use_simulator() returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := private.me(); c public.cubes;
begin
  select * into c from public.cubes where user_id = me for update;
  if c.mode = 'device' and c.last_seen > now() - private.quiet_limit('device') then
    raise exception 'The real cube is still connected. Unplug it first.';
  end if;
  if c.mode = 'device' then perform private.arrive(me, 'simulator', c.face, '{}'); end if;
  select * into c from public.cubes where user_id = me;
  return to_jsonb(c);
end $$;

create function public.save_face(p_face text, p_name text, p_category text, p_goal_minutes int, p_description text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.me();
begin
  update public.faces set name = btrim(p_name), category = p_category, goal_minutes = p_goal_minutes, description = btrim(p_description)
    where user_id = me and face = p_face;
  if not found then raise exception 'Only TOP, RIGHT, BOTTOM and LEFT can have a task.'; end if;
  update public.cubes set config_version = config_version + 1 where user_id = me;
end $$;

create function public.reset_faces() returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.me();
begin
  perform private.default_faces(me);
  update public.cubes set config_version = config_version + 1 where user_id = me;
end $$;

create function public.save_calibration(p_calibration jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.cubes set calibration = p_calibration, config_version = config_version + 1 where user_id = private.me();
end $$;

-- Made-up history for trying out the charts.
create function public.add_sample_history(p_sessions jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.me();
begin
  if jsonb_array_length(p_sessions) > 500 then raise exception 'That is too much sample data.'; end if;
  delete from public.sessions where user_id = me and source = 'sample';
  insert into public.sessions (user_id, face, task_name, category, started_at, ended_at, source)
    select me, s->>'face', s->>'taskName', s->>'category', to_timestamp((s->>'start')::bigint / 1000.0), to_timestamp((s->>'end')::bigint / 1000.0), 'sample'
    from jsonb_array_elements(p_sessions) s;
  update public.cubes set history_version = history_version + 1 where user_id = me;
end $$;

-- Removes sample or simulated history. Time from a real cube can't be cleared this way.
create function public.clear_practice(p_source text) returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := private.me();
begin
  delete from public.sessions where user_id = me and source = p_source and source in ('sample', 'simulator');
  update public.cubes set history_version = history_version + 1 where user_id = me;
end $$;

-- Makes a key for a real cube and returns it once. Any earlier key stops working.
create function public.new_device_key() returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := private.me(); key text := 'cube_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into public.device_keys (user_id, key_hash, hint) values (me, encode(sha256(convert_to(key, 'UTF8')), 'hex'), right(key, 4))
    on conflict (user_id) do update set key_hash = excluded.key_hash, hint = excluded.hint, created_at = now();
  return key;
end $$;

-- ---------- What a real cube can do (its key is the proof of identity) ----------

-- p_report: {"face","raw":[x,y,z],"filtered":[x,y,z],"lux","rssi","battery","version"}
-- The reply carries today's totals, and the settings whenever the cube's copy is out of date.
create function public.device_report(p_key text, p_report jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid; c public.cubes; buzz boolean; report_face text := p_report->>'face'; live jsonb;
  g constant numeric := 16;
begin
  select user_id into me from public.device_keys where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  if me is null then raise exception using errcode = 'PT401', message = 'Unknown cube key.'; end if;
  if report_face is null or report_face not in ('TOP', 'RIGHT', 'BOTTOM', 'LEFT', 'FRONT', 'BACK') then raise exception 'Unknown side.'; end if;

  live := jsonb_build_object(
    'raw', jsonb_build_object('x', private.number_in(p_report->'raw'->0, -g, g), 'y', private.number_in(p_report->'raw'->1, -g, g), 'z', private.number_in(p_report->'raw'->2, -g, g)),
    'filtered', jsonb_build_object('x', private.number_in(p_report->'filtered'->0, -g, g), 'y', private.number_in(p_report->'filtered'->1, -g, g), 'z', private.number_in(p_report->'filtered'->2, -g, g)),
    'lux', private.number_in(p_report->'lux', 0, 200000),
    'rssi', case when jsonb_typeof(p_report->'rssi') = 'number' then private.number_in(p_report->'rssi', -127, 0) end,
    'battery', case when jsonb_typeof(p_report->'battery') = 'number' then private.number_in(p_report->'battery', 0, 100) end);
  buzz := private.arrive(me, 'device', report_face, live);
  select * into c from public.cubes where user_id = me;

  return jsonb_build_object(
    'version', c.config_version,
    'buzz', buzz,
    'elapsed', coalesce(floor(extract(epoch from now() - c.open_since)), 0),
    'today', (select jsonb_object_agg(f.face, coalesce((select floor(sum(t.seconds) / 60) from private.today(me) t where t.face = f.face), 0)) from public.faces f where f.user_id = me),
    -- Report every second while someone is watching, otherwise every ten.
    'every', case when c.watched_at > now() - interval '40 seconds' then 1000 else 10000 end
  ) || case when (p_report->>'version') is distinct from c.config_version::text then jsonb_build_object('config', jsonb_build_object(
    'calibration', c.calibration,
    'tasks', (select jsonb_object_agg(f.face, jsonb_build_object('name', f.name, 'goal', f.goal_minutes)) from public.faces f where f.user_id = me)
  )) else '{}' end;
end $$;

revoke all on all functions in schema private from public;
revoke execute on function
  public.open_cube(text), public.dashboard_open(text), public.use_simulator(), public.save_face(text, text, text, int, text), public.reset_faces(),
  public.save_calibration(jsonb), public.add_sample_history(jsonb), public.clear_practice(text), public.new_device_key(), public.device_report(text, jsonb)
  from public, anon, authenticated;
grant execute on function
  public.open_cube(text), public.dashboard_open(text), public.use_simulator(), public.save_face(text, text, text, int, text), public.reset_faces(),
  public.save_calibration(jsonb), public.add_sample_history(jsonb), public.clear_practice(text), public.new_device_key()
  to authenticated;
grant execute on function public.device_report(text, jsonb) to anon, authenticated;
