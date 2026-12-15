-- VANTA CHESS online foundation. Auth identities and all game mutations are
-- issued by the vanta-online Edge Function; browser writes are denied by RLS.

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  is_guest boolean not null default false,
  username text,
  username_normalized text,
  display_name text not null,
  display_name_key text not null,
  avatar_url text,
  bio text not null default '',
  created_at timestamptz not null default now(),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  draws integer not null default 0 check (draws >= 0),
  constraint profiles_identity_shape check (
    (is_guest and username is null and username_normalized is null)
    or (not is_guest and username is not null and username_normalized is not null)
  ),
  constraint profiles_username_format check (
    username_normalized is null or username_normalized ~ '^[a-z0-9_]{3,20}$'
  ),
  constraint profiles_display_name_length check (
    char_length(display_name) between 2 and 24
  ),
  constraint profiles_bio_length check (char_length(bio) <= 280)
);

create unique index profiles_username_normalized_unique
  on public.profiles (username_normalized)
  where username_normalized is not null;
create unique index profiles_display_name_key_unique
  on public.profiles (display_name_key);

-- Reserve usernames and display names in one namespace. This stops guests
-- from taking a registered player's username (and prevents confusing aliases).
create table public.profile_names (
  normalized_name text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('username', 'display_name')),
  created_at timestamptz not null default now(),
  check (char_length(normalized_name) between 2 and 24)
);
create index profile_names_user_idx on public.profile_names (user_id);

create table public.profile_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  preferences jsonb not null default '{}'::jsonb
    check (jsonb_typeof(preferences) = 'object' and pg_column_size(preferences) <= 4096),
  updated_at timestamptz not null default now()
);

create table public.games (
  id uuid primary key default gen_random_uuid(),
  invite_code text unique,
  is_public boolean not null default false,
  status text not null default 'waiting'
    check (status in ('waiting', 'active', 'finished', 'cancelled')),
  created_by uuid not null references public.profiles(id),
  created_by_color char(1) not null check (created_by_color in ('w', 'b')),
  white_player_id uuid references public.profiles(id),
  black_player_id uuid references public.profiles(id),
  start_fen text not null,
  fen text not null,
  turn char(1) not null default 'w' check (turn in ('w', 'b')),
  ply integer not null default 0 check (ply >= 0),
  pgn text not null default '',
  result text not null default '*' check (result in ('1-0', '0-1', '1/2-1/2', '*')),
  termination text check (termination in (
    'checkmate', 'stalemate', 'insufficient-material', 'threefold-repetition',
    'fifty-move', 'resignation', 'timeout', 'abandoned', 'agreement'
  )),
  initial_ms integer not null default 0 check (initial_ms between 0 and 1800000),
  increment_ms integer not null default 0 check (increment_ms between 0 and 10000),
  white_ms integer not null default 0 check (white_ms >= 0),
  black_ms integer not null default 0 check (black_ms >= 0),
  clock_running_color char(1) check (clock_running_color in ('w', 'b')),
  clock_started_at timestamptz,
  draw_offered_by uuid references public.profiles(id),
  version integer not null default 0 check (version >= 0),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint games_distinct_players check (
    white_player_id is null or black_player_id is null or white_player_id <> black_player_id
  ),
  constraint games_creator_is_seated check (
    (created_by_color = 'w' and white_player_id = created_by)
    or (created_by_color = 'b' and black_player_id = created_by)
  ),
  constraint games_invite_visibility check (
    (is_public and invite_code is null) or (not is_public and invite_code is not null)
  )
);

create index games_public_waiting_idx
  on public.games (created_at)
  where is_public and status = 'waiting';
create index games_white_history_idx on public.games (white_player_id, ended_at desc);
create index games_black_history_idx on public.games (black_player_id, ended_at desc);
create unique index games_one_public_waiting_per_creator
  on public.games (created_by)
  where is_public and status = 'waiting';

create table public.game_moves (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  ply integer not null check (ply > 0),
  actor_id uuid not null references public.profiles(id),
  idempotency_key uuid not null,
  uci text not null check (uci ~ '^[a-h][1-8][a-h][1-8][qrbn]?$'),
  san text not null,
  from_square text not null check (from_square ~ '^[a-h][1-8]$'),
  to_square text not null check (to_square ~ '^[a-h][1-8]$'),
  piece char(1) not null check (piece in ('p', 'n', 'b', 'r', 'q', 'k')),
  captured char(1) check (captured in ('p', 'n', 'b', 'r', 'q', 'k')),
  promotion char(1) check (promotion in ('q', 'r', 'b', 'n')),
  flags text not null,
  fen text not null,
  created_at timestamptz not null default now(),
  unique (game_id, ply),
  unique (game_id, idempotency_key)
);
create index game_moves_game_order_idx on public.game_moves (game_id, ply);

create table public.game_presence (
  game_id uuid not null references public.games(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  primary key (game_id, user_id)
);

create table public.auth_rate_limits (
  bucket_key text primary key check (char_length(bucket_key) between 1 and 100),
  window_started_at timestamptz not null,
  attempts integer not null check (attempts > 0)
);

create or replace function public.vanta_name_key(p_name text)
returns text
language sql
immutable
parallel safe
set search_path = public, pg_temp
as $$
  select lower(regexp_replace(btrim(coalesce(p_name, '')), '[[:space:]]+', ' ', 'g'));
$$;

create or replace function public.vanta_auth_user_created()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_identity text := coalesce(new.raw_app_meta_data ->> 'vanta_identity', '');
  v_username text;
  v_username_key text;
  v_display_name text;
  v_display_key text;
begin
  if v_identity = 'guest' then
    if new.email is null or new.email !~ '^[a-z0-9]{24,40}@guests[.]vantachess[.]invalid$' then
      raise exception 'invalid guest identity';
    end if;
  elsif v_identity = 'registered' then
    if new.email is null or new.email !~ '^[a-z0-9_]{3,20}@players[.]vantachess[.]invalid$' then
      raise exception 'invalid username identity';
    end if;
    v_username_key := split_part(new.email, '@', 1);
    v_username := coalesce(new.raw_user_meta_data ->> 'username', v_username_key);
    if v_username !~ '^[A-Za-z0-9_]{3,20}$' or lower(v_username) <> v_username_key then
      raise exception 'invalid username';
    end if;
  else
    raise exception 'unsupported VANTA identity type';
  end if;

  if coalesce(new.raw_user_meta_data ->> 'display_name', '') ~ '[[:cntrl:]]' then
    raise exception 'display name must not contain control characters';
  end if;
  v_display_name := btrim(regexp_replace(
    coalesce(new.raw_user_meta_data ->> 'display_name', v_username, 'Convidado'),
    '[[:space:]]+', ' ', 'g'
  ));
  v_display_key := public.vanta_name_key(v_display_name);
  if char_length(v_display_name) not between 2 and 24 or v_display_name ~ '[[:cntrl:]]' then
    raise exception 'display name must be 2-24 printable characters';
  end if;

  insert into public.profiles (
    id, is_guest, username, username_normalized, display_name, display_name_key
  ) values (
    new.id,
    v_identity = 'guest',
    v_username,
    v_username_key,
    v_display_name,
    v_display_key
  );

  if v_username_key is not null then
    insert into public.profile_names (normalized_name, user_id, kind)
    values (v_username_key, new.id, 'username');
  end if;
  if v_display_key <> coalesce(v_username_key, '') then
    insert into public.profile_names (normalized_name, user_id, kind)
    values (v_display_key, new.id, 'display_name');
  end if;

  insert into public.profile_preferences (user_id) values (new.id);
  return new;
end;
$$;

create trigger vanta_auth_user_created
  after insert on auth.users
  for each row execute function public.vanta_auth_user_created();

create or replace function public.vanta_auth_user_updated()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_username text;
  v_username_key text;
  v_display_name text;
  v_display_key text;
begin
  if coalesce(old.raw_app_meta_data ->> 'vanta_identity', '') <> 'guest'
     or coalesce(new.raw_app_meta_data ->> 'vanta_identity', '') <> 'registered' then
    return new;
  end if;

  if new.email is null or new.email !~ '^[a-z0-9_]{3,20}@players[.]vantachess[.]invalid$' then
    raise exception 'invalid username identity';
  end if;
  v_username_key := split_part(new.email, '@', 1);
  v_username := coalesce(new.raw_user_meta_data ->> 'username', v_username_key);
  if v_username !~ '^[A-Za-z0-9_]{3,20}$' or lower(v_username) <> v_username_key then
    raise exception 'invalid username';
  end if;
  if coalesce(new.raw_user_meta_data ->> 'display_name', '') ~ '[[:cntrl:]]' then
    raise exception 'display name must not contain control characters';
  end if;
  v_display_name := btrim(regexp_replace(
    coalesce(new.raw_user_meta_data ->> 'display_name', v_username),
    '[[:space:]]+', ' ', 'g'
  ));
  v_display_key := public.vanta_name_key(v_display_name);
  if char_length(v_display_name) not between 2 and 24 or v_display_name ~ '[[:cntrl:]]' then
    raise exception 'display name must be 2-24 printable characters';
  end if;

  delete from public.profile_names where user_id = new.id;
  insert into public.profile_names (normalized_name, user_id, kind)
  values (v_username_key, new.id, 'username');
  if v_display_key <> v_username_key then
    insert into public.profile_names (normalized_name, user_id, kind)
    values (v_display_key, new.id, 'display_name');
  end if;
  update public.profiles
     set is_guest = false,
         username = v_username,
         username_normalized = v_username_key,
         display_name = v_display_name,
         display_name_key = v_display_key
   where id = new.id;
  return new;
end;
$$;

create trigger vanta_auth_user_updated
  after update of email, raw_app_meta_data, raw_user_meta_data on auth.users
  for each row execute function public.vanta_auth_user_updated();

create or replace function public.vanta_update_profile(
  p_user_id uuid,
  p_display_name text default null,
  p_bio text default null,
  p_avatar_url text default null
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_username_key text;
  v_display_name text;
  v_display_key text;
begin
  perform 1 from public.profiles where id = p_user_id for update;
  if not found then raise exception 'profile not found'; end if;

  select username_normalized into v_username_key
    from public.profiles where id = p_user_id;

  if p_display_name is not null then
    if p_display_name ~ '[[:cntrl:]]' then
      raise exception 'display name must not contain control characters';
    end if;
    v_display_name := btrim(regexp_replace(p_display_name, '[[:space:]]+', ' ', 'g'));
    v_display_key := public.vanta_name_key(v_display_name);
    if char_length(v_display_name) not between 2 and 24 or v_display_name ~ '[[:cntrl:]]' then
      raise exception 'display name must be 2-24 printable characters';
    end if;
    delete from public.profile_names
     where user_id = p_user_id and kind = 'display_name';
    if v_display_key <> coalesce(v_username_key, '') then
      insert into public.profile_names (normalized_name, user_id, kind)
      values (v_display_key, p_user_id, 'display_name');
    end if;
  end if;

  if p_bio is not null and char_length(p_bio) > 280 then
    raise exception 'biography exceeds 280 characters';
  end if;
  if p_avatar_url is not null and p_avatar_url !~ '^https://[^[:space:]]{1,500}$' then
    raise exception 'avatar URL must use HTTPS';
  end if;

  update public.profiles
     set display_name = coalesce(v_display_name, display_name),
         display_name_key = coalesce(v_display_key, display_name_key),
         bio = coalesce(p_bio, bio),
         avatar_url = coalesce(p_avatar_url, avatar_url)
   where id = p_user_id;
end;
$$;

create or replace function public.vanta_record_game_result()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  if old.status <> 'finished' and new.status = 'finished'
     and new.white_player_id is not null and new.black_player_id is not null then
    if new.result = '1-0' then
      update public.profiles set wins = wins + 1 where id = new.white_player_id;
      update public.profiles set losses = losses + 1 where id = new.black_player_id;
    elsif new.result = '0-1' then
      update public.profiles set losses = losses + 1 where id = new.white_player_id;
      update public.profiles set wins = wins + 1 where id = new.black_player_id;
    elsif new.result = '1/2-1/2' then
      update public.profiles set draws = draws + 1 where id in (new.white_player_id, new.black_player_id);
    end if;
  end if;
  return new;
end;
$$;

create trigger vanta_record_game_result
  after update of status on public.games
  for each row execute function public.vanta_record_game_result();

create or replace function public.vanta_consume_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_ms bigint
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_attempts integer;
begin
  if p_bucket_key is null or char_length(p_bucket_key) not between 1 and 100
     or p_limit < 1 or p_window_ms < 1 then
    raise exception 'invalid rate limit arguments';
  end if;

  insert into public.auth_rate_limits (bucket_key, window_started_at, attempts)
  values (p_bucket_key, v_now, 1)
  on conflict (bucket_key) do update
    set window_started_at = case
          when public.auth_rate_limits.window_started_at
               + (p_window_ms::double precision * interval '1 millisecond') <= v_now
          then v_now else public.auth_rate_limits.window_started_at end,
        attempts = case
          when public.auth_rate_limits.window_started_at
               + (p_window_ms::double precision * interval '1 millisecond') <= v_now
          then 1 else public.auth_rate_limits.attempts + 1 end
  returning attempts into v_attempts;

  return v_attempts <= p_limit;
end;
$$;

create or replace function public.vanta_match_public(
  p_user_id uuid,
  p_initial_ms integer,
  p_increment_ms integer,
  p_preferred_color text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_game public.games%rowtype;
  v_now timestamptz := clock_timestamp();
  v_color char(1);
  v_game_id uuid;
begin
  if p_initial_ms not in (0, 60000, 180000, 300000, 600000, 900000, 1800000)
     or p_increment_ms not in (0, 2000, 10000)
     or p_preferred_color not in ('white', 'black', 'any') then
    raise exception 'unsupported time control or color';
  end if;

  select * into v_game
    from public.games
   where is_public and status = 'waiting' and created_by = p_user_id
   order by created_at
   limit 1
   for update;
  if found then
    return jsonb_build_object('game_id', v_game.id, 'created', true, 'status', v_game.status);
  end if;

  select * into v_game
    from public.games
   where is_public
     and status = 'waiting'
     and created_by <> p_user_id
     and initial_ms = p_initial_ms
     and increment_ms = p_increment_ms
     and (
       p_preferred_color = 'any'
       or (p_preferred_color = 'white' and white_player_id is null)
       or (p_preferred_color = 'black' and black_player_id is null)
     )
   order by created_at
   limit 1
   for update skip locked;

  if found then
    if v_game.white_player_id is null then
      update public.games
         set white_player_id = p_user_id,
             status = 'active', started_at = v_now, updated_at = v_now,
             clock_running_color = case when initial_ms > 0 then turn else null end,
             clock_started_at = case when initial_ms > 0 then v_now else null end,
             version = version + 1
       where id = v_game.id;
    else
      update public.games
         set black_player_id = p_user_id,
             status = 'active', started_at = v_now, updated_at = v_now,
             clock_running_color = case when initial_ms > 0 then turn else null end,
             clock_started_at = case when initial_ms > 0 then v_now else null end,
             version = version + 1
       where id = v_game.id;
    end if;
    insert into public.game_presence (game_id, user_id, last_seen_at)
    values (v_game.id, p_user_id, v_now)
    on conflict (game_id, user_id) do update set last_seen_at = excluded.last_seen_at;
    return jsonb_build_object('game_id', v_game.id, 'created', false, 'status', 'active');
  end if;

  if p_preferred_color = 'white' then v_color := 'w';
  elsif p_preferred_color = 'black' then v_color := 'b';
  else v_color := case when random() < 0.5 then 'w' else 'b' end;
  end if;
  v_game_id := gen_random_uuid();

  insert into public.games (
    id, is_public, status, created_by, created_by_color,
    white_player_id, black_player_id,
    start_fen, fen, turn, initial_ms, increment_ms, white_ms, black_ms
  ) values (
    v_game_id, true, 'waiting', p_user_id, v_color,
    case when v_color = 'w' then p_user_id else null end,
    case when v_color = 'b' then p_user_id else null end,
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'w', p_initial_ms, p_increment_ms, p_initial_ms, p_initial_ms
  );
  insert into public.game_presence (game_id, user_id, last_seen_at)
  values (v_game_id, p_user_id, v_now);
  return jsonb_build_object('game_id', v_game_id, 'created', true, 'status', 'waiting');
end;
$$;

create or replace function public.vanta_join_game(
  p_game_id uuid,
  p_user_id uuid,
  p_invite_code text default null,
  p_public boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_game public.games%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_game from public.games where id = p_game_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;

  if p_user_id in (v_game.white_player_id, v_game.black_player_id) then
    return jsonb_build_object('ok', true, 'already_joined', true, 'game_id', v_game.id);
  end if;
  if v_game.created_by = p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'self-join');
  end if;
  if p_public then
    if not v_game.is_public then return jsonb_build_object('ok', false, 'reason', 'not-public'); end if;
  elsif v_game.is_public or p_invite_code is null
        or v_game.invite_code <> upper(p_invite_code) then
    return jsonb_build_object('ok', false, 'reason', 'invalid-invite');
  end if;
  if v_game.status <> 'waiting' then
    return jsonb_build_object('ok', false, 'reason', 'not-waiting');
  end if;

  if v_game.white_player_id is null then
    update public.games
       set white_player_id = p_user_id,
           status = 'active', started_at = v_now, updated_at = v_now,
           clock_running_color = case when initial_ms > 0 then turn else null end,
           clock_started_at = case when initial_ms > 0 then v_now else null end,
           version = version + 1
     where id = v_game.id;
  elsif v_game.black_player_id is null then
    update public.games
       set black_player_id = p_user_id,
           status = 'active', started_at = v_now, updated_at = v_now,
           clock_running_color = case when initial_ms > 0 then turn else null end,
           clock_started_at = case when initial_ms > 0 then v_now else null end,
           version = version + 1
     where id = v_game.id;
  else
    return jsonb_build_object('ok', false, 'reason', 'full');
  end if;

  insert into public.game_presence (game_id, user_id, last_seen_at)
  values (v_game.id, p_user_id, v_now)
  on conflict (game_id, user_id) do update set last_seen_at = excluded.last_seen_at;
  return jsonb_build_object('ok', true, 'game_id', v_game.id, 'status', 'active');
end;
$$;

create or replace function public.vanta_cancel_waiting(p_game_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_game public.games%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_game from public.games where id = p_game_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  if v_game.created_by <> p_user_id or v_game.status <> 'waiting' then
    return jsonb_build_object('ok', false, 'reason', 'not-owner-or-started');
  end if;
  update public.games
     set status = 'cancelled', ended_at = v_now, updated_at = v_now,
         clock_running_color = null, clock_started_at = null
   where id = p_game_id;
  return jsonb_build_object('ok', true, 'status', 'cancelled');
end;
$$;

create or replace function public.vanta_touch_presence(p_game_id uuid, p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
begin
  if not exists (
    select 1 from public.games
     where id = p_game_id and p_user_id in (white_player_id, black_player_id)
  ) then return false; end if;
  insert into public.game_presence (game_id, user_id, last_seen_at)
  values (p_game_id, p_user_id, v_now)
  on conflict (game_id, user_id) do update set last_seen_at = excluded.last_seen_at;
  return true;
end;
$$;

create or replace function public.vanta_game_snapshot(p_game_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_game public.games%rowtype;
  v_now timestamptz := clock_timestamp();
  v_white_ms integer;
  v_black_ms integer;
  v_moves jsonb;
  v_white_seen timestamptz;
  v_black_seen timestamptz;
begin
  select * into v_game from public.games where id = p_game_id for update;
  if not found or (
    p_user_id is distinct from v_game.white_player_id
    and p_user_id is distinct from v_game.black_player_id
  ) then
    raise exception 'game not found or not a participant';
  end if;

  v_white_ms := v_game.white_ms;
  v_black_ms := v_game.black_ms;
  if v_game.status = 'active' and v_game.initial_ms > 0
     and v_game.clock_running_color is not null and v_game.clock_started_at is not null then
    if v_game.clock_running_color = 'w' then
      v_white_ms := greatest(0, v_game.white_ms - floor(extract(epoch from (v_now - v_game.clock_started_at)) * 1000)::integer);
    else
      v_black_ms := greatest(0, v_game.black_ms - floor(extract(epoch from (v_now - v_game.clock_started_at)) * 1000)::integer);
    end if;
    if (v_game.clock_running_color = 'w' and v_white_ms = 0)
       or (v_game.clock_running_color = 'b' and v_black_ms = 0) then
      update public.games
         set status = 'finished',
             result = case when v_game.clock_running_color = 'w' then '0-1' else '1-0' end,
             termination = 'timeout', ended_at = v_now, updated_at = v_now,
             white_ms = v_white_ms, black_ms = v_black_ms,
             clock_running_color = null, clock_started_at = null,
             draw_offered_by = null, version = version + 1
       where id = p_game_id;
      select * into v_game from public.games where id = p_game_id;
    end if;
  end if;

  if v_game.status = 'active' and v_game.initial_ms > 0
     and v_game.clock_running_color is not null and v_game.clock_started_at is not null then
    v_white_ms := v_game.white_ms;
    v_black_ms := v_game.black_ms;
    if v_game.clock_running_color = 'w' then
      v_white_ms := greatest(0, v_game.white_ms - floor(extract(epoch from (v_now - v_game.clock_started_at)) * 1000)::integer);
    else
      v_black_ms := greatest(0, v_game.black_ms - floor(extract(epoch from (v_now - v_game.clock_started_at)) * 1000)::integer);
    end if;
  else
    v_white_ms := v_game.white_ms;
    v_black_ms := v_game.black_ms;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'ply', m.ply, 'actor_id', m.actor_id, 'idempotency_key', m.idempotency_key,
    'uci', m.uci, 'san', m.san, 'from', m.from_square, 'to', m.to_square,
    'piece', m.piece, 'captured', m.captured, 'promotion', m.promotion,
    'flags', m.flags, 'fen', m.fen, 'created_at', m.created_at
  ) order by m.ply), '[]'::jsonb)
    into v_moves from public.game_moves m where m.game_id = p_game_id;

  select p.last_seen_at into v_white_seen
    from public.game_presence p where p.game_id = p_game_id and p.user_id = v_game.white_player_id;
  select p.last_seen_at into v_black_seen
    from public.game_presence p where p.game_id = p_game_id and p.user_id = v_game.black_player_id;

  return jsonb_build_object(
    'id', v_game.id,
    'invite_code', v_game.invite_code,
    'is_public', v_game.is_public,
    'status', v_game.status,
    'created_by', v_game.created_by,
    'created_by_color', v_game.created_by_color,
    'white_player_id', v_game.white_player_id,
    'black_player_id', v_game.black_player_id,
    'start_fen', v_game.start_fen,
    'fen', v_game.fen,
    'turn', v_game.turn,
    'ply', v_game.ply,
    'pgn', v_game.pgn,
    'result', v_game.result,
    'termination', v_game.termination,
    'initial_ms', v_game.initial_ms,
    'increment_ms', v_game.increment_ms,
    'white_ms', v_white_ms,
    'black_ms', v_black_ms,
    'clock_running_color', v_game.clock_running_color,
    'clock_started_at', v_game.clock_started_at,
    'draw_offered_by', v_game.draw_offered_by,
    'version', v_game.version,
    'created_at', v_game.created_at,
    'started_at', v_game.started_at,
    'ended_at', v_game.ended_at,
    'server_now', v_now,
    'white_seen_at', v_white_seen,
    'black_seen_at', v_black_seen,
    'moves', v_moves
  );
end;
$$;

create or replace function public.vanta_apply_move(
  p_game_id uuid,
  p_user_id uuid,
  p_expected_version integer,
  p_expected_ply integer,
  p_expected_fen text,
  p_idempotency_key uuid,
  p_uci text,
  p_san text,
  p_from text,
  p_to text,
  p_piece text,
  p_captured text,
  p_promotion text,
  p_flags text,
  p_new_fen text,
  p_new_pgn text,
  p_result text,
  p_termination text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_game public.games%rowtype;
  v_existing public.game_moves%rowtype;
  v_now timestamptz := clock_timestamp();
  v_actor_color char(1);
  v_next_color char(1);
  v_white_ms integer;
  v_black_ms integer;
  v_remaining integer;
  v_status text;
begin
  select * into v_existing
    from public.game_moves
   where game_id = p_game_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.actor_id <> p_user_id then
      return jsonb_build_object('ok', false, 'reason', 'idempotency-conflict');
    end if;
    return jsonb_build_object('ok', true, 'duplicate', true, 'ply', v_existing.ply);
  end if;

  select * into v_game from public.games where id = p_game_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  if v_game.status <> 'active' then return jsonb_build_object('ok', false, 'reason', 'game-over'); end if;
  if v_game.version <> p_expected_version or v_game.ply <> p_expected_ply or v_game.fen <> p_expected_fen then
    return jsonb_build_object('ok', false, 'reason', 'conflict');
  end if;

  v_actor_color := case
    when v_game.white_player_id = p_user_id then 'w'
    when v_game.black_player_id = p_user_id then 'b'
    else null end;
  if v_actor_color is null then return jsonb_build_object('ok', false, 'reason', 'not-player'); end if;
  if v_actor_color <> v_game.turn then return jsonb_build_object('ok', false, 'reason', 'not-your-turn'); end if;
  v_next_color := case when v_game.turn = 'w' then 'b' else 'w' end;
  if split_part(p_new_fen, ' ', 2) <> v_next_color then
    return jsonb_build_object('ok', false, 'reason', 'invalid-transition');
  end if;

  v_white_ms := v_game.white_ms;
  v_black_ms := v_game.black_ms;
  if v_game.initial_ms > 0 then
    if v_game.clock_running_color <> v_actor_color or v_game.clock_started_at is null then
      return jsonb_build_object('ok', false, 'reason', 'clock-state');
    end if;
    v_remaining := greatest(0, v_game.white_ms - floor(extract(epoch from (v_now - v_game.clock_started_at)) * 1000)::integer);
    if v_actor_color = 'b' then
      v_remaining := greatest(0, v_game.black_ms - floor(extract(epoch from (v_now - v_game.clock_started_at)) * 1000)::integer);
    end if;
    if v_remaining <= 0 then
      update public.games
         set status = 'finished',
             result = case when v_actor_color = 'w' then '0-1' else '1-0' end,
             termination = 'timeout', ended_at = v_now, updated_at = v_now,
             white_ms = case when v_actor_color = 'w' then 0 else v_white_ms end,
             black_ms = case when v_actor_color = 'b' then 0 else v_black_ms end,
             clock_running_color = null, clock_started_at = null,
             draw_offered_by = null, version = version + 1
       where id = p_game_id;
      return jsonb_build_object('ok', false, 'reason', 'timeout');
    end if;
    v_remaining := v_remaining + v_game.increment_ms;
    if v_actor_color = 'w' then v_white_ms := v_remaining;
    else v_black_ms := v_remaining; end if;
  end if;

  if p_result not in ('1-0', '0-1', '1/2-1/2', '*') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-result');
  end if;
  if p_termination is not null and p_termination not in (
    'checkmate', 'stalemate', 'insufficient-material', 'threefold-repetition', 'fifty-move'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'invalid-termination');
  end if;
  v_status := case when p_result = '*' then 'active' else 'finished' end;

  insert into public.game_moves (
    game_id, ply, actor_id, idempotency_key, uci, san,
    from_square, to_square, piece, captured, promotion, flags, fen
  ) values (
    p_game_id, v_game.ply + 1, p_user_id, p_idempotency_key, p_uci, p_san,
    p_from, p_to, p_piece, p_captured, p_promotion, p_flags, p_new_fen
  );

  update public.games
     set fen = p_new_fen,
         turn = v_next_color,
         ply = v_game.ply + 1,
         pgn = p_new_pgn,
         result = p_result,
         termination = p_termination,
         status = v_status,
         ended_at = case when v_status = 'finished' then v_now else null end,
         updated_at = v_now,
         white_ms = v_white_ms,
         black_ms = v_black_ms,
         clock_running_color = case when v_status = 'active' and initial_ms > 0 then v_next_color else null end,
         clock_started_at = case when v_status = 'active' and initial_ms > 0 then v_now else null end,
         draw_offered_by = null,
         version = version + 1
   where id = p_game_id;

  return jsonb_build_object('ok', true, 'ply', v_game.ply + 1, 'version', v_game.version + 1);
end;
$$;

create or replace function public.vanta_draw_action(
  p_game_id uuid,
  p_user_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_game public.games%rowtype;
  v_now timestamptz := clock_timestamp();
  v_opponent uuid;
  v_remaining integer;
  v_white_ms integer;
  v_black_ms integer;
begin
  select * into v_game from public.games where id = p_game_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  if v_game.status <> 'active' then return jsonb_build_object('ok', false, 'reason', 'game-over'); end if;
  if p_user_id = v_game.white_player_id then v_opponent := v_game.black_player_id;
  elsif p_user_id = v_game.black_player_id then v_opponent := v_game.white_player_id;
  else return jsonb_build_object('ok', false, 'reason', 'not-player'); end if;

  v_white_ms := v_game.white_ms;
  v_black_ms := v_game.black_ms;
  if v_game.initial_ms > 0 and v_game.clock_running_color is not null and v_game.clock_started_at is not null then
    if v_game.clock_running_color = 'w' then
      v_remaining := greatest(0, v_game.white_ms - floor(extract(epoch from (v_now - v_game.clock_started_at)) * 1000)::integer);
      v_white_ms := v_remaining;
      v_black_ms := v_game.black_ms;
    else
      v_remaining := greatest(0, v_game.black_ms - floor(extract(epoch from (v_now - v_game.clock_started_at)) * 1000)::integer);
      v_black_ms := v_remaining;
      v_white_ms := v_game.white_ms;
    end if;
    if v_remaining <= 0 then
      update public.games
         set status = 'finished',
             result = case when v_game.clock_running_color = 'w' then '0-1' else '1-0' end,
             termination = 'timeout', ended_at = v_now, updated_at = v_now,
             white_ms = v_white_ms, black_ms = v_black_ms,
             clock_running_color = null, clock_started_at = null,
             draw_offered_by = null, version = version + 1
       where id = p_game_id;
      return jsonb_build_object('ok', false, 'reason', 'timeout');
    end if;
  end if;

  if p_action = 'offer' then
    if v_game.draw_offered_by = p_user_id then
      return jsonb_build_object('ok', true, 'status', 'already-offered');
    end if;
    if v_game.draw_offered_by is not null then
      return jsonb_build_object('ok', false, 'reason', 'respond-to-opponent-offer');
    end if;
    update public.games set draw_offered_by = p_user_id, updated_at = v_now, version = version + 1 where id = p_game_id;
  elsif p_action = 'accept' then
    if v_game.draw_offered_by is distinct from v_opponent then
      return jsonb_build_object('ok', false, 'reason', 'no-opponent-offer');
    end if;
    update public.games
       set status = 'finished', result = '1/2-1/2', termination = 'agreement',
           ended_at = v_now, updated_at = v_now,
           white_ms = v_white_ms, black_ms = v_black_ms,
           clock_running_color = null, clock_started_at = null,
           draw_offered_by = null, version = version + 1
     where id = p_game_id;
  elsif p_action = 'decline' then
    if v_game.draw_offered_by is distinct from v_opponent then
      return jsonb_build_object('ok', false, 'reason', 'no-opponent-offer');
    end if;
    update public.games set draw_offered_by = null, updated_at = v_now, version = version + 1 where id = p_game_id;
  elsif p_action = 'cancel' then
    if v_game.draw_offered_by is distinct from p_user_id then
      return jsonb_build_object('ok', false, 'reason', 'no-own-offer');
    end if;
    update public.games set draw_offered_by = null, updated_at = v_now, version = version + 1 where id = p_game_id;
  else
    return jsonb_build_object('ok', false, 'reason', 'invalid-action');
  end if;
  return jsonb_build_object('ok', true, 'status', p_action);
end;
$$;

create or replace function public.vanta_resign_game(
  p_game_id uuid,
  p_user_id uuid,
  p_termination text default 'resignation'
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_game public.games%rowtype;
  v_now timestamptz := clock_timestamp();
  v_color char(1);
  v_white_ms integer;
  v_black_ms integer;
  v_remaining integer;
begin
  select * into v_game from public.games where id = p_game_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not-found'); end if;
  if v_game.status <> 'active' then return jsonb_build_object('ok', false, 'reason', 'game-over'); end if;
  if p_termination not in ('resignation', 'abandoned') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-termination');
  end if;
  v_color := case
    when v_game.white_player_id = p_user_id then 'w'
    when v_game.black_player_id = p_user_id then 'b'
    else null end;
  if v_color is null then return jsonb_build_object('ok', false, 'reason', 'not-player'); end if;

  v_white_ms := v_game.white_ms;
  v_black_ms := v_game.black_ms;
  if v_game.initial_ms > 0 and v_game.clock_running_color is not null and v_game.clock_started_at is not null then
    if v_game.clock_running_color = 'w' then
      v_remaining := greatest(0, v_game.white_ms - floor(extract(epoch from (v_now - v_game.clock_started_at)) * 1000)::integer);
      v_white_ms := v_remaining;
    else
      v_remaining := greatest(0, v_game.black_ms - floor(extract(epoch from (v_now - v_game.clock_started_at)) * 1000)::integer);
      v_black_ms := v_remaining;
    end if;
    if v_remaining <= 0 then
      update public.games
         set status = 'finished',
             result = case when v_game.clock_running_color = 'w' then '0-1' else '1-0' end,
             termination = 'timeout', ended_at = v_now, updated_at = v_now,
             white_ms = v_white_ms, black_ms = v_black_ms,
             clock_running_color = null, clock_started_at = null,
             draw_offered_by = null, version = version + 1
       where id = p_game_id;
      return jsonb_build_object('ok', false, 'reason', 'timeout');
    end if;
  end if;

  update public.games
     set status = 'finished',
         result = case when v_color = 'w' then '0-1' else '1-0' end,
         termination = p_termination,
         ended_at = v_now, updated_at = v_now,
         white_ms = v_white_ms, black_ms = v_black_ms,
         clock_running_color = null, clock_started_at = null,
         draw_offered_by = null, version = version + 1
   where id = p_game_id;
  return jsonb_build_object('ok', true, 'status', 'finished');
end;
$$;

-- RLS is the browser-facing boundary. The Edge Function uses the server-only
-- service-role key and the RPCs below; no client can mutate game state.
alter table public.profiles enable row level security;
alter table public.profile_names enable row level security;
alter table public.profile_preferences enable row level security;
alter table public.games enable row level security;
alter table public.game_moves enable row level security;
alter table public.game_presence enable row level security;
alter table public.auth_rate_limits enable row level security;

revoke all on table public.profiles, public.profile_names, public.profile_preferences,
  public.games, public.game_moves, public.game_presence, public.auth_rate_limits
  from anon, authenticated;
grant select on table public.profiles, public.games, public.game_moves, public.game_presence to authenticated;
grant select, insert, update, delete on table public.profile_preferences to authenticated;
grant all on table public.profiles, public.profile_names, public.profile_preferences,
  public.games, public.game_moves, public.game_presence, public.auth_rate_limits to service_role;

create policy profiles_read_authenticated
  on public.profiles for select to authenticated using (true);
create policy preferences_read_own
  on public.profile_preferences for select to authenticated using (user_id = auth.uid());
create policy preferences_insert_own
  on public.profile_preferences for insert to authenticated with check (user_id = auth.uid());
create policy preferences_update_own
  on public.profile_preferences for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy preferences_delete_own
  on public.profile_preferences for delete to authenticated using (user_id = auth.uid());
create policy games_read_participant_or_public_waiting
  on public.games for select to authenticated
  using (
    white_player_id = auth.uid()
    or black_player_id = auth.uid()
    or (is_public and status = 'waiting')
  );
create policy moves_read_participant
  on public.game_moves for select to authenticated
  using (exists (
    select 1 from public.games g
     where g.id = game_moves.game_id
       and auth.uid() in (g.white_player_id, g.black_player_id)
  ));
create policy presence_read_participant
  on public.game_presence for select to authenticated
  using (exists (
    select 1 from public.games g
     where g.id = game_presence.game_id
       and auth.uid() in (g.white_player_id, g.black_player_id)
  ));

revoke all on function public.vanta_name_key(text) from public, anon, authenticated;
grant execute on function public.vanta_name_key(text) to service_role;
revoke all on function public.vanta_update_profile(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.vanta_update_profile(uuid, text, text, text) to service_role;
revoke all on function public.vanta_consume_rate_limit(text, integer, bigint) from public, anon, authenticated;
grant execute on function public.vanta_consume_rate_limit(text, integer, bigint) to service_role;
revoke all on function public.vanta_match_public(uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function public.vanta_match_public(uuid, integer, integer, text) to service_role;
revoke all on function public.vanta_join_game(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.vanta_join_game(uuid, uuid, text, boolean) to service_role;
revoke all on function public.vanta_cancel_waiting(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_cancel_waiting(uuid, uuid) to service_role;
revoke all on function public.vanta_touch_presence(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_touch_presence(uuid, uuid) to service_role;
revoke all on function public.vanta_game_snapshot(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_game_snapshot(uuid, uuid) to service_role;
revoke all on function public.vanta_apply_move(uuid, uuid, integer, integer, text, uuid, text, text, text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.vanta_apply_move(uuid, uuid, integer, integer, text, uuid, text, text, text, text, text, text, text, text, text, text, text, text) to service_role;
revoke all on function public.vanta_draw_action(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.vanta_draw_action(uuid, uuid, text) to service_role;
revoke all on function public.vanta_resign_game(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.vanta_resign_game(uuid, uuid, text) to service_role;

-- Games and moves use Postgres Changes, guarded by their RLS read policies.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'games') then
      execute 'alter publication supabase_realtime add table public.games';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'game_moves') then
      execute 'alter publication supabase_realtime add table public.game_moves';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'game_presence') then
      execute 'alter publication supabase_realtime add table public.game_presence';
    end if;
  end if;
end $$;
