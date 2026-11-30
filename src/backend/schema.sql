-- The Final Whistle: accounts, friends, online games, results.
-- Paste this whole file into Supabase > SQL Editor > New query > Run. Safe to run again.

create extension if not exists citext;

-- ---------- who is asking ----------
-- Every rule and function below asks public.me() instead of auth.uid(). It is the signed-in player, except when
-- they have two-step login on and have only typed the password so far: then it is null and they can see or change
-- nothing until the 6-digit code is in. (A stolen password alone gets no data, even straight from the API.)
create or replace function public.me() returns uuid
language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is null then null
    when coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2' then auth.uid()
    when exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified') then null
    else auth.uid()
  end
$$;

-- ---------- limits: a private counter the app can't see or reset ----------
-- The "private" schema isn't reachable through the API. Functions below that run with the owner's rights use it
-- to count how often someone does something, so one person (or one network) can't flood the game.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.hits (key text not null, at timestamptz not null default now(), n int not null default 1);
create index if not exists hits_key_at on private.hits (key, at);
-- true = over the limit (nothing counted); false = allowed, and this use is counted
create or replace function private.over_limit(p_key text, p_max int, p_window interval, p_n int default 1) returns boolean
language plpgsql set search_path = '' as $$
begin
  if (select coalesce(sum(n), 0) from private.hits where key = p_key and at > now() - p_window) + p_n > p_max then return true; end if;
  insert into private.hits (key, n) values (p_key, p_n);
  if random() < 0.01 then delete from private.hits where at < now() - interval '2 days'; end if; -- tidy up now and then
  return false;
end $$;
-- The caller's network address as Supabase's gateway saw it (best effort; 'unknown' outside the API).
create or replace function private.client_ip() returns text
language sql stable set search_path = '' as $$
  select coalesce(nullif(trim(split_part(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ''), ',', 1)), ''), 'unknown')
$$;

-- ---------- profiles: one per account, username unique (case-insensitive) ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  username citext unique not null check (username ~ '^[A-Za-z0-9_]{3,18}$'),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists "profiles readable" on public.profiles; -- recreated near the end: who can see whose name
drop policy if exists "own profile insert" on public.profiles;
create policy "own profile insert" on public.profiles for insert to authenticated with check (id = public.me());
drop policy if exists "own profile update" on public.profiles;
create policy "own profile update" on public.profiles for update to authenticated using (id = public.me());

-- ---------- friendships: one row per pair ----------
create table if not exists public.friendships (
  id bigint generated always as identity primary key,
  requester uuid not null references public.profiles on delete cascade,
  addressee uuid not null references public.profiles on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  check (requester <> addressee)
);
create unique index if not exists friendships_pair on public.friendships (least(requester, addressee), greatest(requester, addressee));
alter table public.friendships enable row level security;
drop policy if exists "see own friendships" on public.friendships;
create policy "see own friendships" on public.friendships for select to authenticated using (public.me() in (requester, addressee));
drop policy if exists "send request" on public.friendships;
create policy "send request" on public.friendships for insert to authenticated with check (requester = public.me() and status = 'pending'
  and (select count(*) from public.friendships f where f.requester = public.me() and f.created_at > now() - interval '1 hour') < 40); -- no request spam
drop policy if exists "accept request" on public.friendships;
create policy "accept request" on public.friendships for update to authenticated using (addressee = public.me()) with check (status = 'accepted');
drop policy if exists "remove friendship" on public.friendships;
create policy "remove friendship" on public.friendships for delete to authenticated using (public.me() in (requester, addressee));

-- ---------- games: lobby + shared state ----------
create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  host uuid not null references public.profiles on delete cascade,
  mode text not null,
  status text not null default 'lobby' check (status in ('lobby', 'playing', 'finished')),
  players jsonb not null default '[]', -- [{ "id": uuid, "username": text }] in seat order
  state jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.games enable row level security;
drop policy if exists "players see game" on public.games;
create policy "players see game" on public.games for select to authenticated
  using (players @> jsonb_build_array(jsonb_build_object('id', public.me())));
-- no direct writes: games are created, joined, left and changed only through the functions below
drop policy if exists "host creates game" on public.games;
drop policy if exists "host updates game" on public.games;

-- Create a game with a fresh 6-letter code; the host takes seat 1.
create or replace function public.create_game(p_mode text) returns public.games
language plpgsql security definer set search_path = public as $$
declare g public.games; c text; me public.profiles;
begin
  select * into me from profiles where id = public.me();
  if me is null then raise exception 'Pick a username first'; end if;
  if (select count(*) from games where host = me.id and updated_at > now() - interval '1 hour') >= 30 then
    raise exception 'You are starting games too fast. Wait a few minutes.';
  end if;
  loop
    c := ''; -- 6 characters, no lookalikes (0/O, 1/I)
    for i in 1..6 loop c := c || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1); end loop;
    exit when not exists (select 1 from games where code = c);
  end loop;
  insert into games (code, host, mode, players) values (c, me.id, p_mode, jsonb_build_array(jsonb_build_object('id', me.id, 'username', me.username)))
  returning * into g;
  return g;
end $$;

-- Join by code (lobby only, max 8 players). Joining twice is harmless.
create or replace function public.join_game(p_code text) returns public.games
language plpgsql security definer set search_path = public as $$
declare g public.games; me public.profiles;
begin
  select * into me from profiles where id = public.me();
  if me is null then raise exception 'Pick a username first'; end if;
  -- codes can't be guessed: 20 tries per 10 minutes per account, 60 per network
  if private.over_limit('join:' || me.id, 20, interval '10 minutes') or private.over_limit('join:ip:' || private.client_ip(), 60, interval '10 minutes') then
    raise exception 'Too many tries. Wait a few minutes and check the code.';
  end if;
  select * into g from games where code = upper(trim(p_code)) for update;
  if g is null then return null; end if; -- not an error, so this try still counts towards the limit (the app says 'No game with that code')
  if g.players @> jsonb_build_array(jsonb_build_object('id', me.id)) then return g; end if;
  if g.status <> 'lobby' then raise exception 'That game has already started'; end if;
  if jsonb_array_length(g.players) >= 8 then raise exception 'That game is full (8 players)'; end if;
  update games set players = players || jsonb_build_array(jsonb_build_object('id', me.id, 'username', me.username)), updated_at = now()
  where id = g.id returning * into g;
  return g;
end $$;

-- Leave a lobby (host leaving cancels it).
create or replace function public.leave_game(p_game uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from games where id = p_game and host = public.me() and status = 'lobby';
  update games set players = (select coalesce(jsonb_agg(p), '[]') from jsonb_array_elements(players) p where p->>'id' <> public.me()::text)
  where id = p_game and status = 'lobby';
end $$;

-- Apply a batch of path edits to the shared state. Any player in the game may write.
-- ops: [{ "path": ["teams", "0", "picks", "3"], "value": {...} }, ...]
alter table public.games add column if not exists started_at timestamptz; -- set by the first move; results need a real game's length
create or replace function public.patch_game(p_game uuid, p_ops jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare s jsonb; op jsonb; path text[];
begin
  select state into s from games where id = p_game and players @> jsonb_build_array(jsonb_build_object('id', public.me())) for update;
  if s is null then raise exception 'Not a player in this game'; end if;
  -- a real game sends a few moves a second at most; a flood is refused
  if private.over_limit('patch:' || p_game || ':' || public.me(), 120, interval '1 minute') then raise exception 'Slow down a little.'; end if;
  if jsonb_typeof(p_ops) is distinct from 'array' then raise exception 'That move could not be saved'; end if;
  if jsonb_array_length(p_ops) > 400 then raise exception 'Too many changes at once'; end if;
  for op in select * from jsonb_array_elements(p_ops) loop
    -- untrusted input: a path is 1 to 32 short text keys, nothing else
    if jsonb_typeof(op -> 'path') is distinct from 'array' or jsonb_array_length(op -> 'path') not between 1 and 32
       or exists (select 1 from jsonb_array_elements(op -> 'path') k where jsonb_typeof(k) <> 'string' or length(k #>> '{}') > 200
                  or (k #>> '{}') in ('__proto__', 'constructor', 'prototype')) -- keys that could trip up other players' apps
    then raise exception 'That move could not be saved'; end if;
    path := array(select jsonb_array_elements_text(op->'path'));
    s := jsonb_set(s, path, op->'value', true);
  end loop;
  if pg_column_size(s) > 1500000 then raise exception 'Game state is too large'; end if;
  update games set state = s, status = case when status = 'lobby' then 'playing' else status end,
    started_at = coalesce(started_at, now()), updated_at = now() where id = p_game;
end $$;

-- ---------- invites ----------
create table if not exists public.game_invites (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.games on delete cascade,
  from_user uuid not null references public.profiles on delete cascade,
  to_user uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now(),
  unique (game_id, to_user)
);
alter table public.game_invites add column if not exists mode text; -- which game mode the invite is for
alter table public.game_invites enable row level security;
drop policy if exists "see own invites" on public.game_invites;
create policy "see own invites" on public.game_invites for select to authenticated using (public.me() in (from_user, to_user));
-- (the "invite friends" rule is further down, after the league tables it refers to)
drop policy if exists "dismiss invite" on public.game_invites;
create policy "dismiss invite" on public.game_invites for delete to authenticated using (public.me() in (from_user, to_user));

-- Invited players need to see the game's code to join.
create or replace function public.invite_code(p_invite bigint) returns text
language sql security definer set search_path = public as $$
  select g.code from game_invites i join games g on g.id = i.game_id where i.id = p_invite and i.to_user = public.me();
$$;

-- ---------- results (feeds the friends leaderboard) ----------
create table if not exists public.results (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.games on delete cascade, -- one game can hold several rematches
  mode text not null,
  winner uuid references public.profiles on delete set null,
  players uuid[] not null,
  created_at timestamptz not null default now()
);
-- upgrade from the first version, where game_id was the primary key (one result per game, so no rematches)
alter table public.results add column if not exists id bigint generated always as identity;
do $$ begin
  if exists (select 1 from information_schema.key_column_usage where table_schema = 'public' and table_name = 'results'
             and constraint_name = 'results_pkey' and column_name = 'game_id') then
    alter table public.results drop constraint results_pkey;
    alter table public.results add primary key (id);
  end if;
end $$;
create index if not exists results_players on public.results using gin (players);
alter table public.results enable row level security;
drop policy if exists "results readable" on public.results;
create policy "results readable" on public.results for select to authenticated using (public.me() = any(players)); -- only games you played in
drop policy if exists "host records result" on public.results; -- results now go through record_result() only
-- The host records who won. The game must really have been played: started, at least 3 minutes in, everyone in it
-- taken from the game itself. Caps stop a player farming wins with a second account: one result per game every
-- 3 minutes, 20 a day per host, and the same line-up at most 6 times a day.
create or replace function public.record_result(p_game uuid, p_winner uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g public.games; ids uuid[];
begin
  select * into g from games where id = p_game;
  if g is null or g.host <> public.me() then raise exception 'Only the host records the result.'; end if;
  if g.status <> 'playing' or g.started_at is null then raise exception 'That game has not started.'; end if;
  ids := array(select (p ->> 'id')::uuid from jsonb_array_elements(g.players) p);
  if cardinality(ids) < 2 then raise exception 'A result needs two players.'; end if;
  if p_winner is not null and not p_winner = any(ids) then raise exception 'The winner has to be in the game.'; end if;
  if now() - g.started_at < interval '3 minutes' then raise exception 'That was too quick to be a real game.'; end if;
  if exists (select 1 from results r where r.game_id = p_game and r.created_at > now() - interval '3 minutes') then raise exception 'That result is already in.'; end if;
  if (select count(*) from results r join games x on x.id = r.game_id where x.host = public.me() and r.created_at > now() - interval '1 day') >= 20 then
    raise exception 'That is a lot of games for one day. Results count again tomorrow.';
  end if;
  if (select count(*) from results r where r.players @> ids and r.players <@ ids and r.created_at > now() - interval '1 day') >= 6 then
    raise exception 'Same players again: only six results a day count.';
  end if;
  insert into results (game_id, mode, winner, players) values (p_game, g.mode, p_winner, ids);
end $$;

-- Wins and games played for me and my accepted friends.
create or replace function public.friends_leaderboard() returns table (id uuid, username citext, wins bigint, played bigint)
language sql security definer set search_path = public as $$
  with circle as (
    select public.me() as id
    union select case when requester = public.me() then addressee else requester end
    from friendships where status = 'accepted' and public.me() in (requester, addressee)
  )
  select p.id, p.username,
    (select count(*) from results r where r.winner = p.id) as wins,
    (select count(*) from results r where p.id = any(r.players)) as played
  from circle c join profiles p on p.id = c.id
  order by wins desc, played asc, p.username;
$$;

-- ---------- leagues: a permanent group of mates, played in one-year seasons ----------
-- (The tables are still called seasons / season_members from the first version; a row is a league.)
-- Season 1 runs for a year from the day the league was created, then season 2 starts, and so on.
-- Every online game finished in that year counts if at least two members played in it. Most wins takes the season.
-- Every online game finished during the season counts if at least two members played in it.
-- Champion 3 points, everyone else who played 1. Ties broken by wins, then fewer games.
create table if not exists public.seasons (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null check (length(name) between 1 and 40),
  owner uuid not null references public.profiles on delete cascade,
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null
);
create table if not exists public.season_members (
  season_id uuid not null references public.seasons on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (season_id, user_id)
);
-- no direct table access: everything goes through the functions below, which check membership
alter table public.seasons enable row level security;
alter table public.season_members enable row level security;

-- p_weeks is ignored: leagues never end, they just roll into the next season (kept so old app versions still work)
create or replace function public.create_season(p_name text, p_weeks int default null) returns public.seasons
language plpgsql security definer set search_path = public as $$
declare s public.seasons; c text;
begin
  if not exists (select 1 from profiles where id = public.me()) then raise exception 'Pick a username first'; end if;
  if (select count(*) from seasons where owner = public.me() and starts_at > now() - interval '1 day') >= 10 then
    raise exception 'You have started a lot of leagues today. Try again tomorrow.';
  end if;
  loop
    c := '';
    for i in 1..6 loop c := c || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1); end loop;
    exit when not exists (select 1 from seasons where code = c);
  end loop;
  insert into seasons (code, name, owner, ends_at) values (c, trim(p_name), public.me(), 'infinity') returning * into s;
  insert into season_members (season_id, user_id) values (s.id, public.me());
  return s;
end $$;

create or replace function public.join_season(p_code text) returns public.seasons
language plpgsql security definer set search_path = public as $$
declare s public.seasons;
begin
  if not exists (select 1 from profiles where id = public.me()) then raise exception 'Pick a username first'; end if;
  if private.over_limit('league:' || public.me(), 20, interval '10 minutes') or private.over_limit('league:ip:' || private.client_ip(), 60, interval '10 minutes') then
    raise exception 'Too many tries. Wait a few minutes and check the code.';
  end if;
  select * into s from seasons where code = upper(trim(p_code));
  if s is null then return null; end if; -- not an error, so this try still counts towards the limit (the app says 'No league with that code')
  if s.ends_at < now() then raise exception 'That league has closed'; end if;
  if (select count(*) from season_members where season_id = s.id) >= 30 then raise exception 'That league is full (30 players)'; end if;
  insert into season_members (season_id, user_id) values (s.id, public.me()) on conflict do nothing;
  return s;
end $$;

-- Any member may add one of their own friends.
create or replace function public.add_to_season(p_season uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from season_members where season_id = p_season and user_id = public.me()) then raise exception 'Not in this season'; end if;
  if not exists (select 1 from friendships where status = 'accepted'
                 and least(requester, addressee) = least(public.me(), p_user) and greatest(requester, addressee) = greatest(public.me(), p_user))
  then raise exception 'You can only add friends'; end if;
  if (select count(*) from season_members where season_id = p_season) >= 30 then raise exception 'That league is full (30 players)'; end if;
  insert into season_members (season_id, user_id) values (p_season, p_user) on conflict do nothing;
end $$;

create or replace function public.leave_season(p_season uuid) returns void
language sql security definer set search_path = public as $$
  delete from season_members where season_id = p_season and user_id = public.me();
$$;

create or replace function public.my_seasons() returns table (id uuid, code text, name text, owner uuid, starts_at timestamptz, ends_at timestamptz, members bigint)
language sql security definer set search_path = public as $$
  select s.id, s.code, s.name, s.owner, s.starts_at, s.ends_at, (select count(*) from season_members x where x.season_id = s.id)
  from seasons s join season_members m on m.season_id = s.id and m.user_id = public.me()
  order by s.starts_at desc;
$$;

-- The league table. form = last five results, newest first ('W' or 'L'); streak = current run of wins.
-- One season's table. p_index: 1 for the first year, 2 for the second…; null means the season running now.
drop function if exists public.season_table(uuid);
create or replace function public.season_table(p_season uuid, p_index int default null)
returns table (user_id uuid, username citext, played int, wins int, points int, streak int, best_streak int, form text, week_points int)
language plpgsql security definer set search_path = public as $$
declare s public.seasons; m record; idx int; w_start timestamptz; w_end timestamptz; outcomes boolean[]; stamps timestamptz[]; run int; best int; cur int;
begin
  select * into s from seasons where id = p_season;
  if s is null or not exists (select 1 from season_members where season_id = p_season and season_members.user_id = public.me()) then
    raise exception 'Not in this league';
  end if;
  idx := coalesce(p_index, greatest(1, floor(extract(epoch from now() - s.starts_at) / (365.25 * 86400))::int + 1));
  w_start := s.starts_at + make_interval(years => idx - 1);
  w_end := s.starts_at + make_interval(years => idx);
  for m in select sm.user_id as uid, p.username as uname from season_members sm join profiles p on p.id = sm.user_id where sm.season_id = p_season loop
    select coalesce(array_agg(r.winner = m.uid order by r.created_at desc), '{}'), coalesce(array_agg(r.created_at order by r.created_at desc), '{}')
      into outcomes, stamps
    from results r
    where m.uid = any(r.players) and r.created_at >= w_start and r.created_at < w_end
      and (select count(*) from season_members x where x.season_id = p_season and x.user_id = any(r.players)) >= 2;
    run := 0; best := 0; cur := null;
    for i in 1..coalesce(array_length(outcomes, 1), 0) loop
      if outcomes[i] then run := run + 1; best := greatest(best, run);
      else if cur is null then cur := run; end if; run := 0; end if;
    end loop;
    user_id := m.uid; username := m.uname;
    played := coalesce(array_length(outcomes, 1), 0);
    wins := (select count(*) from unnest(outcomes) o where o);
    points := wins * 3 + (played - wins);
    streak := coalesce(cur, run);
    best_streak := best;
    form := (select coalesce(string_agg(case when o then 'W' else 'L' end, '' order by n), '') from unnest(outcomes[1:5]) with ordinality as t(o, n));
    week_points := (select coalesce(sum(case when o then 3 else 1 end), 0) from unnest(outcomes, stamps) as t(o, ts) where ts > now() - interval '7 days');
    return next;
  end loop;
end $$;

-- Past champions: for every finished season, whoever won the most games (ties: more points, then fewer games).
create or replace function public.league_honours(p_season uuid)
returns table (season int, username citext, wins int, played int)
language plpgsql security definer set search_path = public as $$
declare s public.seasons; n int; best record;
begin
  select * into s from seasons where id = p_season;
  if s is null or not exists (select 1 from season_members where season_id = p_season and season_members.user_id = public.me()) then
    raise exception 'Not in this league';
  end if;
  n := floor(extract(epoch from now() - s.starts_at) / (365.25 * 86400))::int; -- finished seasons so far
  for i in 1..n loop
    select t.username, t.wins, t.played into best from season_table(p_season, i) t
      where t.played > 0 order by t.wins desc, t.points desc, t.played asc limit 1;
    if found then season := i; username := best.username; wins := best.wins; played := best.played; return next; end if;
  end loop;
end $$;

-- Who may invite whom to a game: friends, or players in the same league. League members can't be read by players
-- directly, so this asks a function that only ever answers about you and one other person.
create or replace function public.can_invite(p_to uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.me() is not null and (
    exists (select 1 from public.friendships f where f.status = 'accepted'
      and least(f.requester, f.addressee) = least(public.me(), p_to) and greatest(f.requester, f.addressee) = greatest(public.me(), p_to))
    or exists (select 1 from public.season_members a join public.season_members b on a.season_id = b.season_id
      where a.user_id = public.me() and b.user_id = p_to))
$$;
drop policy if exists "invite friends" on public.game_invites;
create policy "invite friends" on public.game_invites for insert to authenticated with check (
  from_user = public.me()
  and (select count(*) from public.game_invites i where i.from_user = public.me() and i.created_at > now() - interval '1 hour') < 60 -- no invite spam
  and exists (select 1 from games g where g.id = game_invites.game_id and g.players @> jsonb_build_array(jsonb_build_object('id', public.me())))
  and public.can_invite(to_user));

-- ---------- Daily Draft: one result per account per day ----------
create table if not exists public.daily_results (
  user_id uuid not null references public.profiles on delete cascade default public.me(),
  day date not null,
  points int not null check (points between 0 and 9),
  gf int not null check (gf between 0 and 60),
  ga int not null check (ga between 0 and 60),
  rating numeric(4, 1) not null,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.daily_results enable row level security;
drop policy if exists "post own daily" on public.daily_results; -- scores are written by daily_play() after it checked every move

-- One day's table: the top 25, plus you and your friends wherever you are. Ties: whoever finished first.
drop function if exists public.daily_board(date);
create or replace function public.daily_board(p_day date)
returns table (pos bigint, username citext, points int, gd int, rating numeric, friend boolean, me boolean)
language sql security definer set search_path = public as $$
  select * from (
    select row_number() over (order by d.points desc, d.gf - d.ga desc, d.created_at) as pos, p.username, d.points, d.gf - d.ga, d.rating,
      exists (select 1 from friendships f where f.status = 'accepted'
        and ((f.requester = public.me() and f.addressee = d.user_id) or (f.addressee = public.me() and f.requester = d.user_id))) as friend,
      d.user_id = public.me() as me
    from daily_results d join profiles p on p.id = d.user_id
    where d.day = p_day
  ) t
  where public.me() is not null and (t.pos <= 25 or t.friend or t.me)
  order by t.pos;
$$;

-- ---------- usage events (anonymous: a random id per browser, no names or emails) ----------
alter table public.profiles add column if not exists is_admin boolean not null default false;
create table if not exists public.events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  device text not null check (length(device) <= 64),
  session text not null check (length(session) <= 64),
  user_id uuid,
  name text not null check (length(name) <= 40),
  props jsonb check (props is null or length(props::text) <= 2000)
);
create index if not exists events_at on public.events (at);
alter table public.events enable row level security;
-- anyone may add events (signed in or not); nobody can read them directly
drop policy if exists "add events" on public.events; -- events now go through track_events() only
-- Browser ids are stored hashed, so not even an owner reading the stats can use one to wipe someone's history.
update public.events set device = md5(device) where device !~ '^[0-9a-f]{32}$';
-- Adds up to 50 events at once. Limits: 1,500 an hour from one network, 15,000 an hour from everyone, small
-- details only. Over a limit the batch is dropped quietly, so a flood can't fill the database.
create or replace function public.track_events(p_events jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if jsonb_typeof(p_events) is distinct from 'array' then return; end if;
  n := least(jsonb_array_length(p_events), 50);
  if n = 0 then return; end if;
  if private.over_limit('ev:ip:' || private.client_ip(), 1500, interval '1 hour', n) then return; end if;
  if private.over_limit('ev:all', 15000, interval '1 hour', n) then return; end if;
  insert into public.events (device, session, user_id, name, at, props)
  select md5(e ->> 'device'), e ->> 'session', public.me(), e ->> 'name', (e ->> 'at')::timestamptz,
    case when jsonb_typeof(e -> 'props') = 'object' and length((e -> 'props')::text) <= 600 then e -> 'props' end
  from jsonb_array_elements(p_events) with ordinality x(e, i)
  where i <= 50 and jsonb_typeof(e) = 'object'
    and length(e ->> 'device') between 8 and 64 and length(e ->> 'session') between 1 and 64 and length(e ->> 'name') between 1 and 40
    and (e ->> 'at') ~ '^\d{4}-\d\d-\d\dT' and (e ->> 'at')::timestamptz between now() - interval '2 days' and now() + interval '10 minutes';
  if random() < 0.001 then delete from public.events where at < now() - interval '400 days'; end if; -- keep about a year
end $$;

-- The owner reads everything through this. Make yourself the owner once, in the SQL editor:
--   update public.profiles set is_admin = true where username = 'YOUR_USERNAME';
create or replace function public.admin_events(p_days int default 30)
returns setof public.events
language plpgsql security definer set search_path = public as $$
begin
  -- the owner flag alone is not enough: the owner must also have passed two-step login this session
  if not public.is_owner() then
    raise exception 'not allowed';
  end if;
  return query select * from events where at > now() - make_interval(days => least(p_days, 90)) order by at limit 100000;
end $$;

-- ---------- feedback ----------
-- Players write it through send_feedback() only; nobody can read it from the app. You read it in the Supabase
-- dashboard (Table Editor → feedback).
create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references auth.users on delete cascade,
  name text not null check (length(name) between 1 and 40),
  message text not null check (length(message) between 3 and 2000),
  screen text check (screen is null or screen ~ '^[a-z0-9:_-]{1,40}$'),
  version text check (version is null or version ~ '^[0-9][0-9.]{0,15}$')
);
create index if not exists feedback_at on public.feedback (at);
alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;

create or replace function public.send_feedback(p_name text, p_message text, p_screen text default null, p_version text default null) returns void
language plpgsql security definer set search_path = public as $$
declare msg text := trim(coalesce(p_message, '')); who uuid := public.me();
begin
  if length(msg) < 3 then raise exception 'Write a few words first.'; end if;
  -- spam limits: 10 an hour per account; visitors 5 an hour per network and 100 an hour between all of them,
  -- so one person can't use up everyone else's turn
  if who is not null then
    if (select count(*) from feedback where at > now() - interval '1 hour' and user_id = who) >= 10 then
      raise exception 'Thanks, that is plenty for now. Try again in an hour.';
    end if;
  elsif private.over_limit('fb:ip:' || private.client_ip(), 5, interval '1 hour') or private.over_limit('fb:guests', 100, interval '1 hour') then
    raise exception 'Thanks, that is plenty for now. Try again in an hour.';
  end if;
  insert into feedback (user_id, name, message, screen, version)
  values (who, left(coalesce(nullif(trim(p_name), ''), 'Anonymous'), 40), left(msg, 2000),
          case when p_screen ~ '^[a-z0-9:_-]{1,40}$' then p_screen end, case when p_version ~ '^[0-9][0-9.]{0,15}$' then p_version end);
end $$;

-- ---------- owner tools ----------
-- An owner is an account with the owner flag that has also passed two-step login this session. The flag can only
-- be set here in the SQL editor (players can't touch it), one line per owner:
--   update public.profiles set is_admin = true where username = 'THEIR_USERNAME';
-- Every owner function below checks is_owner() itself, so the app can't be talked into skipping it.
alter table public.feedback add column if not exists status text not null default 'new';
alter table public.feedback add column if not exists reply text;
alter table public.feedback add column if not exists replied_at timestamptz;
alter table public.feedback drop constraint if exists feedback_status_ok;
alter table public.feedback add constraint feedback_status_ok check (status in ('new', 'fixed'));

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.profiles where id = public.me() and is_admin)
$$;

-- What the menu needs: 'owner', 'needs-two-step' (owner flag, but no 6-digit code this session) or 'player'.
create or replace function public.owner_status() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when public.is_owner() then 'owner'
    when exists (select 1 from public.profiles where id = public.me() and is_admin) then 'needs-two-step'
    else 'player' end
$$;

-- Everyone with an account: who they are, when they joined and were last in, and how much they play.
create or replace function public.owner_players()
returns table (id uuid, username citext, email text, joined timestamptz, last_seen timestamptz, two_step boolean, owner boolean, games bigint, wins bigint, feedback bigint)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'not allowed'; end if;
  return query
    select u.id, p.username, u.email::text, u.created_at, u.last_sign_in_at,
      exists (select 1 from auth.mfa_factors m where m.user_id = u.id and m.status = 'verified'),
      coalesce(p.is_admin, false),
      (select count(*) from public.results r where u.id = any(r.players)),
      (select count(*) from public.results r where r.winner = u.id),
      (select count(*) from public.feedback f where f.user_id = u.id)
    from auth.users u left join public.profiles p on p.id = u.id
    order by u.created_at desc;
end $$;

-- All feedback, newest unhandled first, with the sender's username when they had an account.
create or replace function public.owner_feedback(p_days int default 365)
returns table (id bigint, at timestamptz, name text, message text, screen text, version text, user_id uuid, username citext, status text, reply text, replied_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'not allowed'; end if;
  return query
    select f.id, f.at, f.name, f.message, f.screen, f.version, f.user_id, p.username, f.status, f.reply, f.replied_at
    from public.feedback f left join public.profiles p on p.id = f.user_id
    where f.at > now() - make_interval(days => least(greatest(coalesce(p_days, 365), 1), 3650))
    order by (f.status = 'new') desc, f.at desc
    limit 1000;
end $$;

create or replace function public.owner_mark_feedback(p_id bigint, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'not allowed'; end if;
  if p_status not in ('new', 'fixed') then raise exception 'Unknown status.'; end if;
  update public.feedback set status = p_status where id = p_id;
end $$;

-- Messages from the owners to one player. They pop up in that player's game; only they can read them.
create table if not exists public.notices (
  id bigint generated always as identity primary key,
  to_user uuid not null references auth.users on delete cascade,
  from_user uuid references auth.users on delete set null,
  body text not null check (length(body) between 1 and 1000),
  feedback_id bigint references public.feedback on delete set null,
  at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notices_to on public.notices (to_user, read_at);
alter table public.notices enable row level security;
drop policy if exists "see own notices" on public.notices;
create policy "see own notices" on public.notices for select to authenticated using (to_user = public.me());
revoke insert, update, delete on public.notices from authenticated;
revoke all on public.notices from anon;

create or replace function public.owner_message(p_user uuid, p_body text, p_feedback bigint default null) returns void
language plpgsql security definer set search_path = public as $$
declare msg text := left(trim(coalesce(p_body, '')), 1000);
begin
  if not public.is_owner() then raise exception 'not allowed'; end if;
  if msg = '' then raise exception 'Write a message first.'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'That player no longer has an account.'; end if;
  insert into public.notices (to_user, from_user, body, feedback_id) values (p_user, public.me(), msg, p_feedback);
  if p_feedback is not null then update public.feedback set reply = msg, replied_at = now() where id = p_feedback; end if;
end $$;

-- A player closes one of their messages.
create or replace function public.notice_read(p_id bigint) returns void
language sql security definer set search_path = public as $$
  update public.notices set read_at = now() where id = p_id and to_user = public.me() and read_at is null;
$$;

-- ---------- the Daily, run by the server ----------
-- The puzzle is made here at random the first time anyone opens that day, so its answers are in no app code and
-- can't be worked out in advance. Every guess goes through daily_play(), which checks it, keeps the score and
-- writes it to the day's table. Nobody can post a score, or see an answer before their puzzle is over.
-- (The Daily Draft is a match simulation the database can't run, so on its days the score stays on your device.)
create table if not exists public.players (
  id int primary key, name text not null, ovr int not null, pos text not null, line int not null,
  nation text not null, clubs text[] not null, leagues text[] not null, era text not null, era_i int not null, wc boolean not null
); -- filled by players.sql, made from the game's player list
create table if not exists public.daily_puzzles (
  day date primary key,
  kind text not null check (kind in ('draft', 'legend', 'grid', 'groups')),
  data jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table if not exists public.daily_plays (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  moves jsonb not null default '[]',
  points int,
  done_at timestamptz,
  primary key (user_id, day)
);
create table if not exists public.daily_votes (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  kind text not null,
  vote text not null check (vote in ('main', 'daily')),
  at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.players enable row level security;
alter table public.daily_puzzles enable row level security;
alter table public.daily_plays enable row level security;
alter table public.daily_votes enable row level security;
revoke all on public.players, public.daily_puzzles, public.daily_plays, public.daily_votes from anon, authenticated;

-- Which game a day is: a fixed 12-day pattern (the same one the app uses, so it can say what's on today).
create or replace function private.daily_kind(p_day date) returns text
language sql immutable set search_path = '' as $$
  select (array['legend', 'grid', 'draft', 'groups', 'grid', 'legend', 'groups', 'draft', 'legend', 'groups', 'grid', 'draft'])
    [1 + ((((p_day - date '2026-11-12') % 12) + 12) % 12)]
$$;
-- Days a player may ask for: their own today, in any time zone (UTC-12 to UTC+14), nothing earlier or later.
create or replace function private.daily_open(p_day date) returns boolean
language sql stable set search_path = '' as $$
  select p_day between (now() at time zone 'utc' - interval '12 hours')::date and (now() at time zone 'utc' + interval '14 hours')::date
$$;
-- A question about a player: { t: club | nation | era | wc | ovr90 | pre90, v, label }
create or replace function private.fits(p public.players, c jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case c ->> 't'
    when 'club' then (c ->> 'v') = any(p.clubs)
    when 'nation' then p.nation = c ->> 'v'
    when 'era' then p.era = c ->> 'v'
    when 'wc' then p.wc
    when 'ovr90' then p.ovr >= 90
    when 'pre90' then p.era_i <= 4
    else false end
$$;
create or replace function private.grid_rows() returns setof jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('t', 'club', 'v', c, 'label', c) from public.players, unnest(clubs) c group by c having count(*) >= 12
$$;
create or replace function private.grid_cols() returns setof jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('t', 'nation', 'v', nation, 'label', nation) from public.players group by nation having count(*) >= 12
  union all select '{"t": "wc", "label": "World Cup winner"}'::jsonb
  union all select '{"t": "ovr90", "label": "Rated 90+"}'::jsonb
  union all select '{"t": "pre90", "label": "Prime before 1990"}'::jsonb
$$;
create or replace function private.group_crits() returns setof jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('t', 'club', 'v', c, 'label', 'Played for ' || c) from public.players, unnest(clubs) c group by c having count(*) >= 10
  union all select jsonb_build_object('t', 'nation', 'v', nation, 'label', 'From ' || nation) from public.players group by nation having count(*) >= 10
  union all select jsonb_build_object('t', 'era', 'v', e, 'label', 'Prime in the ' || e) from unnest(array['70s', '80s', '90s']) e
  union all select '{"t": "wc", "label": "World Cup winners"}'::jsonb
$$;

-- Makes the day's puzzle (once; everyone after gets the same one).
create or replace function private.daily_make(p_day date) returns public.daily_puzzles
language plpgsql set search_path = '' as $$
declare k text := private.daily_kind(p_day); d jsonb := '{}'; v_cols jsonb; v_rows jsonb; v_crits jsonb; v_groups jsonb; v_ids jsonb; ok boolean; tries int := 0; res public.daily_puzzles;
begin
  if k = 'legend' then
    d := jsonb_build_object('answer', (select id from public.players where ovr >= 86 order by random() limit 1));
  elsif k = 'grid' then
    loop
      tries := tries + 1;
      select jsonb_agg(c) into v_cols from (select c from private.grid_cols() c order by random() limit 3) x;
      -- clubs with at least two answers under every column
      select jsonb_agg(r) into v_rows from (
        select r from private.grid_rows() r
        where (select bool_and((select count(*) from public.players p where private.fits(p, r) and private.fits(p, c)) >= 2) from jsonb_array_elements(v_cols) c)
        order by random() limit 3) x;
      exit when coalesce(jsonb_array_length(v_rows), 0) = 3 or tries >= 200;
    end loop;
    d := jsonb_build_object('rows', v_rows, 'cols', v_cols);
  elsif k = 'groups' then
    loop
      tries := tries + 1;
      select jsonb_agg(c) into v_crits from (select c from private.group_crits() c order by random() limit 4) x;
      v_groups := '[]'; ok := true;
      for i in 0..3 loop
        -- each player fits their own group and none of the other three, so there is exactly one answer
        select jsonb_agg(id) into v_ids from (
          select p.id from public.players p
          where p.ovr >= 80 and private.fits(p, v_crits -> i)
            and not exists (select 1 from jsonb_array_elements(v_crits) o where o <> v_crits -> i and private.fits(p, o))
          order by random() limit 4) x;
        if coalesce(jsonb_array_length(v_ids), 0) < 4 then ok := false; exit; end if;
        v_groups := v_groups || jsonb_build_array(jsonb_build_object('label', v_crits -> i ->> 'label', 'ids', v_ids));
      end loop;
      exit when ok or tries >= 200;
    end loop;
    d := jsonb_build_object('groups', v_groups,
      'tiles', (select jsonb_agg(t order by random()) from jsonb_array_elements(v_groups) g, jsonb_array_elements(g -> 'ids') t));
  end if;
  insert into public.daily_puzzles (day, kind, data) values (p_day, k, d) on conflict (day) do nothing;
  select * into res from public.daily_puzzles where day = p_day;
  return res;
end $$;

-- How close a Mystery Legend guess is: the same six clues the app shows.
create or replace function private.clues(g public.players, a public.players) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_array(
    jsonb_build_object('label', 'Nation', 'value', g.nation, 'hint', case when g.nation = a.nation then 'yes' else 'no' end),
    jsonb_build_object('label', 'Position', 'value', g.pos, 'hint', case when g.pos = a.pos then 'yes' when g.line = a.line then 'close' else 'no' end),
    jsonb_strip_nulls(jsonb_build_object('label', 'Prime', 'value', g.era,
      'hint', case when a.era_i = g.era_i then 'yes' when abs(a.era_i - g.era_i) = 1 then 'close' else 'no' end,
      'arrow', case when a.era_i > g.era_i then 'up' when a.era_i < g.era_i then 'down' end)),
    jsonb_strip_nulls(jsonb_build_object('label', 'Rating', 'value', g.ovr::text,
      'hint', case when a.ovr = g.ovr then 'yes' when abs(a.ovr - g.ovr) <= 2 then 'close' else 'no' end,
      'arrow', case when a.ovr > g.ovr then 'up' when a.ovr < g.ovr then 'down' end)),
    jsonb_build_object('label', 'Club', 'value', coalesce(c.club, g.clubs[1]), 'hint', case when c.club is null then 'no' else 'yes' end),
    jsonb_build_object('label', 'League', 'value', coalesce(c.league, g.leagues[1], '–'), 'hint', case when c.league is null then 'no' else 'yes' end))
  from (select (select x from unnest(g.clubs) with ordinality u(x, o) where x = any(a.clubs) order by o limit 1) as club,
               (select x from unnest(g.leagues) with ordinality u(x, o) where x = any(a.leagues) order by o limit 1) as league) c
$$;

-- What the player may see of a puzzle after these moves. Answers only appear once it's over.
create or replace function private.daily_view(z public.daily_puzzles, p_moves jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare n int := jsonb_array_length(p_moves); a public.players; v jsonb; at_right bigint; cells int[] := array_fill(null::int, array[9]);
  m jsonb; cell int; pid int; filled int; got int[] := '{}'; hit int; mistakes int := 0; away int; over boolean; pts int;
begin
  if z.kind = 'legend' then
    select * into a from public.players where id = (z.data ->> 'answer')::int;
    select ord into at_right from jsonb_array_elements(p_moves) with ordinality x(mv, ord) where (mv ->> 0)::int = a.id;
    over := at_right is not null or n >= 8;
    pts := case when at_right is null then 0 else 10 - at_right::int end;
    v := jsonb_build_object('kind', 'legend', 'left', 8 - n,
      'guesses', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'right', g.id = a.id, 'clues', private.clues(g, a)) order by x.ord), '[]')
                  from jsonb_array_elements(p_moves) with ordinality x(mv, ord) join public.players g on g.id = (x.mv ->> 0)::int),
      'summary', case when at_right is not null then format('Got it in %s of 8', at_right) when over then format('It was %s', a.name) else '' end);
    if over then v := v || jsonb_build_object('answer', a.id); end if;
  elsif z.kind = 'grid' then
    for m in select * from jsonb_array_elements(p_moves) loop
      cell := (m ->> 0)::int; pid := (m ->> 1)::int;
      if cells[cell + 1] is null and not coalesce(pid = any(cells), false)
         and exists (select 1 from public.players p where p.id = pid and private.fits(p, z.data -> 'rows' -> (cell / 3)) and private.fits(p, z.data -> 'cols' -> (cell % 3)))
      then cells[cell + 1] := pid; end if;
    end loop;
    filled := (select count(*) from unnest(cells) c where c is not null);
    over := filled = 9 or n >= 9; pts := filled;
    v := jsonb_build_object('kind', 'grid', 'left', 9 - n, 'cells', to_jsonb(cells),
      'rows', (select jsonb_agg(r ->> 'label') from jsonb_array_elements(z.data -> 'rows') r),
      'cols', (select jsonb_agg(c ->> 'label') from jsonb_array_elements(z.data -> 'cols') c),
      'summary', format('%s of 9 squares', filled));
    if over then
      v := v || jsonb_build_object('examples', (select jsonb_agg((select p.id from public.players p
          where cells[i] is null and not coalesce(p.id = any(cells), false)
            and private.fits(p, z.data -> 'rows' -> ((i - 1) / 3)) and private.fits(p, z.data -> 'cols' -> ((i - 1) % 3))
          order by p.ovr desc, p.id limit 1) order by i) from generate_series(1, 9) i));
    end if;
  else -- groups
    for m in select * from jsonb_array_elements(p_moves) loop
      select i - 1 into hit from jsonb_array_elements(z.data -> 'groups') with ordinality g(grp, i)
        where (select bool_and((grp -> 'ids') @> jsonb_build_array(t)) from jsonb_array_elements(m) t);
      if hit is not null then if not hit = any(got) then got := got || hit; end if; else mistakes := mistakes + 1; end if;
      away := (select max((select count(*) from jsonb_array_elements(m) t where (grp -> 'ids') @> jsonb_build_array(t))) from jsonb_array_elements(z.data -> 'groups') grp);
    end loop;
    over := cardinality(got) = 4 or mistakes >= 4;
    pts := cardinality(got) * 2 + case when cardinality(got) = 4 and mistakes = 0 then 1 else 0 end;
    v := jsonb_build_object('kind', 'groups', 'tiles', z.data -> 'tiles', 'mistakes', mistakes, 'away', away,
      'found', (select coalesce(jsonb_agg(z.data -> 'groups' -> f order by o), '[]') from unnest(got) with ordinality u(f, o)),
      'summary', format('%s of 4 groups · %s mistake%s', cardinality(got), mistakes, case when mistakes = 1 then '' else 's' end));
    if over then v := v || jsonb_build_object('groups', z.data -> 'groups'); end if;
  end if;
  return v || jsonb_build_object('over', over, 'points', pts, 'moves', p_moves, 'number', (z.day - date '2026-11-12') + 1);
end $$;

-- Today's puzzle and how far you've got. Draft days only say which game it is: those are played on your device.
create or replace function public.daily_today(p_day date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare z public.daily_puzzles; mv jsonb;
begin
  if public.me() is null then raise exception 'Log in to play today''s Daily.'; end if;
  if not private.daily_open(p_day) then raise exception 'That Daily isn''t open.'; end if;
  if private.daily_kind(p_day) = 'draft' then return jsonb_build_object('kind', 'draft'); end if;
  select * into z from public.daily_puzzles where day = p_day;
  if z.day is null then z := private.daily_make(p_day); end if;
  select moves into mv from public.daily_plays where user_id = public.me() and day = p_day;
  return private.daily_view(z, coalesce(mv, '[]'));
end $$;

-- One guess. The server checks it fits the rules, then answers with the new view; the last guess also scores.
create or replace function public.daily_play(p_day date, p_move jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare z public.daily_puzzles; pl public.daily_plays; mv jsonb; v jsonb; n int; ids int[];
begin
  if public.me() is null then raise exception 'Log in to play today''s Daily.'; end if;
  if not private.daily_open(p_day) then raise exception 'That Daily isn''t open.'; end if;
  if private.over_limit('daily:' || public.me(), 60, interval '10 minutes') then raise exception 'Slow down a little.'; end if;
  select * into z from public.daily_puzzles where day = p_day;
  if z.day is null or z.kind = 'draft' then raise exception 'Open today''s Daily first.'; end if;
  insert into public.daily_plays (user_id, day) values (public.me(), p_day) on conflict do nothing;
  select * into pl from public.daily_plays where user_id = public.me() and day = p_day for update;
  if pl.done_at is not null then raise exception 'You''ve finished today''s Daily. A new one comes at midnight.'; end if;
  mv := pl.moves; n := jsonb_array_length(mv);
  -- untrusted input: only whole numbers, shaped for this game
  if jsonb_typeof(p_move) is distinct from 'array' or exists (select 1 from jsonb_array_elements(p_move) e where jsonb_typeof(e) <> 'number' or (e #>> '{}') !~ '^\d{1,5}$') then
    raise exception 'That guess could not be read.';
  end if;
  ids := array(select (e #>> '{}')::int from jsonb_array_elements(p_move) e);
  v := private.daily_view(z, mv);
  if z.kind = 'legend' then
    if cardinality(ids) <> 1 or not exists (select 1 from public.players where id = ids[1]) or mv @> jsonb_build_array(p_move) then raise exception 'Pick a player you haven''t tried.'; end if;
  elsif z.kind = 'grid' then
    if cardinality(ids) <> 2 or ids[1] > 8 or not exists (select 1 from public.players where id = ids[2])
       or (v -> 'cells' -> ids[1]) <> 'null'::jsonb or (v -> 'cells') @> to_jsonb(ids[2]) then
      raise exception 'Pick an empty square and a player you haven''t used.';
    end if;
  else
    if cardinality(ids) <> 4 or (select count(distinct i) from unnest(ids) i) <> 4
       or exists (select 1 from unnest(ids) i where not (z.data -> 'tiles') @> to_jsonb(i))
       or exists (select 1 from jsonb_array_elements(v -> 'found') f, unnest(ids) i where (f -> 'ids') @> to_jsonb(i))
       or exists (select 1 from jsonb_array_elements(mv) m where m @> p_move and p_move @> m) then
      raise exception 'Pick four players still on the board, not a group you''ve tried.';
    end if;
  end if;
  mv := mv || jsonb_build_array(p_move);
  v := private.daily_view(z, mv);
  update public.daily_plays set moves = mv,
    points = case when (v ->> 'over')::boolean then (v ->> 'points')::int end,
    done_at = case when (v ->> 'over')::boolean then now() end
  where user_id = public.me() and day = p_day;
  if (v ->> 'over')::boolean then
    insert into public.daily_results (user_id, day, points, gf, ga, rating) values (public.me(), p_day, (v ->> 'points')::int, 0, 0, 0) on conflict do nothing;
  end if;
  return v;
end $$;

-- Should today's game be a main game? One vote per account per day, only once you've played it.
create or replace function public.daily_vote(p_day date, p_vote text) returns void
language plpgsql security definer set search_path = '' as $$
declare k text := private.daily_kind(p_day);
begin
  if public.me() is null then raise exception 'Log in to vote.'; end if;
  if not private.daily_open(p_day) or p_vote not in ('main', 'daily') then raise exception 'That vote could not be counted.'; end if;
  if k <> 'draft' and not exists (select 1 from public.daily_plays where user_id = public.me() and day = p_day and done_at is not null) then
    raise exception 'Finish today''s Daily first.';
  end if;
  insert into public.daily_votes (user_id, day, kind, vote) values (public.me(), p_day, k, p_vote)
  on conflict (user_id, day) do update set vote = excluded.vote, at = now();
end $$;

-- Owners: each player's latest vote per game.
create or replace function public.owner_votes() returns table (kind text, main bigint, daily bigint)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'not allowed'; end if;
  return query
    select l.kind, count(*) filter (where l.vote = 'main'), count(*) filter (where l.vote = 'daily')
    from (select distinct on (v.user_id, v.kind) v.kind, v.vote from public.daily_votes v order by v.user_id, v.kind, v.at desc) l
    group by l.kind order by 2 desc;
end $$;

-- ---------- live channels: only the people in a game can listen or send ----------
-- Supabase's "Allow public access" for Realtime must be off (Project Settings → Realtime) so every channel is private.
-- Then joining a channel or sending on it is checked here, against the database.
create or replace function public.can_use_channel(p_topic text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.me() is not null and (
    p_topic in ('notices:' || public.me()::text, 'social:' || public.me()::text)
    or ((p_topic like 'game:%' or p_topic like 'row:%') and exists (
      select 1 from public.games g where g.id::text = split_part(p_topic, ':', 2)
        and g.players @> jsonb_build_array(jsonb_build_object('id', public.me())))))
$$;
do $$ begin
  if to_regclass('realtime.messages') is not null then
    drop policy if exists "players join their channels" on realtime.messages;
    create policy "players join their channels" on realtime.messages for select to authenticated using (public.can_use_channel(realtime.topic()));
    -- players may send moves; reactions only come from react_game(), which signs them with the sender's username
    drop policy if exists "players send moves" on realtime.messages;
    create policy "players send moves" on realtime.messages for insert to authenticated
      with check (realtime.messages.extension = 'broadcast' and realtime.messages.event = 'ops' and realtime.topic() like 'game:%' and public.can_use_channel(realtime.topic()));
  end if;
end $$;
create or replace function public.react_game(p_game uuid, p_emoji text) returns void
language plpgsql security definer set search_path = '' as $$
declare u text;
begin
  select p.username into u from public.profiles p where p.id = public.me();
  if u is null or not exists (select 1 from public.games g where g.id = p_game and g.players @> jsonb_build_array(jsonb_build_object('id', public.me()))) then
    raise exception 'Not a player in this game';
  end if;
  if p_emoji is null or p_emoji not in ('🔥', '😂', '😱', '👏', '😤', '⚽') then raise exception 'Unknown reaction'; end if;
  if private.over_limit('react:' || public.me(), 15, interval '10 seconds') then return; end if;
  perform realtime.send(jsonb_build_object('emoji', p_emoji, 'from', u, 'id', random()), 'react', 'game:' || p_game::text, true);
end $$;

-- ---------- finding players to add as friends ----------
-- Search by the start of a username (3 letters or more, 8 results, 20 searches a minute), so nobody can list everyone.
create or replace function public.find_players(p_query text) returns table (id uuid, username citext)
language plpgsql security definer set search_path = '' as $$
declare q text := trim(coalesce(p_query, ''));
begin
  if public.me() is null or q !~ '^[A-Za-z0-9_]{3,18}$' then return; end if;
  if private.over_limit('find:' || public.me(), 20, interval '1 minute') then raise exception 'Slow down a little.'; end if;
  return query select p.id, p.username from public.profiles p where p.username ilike q || '%' and p.id <> public.me() order by length(p.username), p.username limit 8;
end $$;

-- ---------- recovery codes: get back in without your phone ----------
-- Eight one-use codes, shown once when two-step login is turned on. Only their fingerprints are kept.
create table if not exists private.recovery_codes (
  user_id uuid not null references auth.users on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  primary key (user_id, code_hash)
);
create or replace function public.new_recovery_codes() returns text[]
language plpgsql security definer set search_path = '' as $$
declare codes text[] := '{}'; c text; b bytea; n int; abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  if public.me() is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then raise exception 'Turn on two-step login first.'; end if;
  delete from private.recovery_codes where user_id = public.me();
  for i in 1..8 loop
    b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex'); -- the database's strong random source
    c := '';
    foreach n in array array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11] loop c := c || substr(abc, 1 + get_byte(b, n) % 32, 1); end loop;
    insert into private.recovery_codes (user_id, code_hash) values (public.me(), encode(sha256(convert_to(c, 'UTF8')), 'hex'));
    codes := codes || (substr(c, 1, 5) || '-' || substr(c, 6, 5));
  end loop;
  return codes;
end $$;
-- After the password, before the 6-digit code: a recovery code turns two-step login off so you can get in and set it up again.
-- A wrong code returns false rather than an error, so the try still counts towards the limit.
drop function if exists public.use_recovery_code(text);
create or replace function public.use_recovery_code(p_code text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); h text := encode(sha256(convert_to(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')), 'UTF8')), 'hex');
begin
  if uid is null then raise exception 'Log in with your password first.'; end if;
  if private.over_limit('recover:' || uid, 5, interval '1 hour') then raise exception 'Too many tries. Try again in an hour.'; end if;
  update private.recovery_codes set used_at = now() where user_id = uid and code_hash = h and used_at is null;
  if not found then return false; end if;
  delete from auth.mfa_factors where user_id = uid;
  delete from private.recovery_codes where user_id = uid;
  return true;
end $$;

-- ---------- your progress, saved with your account ----------
-- XP, achievements, Daily history, colours and a game in progress, so they follow you to another device and
-- nothing of yours has to stay on a shared computer. Only you can read or write your own.
create table if not exists public.player_saves (
  user_id uuid primary key references auth.users on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.player_saves enable row level security;
revoke all on public.player_saves from anon, authenticated;
create or replace function public.save_progress(p_data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.me() is null then raise exception 'Not signed in'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or length(p_data::text) > 500000 then raise exception 'That save is too big.'; end if;
  if private.over_limit('save:' || public.me(), 200, interval '1 hour') then return; end if;
  insert into public.player_saves (user_id, data) values (public.me(), p_data)
  on conflict (user_id) do update set data = excluded.data, updated_at = now();
end $$;
create or replace function public.load_progress() returns jsonb
language sql stable security definer set search_path = '' as $$
  select data from public.player_saves where user_id = public.me()
$$;

-- ---------- delete my data ----------
-- Removes the caller's account and everything linked to it. Profiles, friendships, invites, league
-- memberships and daily results go with the user (on delete cascade); their usage events are deleted here,
-- and finished results keep the game but lose the link to them.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare me uuid := public.me();
begin
  if me is null then raise exception 'Not signed in'; end if;
  delete from public.events where user_id = me;
  delete from public.feedback where user_id = me;
  update public.results set players = array_remove(players, me) where me = any(players);
  delete from public.games where host = me and status <> 'finished';
  delete from auth.users where id = me;
end $$;

-- Anonymous usage events are tied to a random browser id, not a person; this lets that browser wipe them.
create or replace function public.forget_device(p_device text) returns void
language sql security definer set search_path = public as $$
  delete from events where device = md5(p_device) and length(p_device) between 8 and 64;
$$;

-- ---------- locking down what the app may write ----------
-- Row rules above say WHICH rows; these say which COLUMNS. Without them a player could set is_admin on their
-- own profile, or rewrite who a friend request is from while accepting it.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant insert (id, username) on public.profiles to authenticated;
grant update (username) on public.profiles to authenticated;
drop policy if exists "own profile update" on public.profiles;
create policy "own profile update" on public.profiles for update to authenticated using (id = public.me()) with check (id = public.me());

revoke update on public.friendships from anon, authenticated;
grant update (status) on public.friendships to authenticated;

revoke insert, update, delete on public.games from anon, authenticated;
revoke update, delete on public.results from anon, authenticated;
revoke update, delete on public.daily_results from anon, authenticated;
revoke select, update, delete on public.events from anon, authenticated;
revoke all on public.seasons, public.season_members from anon, authenticated;
revoke all on public.profiles, public.friendships, public.games, public.game_invites, public.results, public.daily_results from anon;

-- The functions in this file run with the owner's rights, so only signed-in players may call them.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prosecdef loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
-- …except this one, which visitors without an account need too (it only ever deletes their own browser's stats)
grant execute on function public.forget_device(text) to anon;
-- …and usage stats, which visitors send too (limits are inside the function)
grant execute on function public.track_events(jsonb) to anon;
revoke insert on public.events, public.results, public.daily_results from anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;
-- Supabase gives the app's roles every table right by default; the ones the API never needs go
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
-- …and the identity check every row rule uses (visitors adding usage stats go through it too)
grant execute on function public.me() to anon, authenticated;
-- …and sending feedback, which works without an account too (limits are inside the function)
grant execute on function public.send_feedback(text, text, text, text) to anon;

-- Other players see a username and when the account was made, nothing else (not who the owner is).
revoke select on public.profiles from authenticated;
grant select (id, username, created_at) on public.profiles to authenticated;
-- …and only people you have something to do with: yourself, anyone you're friends with or have a request with,
-- and anyone who invited you to a game (or you them). Finding new people goes through find_players().
drop policy if exists "profiles readable" on public.profiles;
create policy "profiles readable" on public.profiles for select to authenticated using (
  id = public.me()
  or exists (select 1 from public.friendships f where (f.requester = public.me() and f.addressee = profiles.id) or (f.addressee = public.me() and f.requester = profiles.id))
  or exists (select 1 from public.game_invites i where (i.from_user = public.me() and i.to_user = profiles.id) or (i.to_user = public.me() and i.from_user = profiles.id)));

-- Usernames can't pass for another one (Rambutan3719 vs Rambutan_3719 or RambutanE719) or for the team.
create or replace function public.name_key(u text) returns text
language sql immutable set search_path = '' as $$ select replace(translate(lower(u), '015i3', 'olsle'), '_', '') $$;
do $$ begin
  if to_regclass('public.profiles_lookalike') is null then
    if (select count(*) = count(distinct public.name_key(username::text)) from public.profiles) then
      create unique index profiles_lookalike on public.profiles (public.name_key(username::text));
    else
      raise warning 'Some usernames already look alike, so the look-alike rule is not on yet. Rename one and run this again.';
    end if;
  end if;
end $$;
alter table public.profiles drop constraint if exists profiles_not_reserved;
alter table public.profiles add constraint profiles_not_reserved
  check (username::text !~* '(admin|moderator|support|official|finalwhistle|kicko|owner|staff|system)') not valid;

-- ---------- what may be stored: the database checks it, whatever the app sends ----------
-- ("not valid" = applies to every new or changed row; rows already saved are left alone)
alter table public.games drop constraint if exists games_mode_ok;
alter table public.games add constraint games_mode_ok check (mode ~ '^[a-z0-9_-]{1,24}$') not valid;
alter table public.results drop constraint if exists results_mode_ok;
alter table public.results add constraint results_mode_ok check (mode ~ '^[a-z0-9_-]{1,24}$') not valid;
alter table public.game_invites drop constraint if exists game_invites_mode_ok;
alter table public.game_invites add constraint game_invites_mode_ok check (mode is null or mode ~ '^[a-z0-9_-]{1,24}$') not valid;
alter table public.daily_results drop constraint if exists daily_results_rating_ok;
alter table public.daily_results add constraint daily_results_rating_ok check (rating between 0 and 100) not valid;
alter table public.seasons drop constraint if exists seasons_name_ok;
alter table public.seasons add constraint seasons_name_ok check (name !~ '[[:cntrl:]<>]') not valid;

-- Live notifications for friend requests and invites.
do $$ begin
  begin alter publication supabase_realtime add table public.friendships; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.game_invites; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.games; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.notices; exception when duplicate_object then null; end;
end $$;
