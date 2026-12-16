-- VANTA CHESS social continuity layer: friendships, friend requests, game
-- invites that reuse public.games, persisted notifications with read state, and
-- account presence. Every mutation is issued by the vanta-online Edge Function
-- through the service-role RPCs below; browser roles only read their own rows
-- (RLS) and receive Realtime Postgres Changes events.

create table public.friendships (
  user_low uuid not null references public.profiles(id) on delete cascade,
  user_high uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_low, user_high),
  constraint friendships_ordered check (user_low < user_high)
);
create index friendships_user_high_idx on public.friendships (user_high);

create table public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint friend_requests_distinct check (requester_id <> recipient_id)
);
create unique index friend_requests_pending_pair_idx
  on public.friend_requests (requester_id, recipient_id) where status = 'pending';
create index friend_requests_recipient_idx
  on public.friend_requests (recipient_id, status, created_at desc);
create index friend_requests_requester_idx
  on public.friend_requests (requester_id, status, created_at desc);

create table public.game_invites (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'expired', 'cancelled')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  constraint game_invites_distinct check (sender_id <> recipient_id)
);
create unique index game_invites_pending_pair_idx
  on public.game_invites (sender_id, recipient_id) where status = 'pending';
create index game_invites_recipient_idx on public.game_invites (recipient_id, status);
create index game_invites_sender_idx on public.game_invites (sender_id, status);
create index game_invites_pending_expiry_idx on public.game_invites (expires_at) where status = 'pending';

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in (
    'friend_request_received', 'friend_request_accepted',
    'invite_received', 'invite_accepted', 'invite_declined', 'invite_expired',
    'opponent_moved', 'opponent_left', 'game_finished', 'game_cancelled'
  )),
  actor_id uuid references public.profiles(id) on delete set null,
  game_id uuid references public.games(id) on delete cascade,
  invite_id uuid references public.game_invites(id) on delete cascade,
  friend_request_id uuid references public.friend_requests(id) on delete cascade,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 2048),
  dedupe_key text not null unique check (char_length(dedupe_key) between 1 and 160),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user_created_idx on public.notifications (user_id, created_at desc);
create index notifications_user_unread_idx on public.notifications (user_id) where read_at is null;

create table public.user_presence (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  away boolean not null default false
);

-- In-game presence keeps its existing online/offline meaning; `away` only marks
-- that the participant's tab is hidden, so move notifications can reach them
-- without changing the opponent's connected indicator.
alter table public.game_presence add column away boolean not null default false;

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
  insert into public.game_presence (game_id, user_id, last_seen_at, away)
  values (p_game_id, p_user_id, v_now, false)
  on conflict (game_id, user_id) do update
    set last_seen_at = excluded.last_seen_at, away = false;
  return true;
end;
$$;

revoke all on function public.vanta_touch_presence(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_touch_presence(uuid, uuid) to service_role;

-- Exactly-once bookkeeping for game lifecycle notifications: the first request
-- that observes a finished game decides whether each participant is notified,
-- so revisiting old finished games can never emit new notifications.
create table public.game_notification_claims (
  game_id uuid not null references public.games(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  event text not null check (event in ('end')),
  created_at timestamptz not null default now(),
  primary key (game_id, user_id, event)
);

create or replace function public.vanta_valid_time_control(p_initial_ms integer, p_increment_ms integer)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(
    (p_initial_ms = 0 and p_increment_ms = 0)
    or (p_initial_ms = 60000 and p_increment_ms = 0)
    or (p_initial_ms = 180000 and p_increment_ms = 0)
    or (p_initial_ms = 180000 and p_increment_ms = 2000)
    or (p_initial_ms = 300000 and p_increment_ms = 0)
    or (p_initial_ms = 600000 and p_increment_ms = 0)
    or (p_initial_ms = 900000 and p_increment_ms = 10000)
    or (p_initial_ms = 1800000 and p_increment_ms = 0),
    false
  );
$$;

create or replace function public.vanta_presence_status(
  p_seen_at timestamptz,
  p_away boolean,
  p_now timestamptz
)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when p_seen_at is null or p_seen_at <= p_now - interval '45 seconds' then 'offline'
    when coalesce(p_away, false) then 'away'
    else 'online'
  end;
$$;

create or replace function public.vanta_profile_public(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', p.id,
    'username', p.username,
    'displayName', p.display_name,
    'avatarUrl', p.avatar_url,
    'isGuest', p.is_guest,
    'wins', p.wins,
    'losses', p.losses,
    'draws', p.draws
  )
  from public.profiles p
  where p.id = p_id;
$$;

create or replace function public.vanta_search_users(p_user_id uuid, p_query text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_query text := lower(btrim(coalesce(p_query, '')));
  v_now timestamptz := clock_timestamp();
  v_users jsonb;
begin
  if v_query !~ '^[a-z0-9_]{1,20}$' then
    return jsonb_build_object('users', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(entry.item order by entry.ordered), '[]'::jsonb)
    into v_users
    from (
      select p.username_normalized as ordered,
             jsonb_build_object(
               'id', p.id,
               'username', p.username,
               'displayName', p.display_name,
               'avatarUrl', p.avatar_url,
               'relationship', case
                 when exists (
                   select 1 from public.friendships f
                    where f.user_low = least(p_user_id, p.id)
                      and f.user_high = greatest(p_user_id, p.id)
                 ) then 'friends'
                 when exists (
                   select 1 from public.friend_requests r
                    where r.requester_id = p_user_id and r.recipient_id = p.id and r.status = 'pending'
                 ) then 'outgoing'
                 when exists (
                   select 1 from public.friend_requests r
                    where r.requester_id = p.id and r.recipient_id = p_user_id and r.status = 'pending'
                 ) then 'incoming'
                 else 'none'
               end,
               'requestId', (
                 select r.id from public.friend_requests r
                  where r.status = 'pending'
                    and ((r.requester_id = p_user_id and r.recipient_id = p.id)
                      or (r.requester_id = p.id and r.recipient_id = p_user_id))
                  order by r.created_at desc
                  limit 1
               ),
               'presence', public.vanta_presence_status(up.last_seen_at, up.away, v_now)
             ) as item
        from public.profiles p
        left join public.user_presence up on up.user_id = p.id
       where p.username_normalized is not null
         and p.id <> p_user_id
         and starts_with(p.username_normalized, v_query)
       order by p.username_normalized
       limit 12
    ) entry;

  return jsonb_build_object('users', v_users);
end;
$$;

create or replace function public.vanta_friend_request_send(p_user_id uuid, p_target_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_low uuid;
  v_high uuid;
  v_existing public.friend_requests%rowtype;
  v_request_id uuid;
begin
  if p_target_id is null or p_target_id = p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'self');
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id)
     or not exists (
       select 1 from public.profiles where id = p_target_id and username_normalized is not null
     ) then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  -- Serialize every pairwise social mutation in a deterministic order.
  perform 1 from public.profiles where id in (p_user_id, p_target_id) order by id for update;
  v_low := least(p_user_id, p_target_id);
  v_high := greatest(p_user_id, p_target_id);

  if exists (select 1 from public.friendships where user_low = v_low and user_high = v_high) then
    return jsonb_build_object('ok', false, 'reason', 'already-friends');
  end if;

  select * into v_existing from public.friend_requests
   where requester_id = p_user_id and recipient_id = p_target_id and status = 'pending'
   for update;
  if found then
    return jsonb_build_object('ok', false, 'reason', 'duplicate');
  end if;

  select * into v_existing from public.friend_requests
   where requester_id = p_target_id and recipient_id = p_user_id and status = 'pending'
   for update;
  if found then
    -- Crossed requests: accept the pending one instead of creating a second.
    update public.friend_requests
       set status = 'accepted', responded_at = v_now
     where id = v_existing.id;
    insert into public.friendships (user_low, user_high, created_at)
    values (v_low, v_high, v_now)
    on conflict (user_low, user_high) do nothing;
    update public.notifications set read_at = coalesce(read_at, v_now)
     where user_id = p_user_id and dedupe_key = 'friendreq:' || v_existing.id || ':received';
    insert into public.notifications (user_id, kind, actor_id, friend_request_id, dedupe_key, created_at)
    values (p_target_id, 'friend_request_accepted', p_user_id, v_existing.id,
            'friendreq:' || v_existing.id || ':accepted', v_now)
    on conflict (dedupe_key) do nothing;
    return jsonb_build_object('ok', true, 'status', 'accepted', 'auto', true, 'request_id', v_existing.id);
  end if;

  insert into public.friend_requests (requester_id, recipient_id, status, created_at)
  values (p_user_id, p_target_id, 'pending', v_now)
  returning id into v_request_id;

  insert into public.notifications (user_id, kind, actor_id, friend_request_id, dedupe_key, created_at)
  values (p_target_id, 'friend_request_received', p_user_id, v_request_id,
          'friendreq:' || v_request_id || ':received', v_now)
  on conflict (dedupe_key) do nothing;

  return jsonb_build_object('ok', true, 'status', 'pending', 'request_id', v_request_id);
end;
$$;

create or replace function public.vanta_friend_request_respond(
  p_user_id uuid,
  p_request_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_request public.friend_requests%rowtype;
  v_low uuid;
  v_high uuid;
begin
  if p_action not in ('accept', 'decline') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-action');
  end if;
  select * into v_request from public.friend_requests where id = p_request_id for update;
  if not found or v_request.recipient_id <> p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if v_request.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'already-responded', 'status', v_request.status);
  end if;

  perform 1 from public.profiles where id in (p_user_id, v_request.requester_id) order by id for update;
  update public.notifications set read_at = coalesce(read_at, v_now)
   where user_id = p_user_id and dedupe_key = 'friendreq:' || v_request.id || ':received';

  if p_action = 'decline' then
    update public.friend_requests set status = 'declined', responded_at = v_now where id = v_request.id;
    return jsonb_build_object('ok', true, 'status', 'declined', 'request_id', v_request.id);
  end if;

  v_low := least(p_user_id, v_request.requester_id);
  v_high := greatest(p_user_id, v_request.requester_id);
  insert into public.friendships (user_low, user_high, created_at)
  values (v_low, v_high, v_now)
  on conflict (user_low, user_high) do nothing;
  update public.friend_requests set status = 'accepted', responded_at = v_now where id = v_request.id;
  insert into public.notifications (user_id, kind, actor_id, friend_request_id, dedupe_key, created_at)
  values (v_request.requester_id, 'friend_request_accepted', p_user_id, v_request.id,
          'friendreq:' || v_request.id || ':accepted', v_now)
  on conflict (dedupe_key) do nothing;
  return jsonb_build_object('ok', true, 'status', 'accepted', 'request_id', v_request.id);
end;
$$;

create or replace function public.vanta_friend_request_cancel(p_user_id uuid, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_request public.friend_requests%rowtype;
begin
  select * into v_request from public.friend_requests where id = p_request_id for update;
  if not found or v_request.requester_id <> p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if v_request.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'already-responded', 'status', v_request.status);
  end if;
  update public.friend_requests set status = 'cancelled', responded_at = v_now where id = v_request.id;
  delete from public.notifications
   where user_id = v_request.recipient_id
     and dedupe_key = 'friendreq:' || v_request.id || ':received';
  return jsonb_build_object('ok', true, 'status', 'cancelled', 'request_id', v_request.id);
end;
$$;

create or replace function public.vanta_friend_remove(p_user_id uuid, p_friend_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_low uuid;
  v_high uuid;
begin
  if p_friend_id is null or p_friend_id = p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  perform 1 from public.profiles where id in (p_user_id, p_friend_id) order by id for update;
  v_low := least(p_user_id, p_friend_id);
  v_high := greatest(p_user_id, p_friend_id);
  delete from public.friendships where user_low = v_low and user_high = v_high;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-friends');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.vanta_sweep_game_invites()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_invite public.game_invites%rowtype;
  v_count integer := 0;
begin
  for v_invite in
    select * from public.game_invites
     where status = 'pending' and expires_at <= v_now
     for update skip locked
  loop
    update public.game_invites
       set status = 'expired', responded_at = v_now
     where id = v_invite.id;
    update public.games
       set status = 'cancelled', ended_at = v_now, updated_at = v_now,
           clock_running_color = null, clock_started_at = null
     where id = v_invite.game_id and status = 'waiting';
    update public.notifications set read_at = coalesce(read_at, v_now)
     where user_id = v_invite.recipient_id
       and dedupe_key = 'invite:' || v_invite.id || ':received';
    insert into public.notifications (user_id, kind, actor_id, game_id, invite_id, dedupe_key, metadata, created_at)
    values (v_invite.sender_id, 'invite_expired', v_invite.recipient_id, v_invite.game_id, v_invite.id,
            'invite:' || v_invite.id || ':expired',
            jsonb_build_object('expiresAt', v_invite.expires_at), v_now)
    on conflict (dedupe_key) do nothing;
    insert into public.notifications (user_id, kind, actor_id, game_id, invite_id, dedupe_key, metadata, created_at)
    values (v_invite.recipient_id, 'game_cancelled', v_invite.sender_id, v_invite.game_id, v_invite.id,
            'invite:' || v_invite.id || ':cancelled',
            jsonb_build_object('reason', 'expired'), v_now)
    on conflict (dedupe_key) do nothing;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.vanta_social_state(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz;
  v_friends jsonb;
  v_incoming_requests jsonb;
  v_outgoing_requests jsonb;
  v_incoming_invites jsonb;
  v_outgoing_invites jsonb;
begin
  perform public.vanta_sweep_game_invites();
  v_now := clock_timestamp();

  select coalesce(jsonb_agg(entry.item order by entry.online desc, entry.name asc), '[]'::jsonb)
    into v_friends
    from (
      select lower(coalesce(p.display_name, '')) as name,
             (public.vanta_presence_status(up.last_seen_at, up.away, v_now) = 'online') as online,
             jsonb_build_object(
               'profile', public.vanta_profile_public(o.other_id),
               'presence', public.vanta_presence_status(up.last_seen_at, up.away, v_now),
               'since', f.created_at
             ) as item
        from public.friendships f
        cross join lateral (
          select case when f.user_low = p_user_id then f.user_high else f.user_low end as other_id
        ) o
        join public.profiles p on p.id = o.other_id
        left join public.user_presence up on up.user_id = o.other_id
       where f.user_low = p_user_id or f.user_high = p_user_id
    ) entry;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id,
           'createdAt', r.created_at,
           'profile', public.vanta_profile_public(r.requester_id)
         ) order by r.created_at desc), '[]'::jsonb)
    into v_incoming_requests
    from public.friend_requests r
   where r.recipient_id = p_user_id and r.status = 'pending';

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id,
           'createdAt', r.created_at,
           'profile', public.vanta_profile_public(r.recipient_id)
         ) order by r.created_at desc), '[]'::jsonb)
    into v_outgoing_requests
    from public.friend_requests r
   where r.requester_id = p_user_id and r.status = 'pending';

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id,
           'gameId', i.game_id,
           'createdAt', i.created_at,
           'expiresAt', i.expires_at,
           'initialMs', g.initial_ms,
           'incrementMs', g.increment_ms,
           'profile', public.vanta_profile_public(i.sender_id)
         ) order by i.created_at desc), '[]'::jsonb)
    into v_incoming_invites
    from public.game_invites i
    join public.games g on g.id = i.game_id
   where i.recipient_id = p_user_id and i.status = 'pending';

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id,
           'gameId', i.game_id,
           'createdAt', i.created_at,
           'expiresAt', i.expires_at,
           'initialMs', g.initial_ms,
           'incrementMs', g.increment_ms,
           'profile', public.vanta_profile_public(i.recipient_id)
         ) order by i.created_at desc), '[]'::jsonb)
    into v_outgoing_invites
    from public.game_invites i
    join public.games g on g.id = i.game_id
   where i.sender_id = p_user_id and i.status = 'pending';

  return jsonb_build_object(
    'friends', v_friends,
    'incomingRequests', v_incoming_requests,
    'outgoingRequests', v_outgoing_requests,
    'incomingInvites', v_incoming_invites,
    'outgoingInvites', v_outgoing_invites,
    'serverNowMs', floor(extract(epoch from v_now) * 1000)::bigint
  );
end;
$$;

create or replace function public.vanta_game_invite_create(
  p_sender_id uuid,
  p_recipient_id uuid,
  p_initial_ms integer,
  p_increment_ms integer,
  p_color text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_expires timestamptz;
  v_low uuid;
  v_high uuid;
  v_code text;
  v_game_id uuid;
  v_invite_id uuid;
  v_byte integer;
  v_char text;
  v_index integer;
begin
  if p_recipient_id is null or p_recipient_id = p_sender_id then
    return jsonb_build_object('ok', false, 'reason', 'self');
  end if;
  if p_color not in ('w', 'b') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-color');
  end if;
  if not public.vanta_valid_time_control(p_initial_ms, p_increment_ms) then
    return jsonb_build_object('ok', false, 'reason', 'invalid-time-control');
  end if;
  if not exists (select 1 from public.profiles where id = p_sender_id)
     or not exists (
       select 1 from public.profiles where id = p_recipient_id and username_normalized is not null
     ) then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  perform 1 from public.profiles where id in (p_sender_id, p_recipient_id) order by id for update;
  v_low := least(p_sender_id, p_recipient_id);
  v_high := greatest(p_sender_id, p_recipient_id);
  if not exists (select 1 from public.friendships where user_low = v_low and user_high = v_high) then
    return jsonb_build_object('ok', false, 'reason', 'not-friends');
  end if;

  perform public.vanta_sweep_game_invites();

  if exists (
    select 1 from public.game_invites
     where sender_id = p_sender_id and recipient_id = p_recipient_id and status = 'pending'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'duplicate');
  end if;

  loop
    v_code := '';
    for v_index in 1..9 loop
      v_byte := floor(random() * 32)::integer;
      if v_byte < 0 then v_byte := 0; end if;
      if v_byte > 31 then v_byte := 31; end if;
      v_char := substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', v_byte + 1, 1);
      v_code := v_code || v_char;
    end loop;
    exit when not exists (select 1 from public.games where invite_code = v_code);
  end loop;

  v_expires := v_now + interval '10 minutes';
  v_game_id := gen_random_uuid();

  insert into public.games (
    id, invite_code, is_public, status, created_by, created_by_color,
    white_player_id, black_player_id, start_fen, fen, turn,
    initial_ms, increment_ms, white_ms, black_ms, created_at, updated_at
  ) values (
    v_game_id, v_code, false, 'waiting', p_sender_id, p_color,
    case when p_color = 'w' then p_sender_id else null end,
    case when p_color = 'b' then p_sender_id else null end,
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'w', p_initial_ms, p_increment_ms, p_initial_ms, p_initial_ms, v_now, v_now
  );
  insert into public.game_presence (game_id, user_id, last_seen_at)
  values (v_game_id, p_sender_id, v_now);

  insert into public.game_invites (game_id, sender_id, recipient_id, status, created_at, expires_at)
  values (v_game_id, p_sender_id, p_recipient_id, 'pending', v_now, v_expires)
  returning id into v_invite_id;

  insert into public.notifications (user_id, kind, actor_id, game_id, invite_id, dedupe_key, metadata, created_at)
  values (
    p_recipient_id, 'invite_received', p_sender_id, v_game_id, v_invite_id,
    'invite:' || v_invite_id || ':received',
    jsonb_build_object('initialMs', p_initial_ms, 'incrementMs', p_increment_ms, 'expiresAt', v_expires),
    v_now
  )
  on conflict (dedupe_key) do nothing;

  return jsonb_build_object(
    'ok', true,
    'invite_id', v_invite_id,
    'game_id', v_game_id,
    'expires_at', v_expires
  );
end;
$$;

create or replace function public.vanta_game_invite_respond(
  p_user_id uuid,
  p_invite_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_invite public.game_invites%rowtype;
  v_game public.games%rowtype;
  v_join jsonb;
begin
  if p_action not in ('accept', 'decline') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-action');
  end if;
  select * into v_invite from public.game_invites where id = p_invite_id for update;
  if not found or v_invite.recipient_id <> p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if v_invite.status = 'pending' and v_invite.expires_at <= v_now then
    update public.game_invites set status = 'expired', responded_at = v_now where id = v_invite.id;
    update public.games
       set status = 'cancelled', ended_at = v_now, updated_at = v_now,
           clock_running_color = null, clock_started_at = null
     where id = v_invite.game_id and status = 'waiting';
    update public.notifications set read_at = coalesce(read_at, v_now)
     where user_id = p_user_id and dedupe_key = 'invite:' || v_invite.id || ':received';
    insert into public.notifications (user_id, kind, actor_id, game_id, invite_id, dedupe_key, metadata, created_at)
    values (v_invite.sender_id, 'invite_expired', p_user_id, v_invite.game_id, v_invite.id,
            'invite:' || v_invite.id || ':expired',
            jsonb_build_object('expiresAt', v_invite.expires_at), v_now)
    on conflict (dedupe_key) do nothing;
    insert into public.notifications (user_id, kind, actor_id, game_id, invite_id, dedupe_key, metadata, created_at)
    values (p_user_id, 'game_cancelled', v_invite.sender_id, v_invite.game_id, v_invite.id,
            'invite:' || v_invite.id || ':cancelled',
            jsonb_build_object('reason', 'expired'), v_now)
    on conflict (dedupe_key) do nothing;
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;
  if v_invite.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'already-responded', 'status', v_invite.status);
  end if;

  update public.notifications set read_at = coalesce(read_at, v_now)
   where user_id = p_user_id and dedupe_key = 'invite:' || v_invite.id || ':received';

  select * into v_game from public.games where id = v_invite.game_id for update;

  if p_action = 'decline' then
    update public.game_invites set status = 'declined', responded_at = v_now where id = v_invite.id;
    if v_game.id is not null and v_game.status = 'waiting' then
      update public.games
         set status = 'cancelled', ended_at = v_now, updated_at = v_now,
             clock_running_color = null, clock_started_at = null
       where id = v_game.id;
    end if;
    insert into public.notifications (user_id, kind, actor_id, game_id, invite_id, dedupe_key, created_at)
    values (v_invite.sender_id, 'invite_declined', p_user_id, v_invite.game_id, v_invite.id,
            'invite:' || v_invite.id || ':declined', v_now)
    on conflict (dedupe_key) do nothing;
    return jsonb_build_object('ok', true, 'status', 'declined', 'invite_id', v_invite.id);
  end if;

  if v_game.id is null or v_game.status <> 'waiting' then
    update public.game_invites set status = 'expired', responded_at = v_now where id = v_invite.id;
    return jsonb_build_object('ok', false, 'reason', 'game-unavailable');
  end if;

  v_join := public.vanta_join_game(v_game.id, p_user_id, v_game.invite_code, false);
  if coalesce((v_join ->> 'ok')::boolean, false) is not true then
    update public.game_invites set status = 'expired', responded_at = v_now where id = v_invite.id;
    return jsonb_build_object('ok', false, 'reason', 'join-failed');
  end if;

  update public.game_invites set status = 'accepted', responded_at = v_now where id = v_invite.id;
  insert into public.notifications (user_id, kind, actor_id, game_id, invite_id, dedupe_key, created_at)
  values (v_invite.sender_id, 'invite_accepted', p_user_id, v_invite.game_id, v_invite.id,
          'invite:' || v_invite.id || ':accepted', v_now)
  on conflict (dedupe_key) do nothing;

  return jsonb_build_object(
    'ok', true,
    'status', 'accepted',
    'invite_id', v_invite.id,
    'game_id', v_game.id
  );
end;
$$;

create or replace function public.vanta_game_invite_cancel(p_user_id uuid, p_invite_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_invite public.game_invites%rowtype;
begin
  select * into v_invite from public.game_invites where id = p_invite_id for update;
  if not found or v_invite.sender_id <> p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if v_invite.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'already-responded', 'status', v_invite.status);
  end if;
  update public.game_invites set status = 'cancelled', responded_at = v_now where id = v_invite.id;
  update public.games
     set status = 'cancelled', ended_at = v_now, updated_at = v_now,
         clock_running_color = null, clock_started_at = null
   where id = v_invite.game_id and status = 'waiting';
  update public.notifications set read_at = coalesce(read_at, v_now)
   where user_id = v_invite.recipient_id
     and dedupe_key = 'invite:' || v_invite.id || ':received';
  insert into public.notifications (user_id, kind, actor_id, game_id, invite_id, dedupe_key, metadata, created_at)
  values (v_invite.recipient_id, 'game_cancelled', p_user_id, v_invite.game_id, v_invite.id,
          'invite:' || v_invite.id || ':cancelled',
          jsonb_build_object('reason', 'cancelled'), v_now)
  on conflict (dedupe_key) do nothing;
  return jsonb_build_object('ok', true, 'status', 'cancelled', 'invite_id', v_invite.id);
end;
$$;

create or replace function public.vanta_notify_move(
  p_game_id uuid,
  p_actor_id uuid,
  p_ply integer,
  p_san text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_game public.games%rowtype;
  v_opponent uuid;
  v_seen timestamptz;
  v_away boolean;
  v_inserted integer := 0;
begin
  select * into v_game from public.games where id = p_game_id;
  if not found or v_game.status <> 'active' then return false; end if;
  if v_game.white_player_id = p_actor_id then
    v_opponent := v_game.black_player_id;
  elsif v_game.black_player_id = p_actor_id then
    v_opponent := v_game.white_player_id;
  else
    return false;
  end if;
  if v_opponent is null then return false; end if;
  if p_ply is null or p_ply < 1 or v_game.ply <> p_ply then return false; end if;
  if not exists (
    select 1 from public.game_moves
     where game_id = p_game_id and ply = p_ply and actor_id = p_actor_id
  ) then
    return false;
  end if;

  select last_seen_at, away into v_seen, v_away
    from public.game_presence
   where game_id = p_game_id and user_id = v_opponent;
  if v_seen is not null and v_now - v_seen <= interval '30 seconds' and not coalesce(v_away, false) then
    return false;
  end if;

  insert into public.notifications (user_id, kind, actor_id, game_id, dedupe_key, metadata, created_at)
  values (
    v_opponent, 'opponent_moved', p_actor_id, p_game_id,
    'move:' || p_game_id || ':' || p_ply || ':' || v_opponent,
    jsonb_build_object('ply', p_ply, 'san', left(coalesce(p_san, ''), 12)),
    v_now
  )
  on conflict (dedupe_key) do nothing;
  get diagnostics v_inserted = row_count;
  return v_inserted > 0;
end;
$$;

create or replace function public.vanta_notify_game_end(p_game_id uuid, p_actor_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_game public.games%rowtype;
  v_player uuid;
  v_opponent uuid;
  v_seen timestamptz;
  v_away boolean;
  v_kind text;
  v_claim integer;
  v_notified integer := 0;
begin
  select * into v_game from public.games where id = p_game_id;
  if not found or v_game.status <> 'finished' then
    return jsonb_build_object('notified', 0);
  end if;
  if p_actor_id is distinct from v_game.white_player_id
     and p_actor_id is distinct from v_game.black_player_id then
    return jsonb_build_object('notified', 0);
  end if;
  if v_game.ended_at is not null and v_now - v_game.ended_at > interval '10 minutes' then
    return jsonb_build_object('notified', 0);
  end if;

  v_opponent := case
    when p_actor_id = v_game.white_player_id then v_game.black_player_id
    else v_game.white_player_id
  end;
  if v_opponent is null then
    return jsonb_build_object('notified', 0);
  end if;

  foreach v_player in array array[p_actor_id, v_opponent] loop
    insert into public.game_notification_claims (game_id, user_id, event, created_at)
    values (p_game_id, v_player, 'end', v_now)
    on conflict (game_id, user_id, event) do nothing;
    get diagnostics v_claim = row_count;
    if v_claim = 0 then
      continue;
    end if;
    if v_player = p_actor_id then
      continue;
    end if;

    select last_seen_at, away into v_seen, v_away
      from public.game_presence
     where game_id = p_game_id and user_id = v_player;
    v_kind := case
      when v_game.termination in ('resignation', 'abandoned') then 'opponent_left'
      else 'game_finished'
    end;
    insert into public.notifications (user_id, kind, actor_id, game_id, dedupe_key, metadata, created_at)
    values (
      v_player, v_kind, p_actor_id, p_game_id,
      'game:' || p_game_id || ':end:' || v_player,
      jsonb_build_object('termination', v_game.termination, 'result', v_game.result),
      v_now
    )
    on conflict (dedupe_key) do nothing;
    if v_seen is not null and v_now - v_seen <= interval '30 seconds' and not coalesce(v_away, false) then
      -- The player was watching the game end: keep the record, but already read.
      update public.notifications set read_at = v_now
       where user_id = v_player and dedupe_key = 'game:' || p_game_id || ':end:' || v_player;
    else
      v_notified := v_notified + 1;
    end if;
  end loop;

  return jsonb_build_object('notified', v_notified);
end;
$$;

create or replace function public.vanta_my_games(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz;
  v_live jsonb;
begin
  perform public.vanta_sweep_game_invites();
  v_now := clock_timestamp();

  select coalesce(jsonb_agg(entry.item order by entry.updated_at desc), '[]'::jsonb)
    into v_live
    from (
      select g.updated_at,
             jsonb_build_object(
               'id', g.id,
               'status', g.status,
               'isPublic', g.is_public,
               'createdAt', g.created_at,
               'startedAt', g.started_at,
               'updatedAt', g.updated_at,
               'myColor', case when g.white_player_id = p_user_id then 'w' else 'b' end,
               'turn', g.turn,
               'ply', g.ply,
               'fen', g.fen,
               'initialMs', g.initial_ms,
               'incrementMs', g.increment_ms,
               'whiteMs', greatest(0, g.white_ms - case
                 when g.status = 'active' and g.initial_ms > 0 and g.clock_running_color = 'w'
                      and g.clock_started_at is not null
                 then floor(extract(epoch from (v_now - g.clock_started_at)) * 1000)::integer
                 else 0 end),
               'blackMs', greatest(0, g.black_ms - case
                 when g.status = 'active' and g.initial_ms > 0 and g.clock_running_color = 'b'
                      and g.clock_started_at is not null
                 then floor(extract(epoch from (v_now - g.clock_started_at)) * 1000)::integer
                 else 0 end),
               'clockRunningColor', g.clock_running_color,
               'opponent', public.vanta_profile_public(case
                 when g.white_player_id = p_user_id then g.black_player_id else g.white_player_id end),
               'opponentPresence', case
                 when (case when g.white_player_id = p_user_id then g.black_player_id else g.white_player_id end) is null
                   then null
                 else public.vanta_presence_status(
                   coalesce(up.last_seen_at, gp.last_seen_at),
                   coalesce(up.away, gp.away, false),
                   v_now
                 ) end,
               'opponentAway', coalesce(gp.away, false),
               'opponentLastSeenAt', coalesce(gp.last_seen_at, up.last_seen_at),
               'lastMove', case when lm.ply is not null then jsonb_build_object(
                 'ply', lm.ply, 'san', lm.san, 'from', lm.from_square, 'to', lm.to_square,
                 'actorId', lm.actor_id, 'createdAt', lm.created_at
               ) end
             ) as item
        from public.games g
        left join public.user_presence up on up.user_id = case
          when g.white_player_id = p_user_id then g.black_player_id else g.white_player_id end
        left join public.game_presence gp on gp.game_id = g.id and gp.user_id = case
          when g.white_player_id = p_user_id then g.black_player_id else g.white_player_id end
        left join lateral (
          select m.ply, m.san, m.from_square, m.to_square, m.actor_id, m.created_at
            from public.game_moves m
           where m.game_id = g.id
           order by m.ply desc
           limit 1
        ) lm on true
       where (g.white_player_id = p_user_id or g.black_player_id = p_user_id)
         and g.status in ('waiting', 'active')
    ) entry;

  return jsonb_build_object(
    'live', v_live,
    'serverNowMs', floor(extract(epoch from v_now) * 1000)::bigint
  );
end;
$$;

create or replace function public.vanta_notifications_list(p_user_id uuid, p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 100));
  v_items jsonb;
  v_unread integer;
begin
  select coalesce(jsonb_agg(entry.item order by entry.created_at desc, entry.id desc), '[]'::jsonb)
    into v_items
    from (
      select n.created_at, n.id,
             jsonb_build_object(
               'id', n.id,
               'kind', n.kind,
               'createdAt', n.created_at,
               'readAt', n.read_at,
               'actor', public.vanta_profile_public(n.actor_id),
               'gameId', n.game_id,
               'inviteId', n.invite_id,
               'friendRequestId', n.friend_request_id,
               'metadata', n.metadata
             ) as item
        from public.notifications n
       where n.user_id = p_user_id
       order by n.created_at desc, n.id desc
       limit v_limit
    ) entry;

  select count(*) into v_unread
    from public.notifications
   where user_id = p_user_id and read_at is null;

  return jsonb_build_object(
    'notifications', v_items,
    'unread', v_unread,
    'serverNowMs', floor(extract(epoch from v_now) * 1000)::bigint
  );
end;
$$;

create or replace function public.vanta_notifications_mark_read(
  p_user_id uuid,
  p_ids uuid[] default null,
  p_all boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_updated integer := 0;
  v_unread integer;
begin
  if coalesce(p_all, false) then
    update public.notifications
       set read_at = v_now
     where user_id = p_user_id and read_at is null;
    get diagnostics v_updated = row_count;
  elsif p_ids is not null and array_length(p_ids, 1) > 0 then
    update public.notifications
       set read_at = v_now
     where user_id = p_user_id
       and read_at is null
       and id = any(p_ids);
    get diagnostics v_updated = row_count;
  end if;

  select count(*) into v_unread
    from public.notifications
   where user_id = p_user_id and read_at is null;

  return jsonb_build_object('updated', v_updated, 'unread', v_unread);
end;
$$;

create or replace function public.vanta_presence_ping(p_user_id uuid, p_away boolean default false)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.profiles where id = p_user_id) then
    return false;
  end if;
  insert into public.user_presence (user_id, last_seen_at, away)
  values (p_user_id, clock_timestamp(), coalesce(p_away, false))
  on conflict (user_id) do update
    set last_seen_at = excluded.last_seen_at,
        away = excluded.away;
  return true;
end;
$$;

create or replace function public.vanta_mark_absent(p_game_id uuid, p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
begin
  if not exists (
    select 1 from public.games
     where id = p_game_id
       and (white_player_id = p_user_id or black_player_id = p_user_id)
  ) then
    return false;
  end if;

  insert into public.game_presence (game_id, user_id, last_seen_at, away)
  values (p_game_id, p_user_id, v_now, true)
  on conflict (game_id, user_id) do update
    set last_seen_at = excluded.last_seen_at, away = true;
  return true;
end;
$$;

-- Invite resolution on existing game transitions: cancelling a waiting room or
-- joining an invite-created room by its code must close the pending invite so
-- both participants see a consistent state (and the recipient loses nothing).
create or replace function public.vanta_cancel_waiting(p_game_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_game public.games%rowtype;
  v_invite public.game_invites%rowtype;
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

  for v_invite in
    select * from public.game_invites
     where game_id = p_game_id and status = 'pending'
     for update
  loop
    update public.game_invites set status = 'cancelled', responded_at = v_now where id = v_invite.id;
    update public.notifications set read_at = coalesce(read_at, v_now)
     where user_id = v_invite.recipient_id
       and dedupe_key = 'invite:' || v_invite.id || ':received';
    insert into public.notifications (user_id, kind, actor_id, game_id, invite_id, dedupe_key, metadata, created_at)
    values (v_invite.recipient_id, 'game_cancelled', p_user_id, p_game_id, v_invite.id,
            'invite:' || v_invite.id || ':cancelled',
            jsonb_build_object('reason', 'cancelled'), v_now)
    on conflict (dedupe_key) do nothing;
  end loop;

  return jsonb_build_object('ok', true, 'status', 'cancelled');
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
  v_invite public.game_invites%rowtype;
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

  for v_invite in
    select * from public.game_invites
     where game_id = v_game.id and status = 'pending' and recipient_id = p_user_id
     for update
  loop
    update public.game_invites set status = 'accepted', responded_at = v_now where id = v_invite.id;
    update public.notifications set read_at = coalesce(read_at, v_now)
     where user_id = p_user_id and dedupe_key = 'invite:' || v_invite.id || ':received';
    insert into public.notifications (user_id, kind, actor_id, game_id, invite_id, dedupe_key, created_at)
    values (v_invite.sender_id, 'invite_accepted', p_user_id, v_game.id, v_invite.id,
            'invite:' || v_invite.id || ':accepted', v_now)
    on conflict (dedupe_key) do nothing;
  end loop;

  return jsonb_build_object('ok', true, 'game_id', v_game.id, 'status', 'active');
end;
$$;

revoke all on function public.vanta_cancel_waiting(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_cancel_waiting(uuid, uuid) to service_role;
revoke all on function public.vanta_join_game(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.vanta_join_game(uuid, uuid, text, boolean) to service_role;

-- RLS is the browser-facing boundary: browser roles can only read their own
-- social rows; all writes arrive through the service-role Edge Function.
alter table public.friendships enable row level security;
alter table public.friend_requests enable row level security;
alter table public.game_invites enable row level security;
alter table public.notifications enable row level security;
alter table public.user_presence enable row level security;
alter table public.game_notification_claims enable row level security;

revoke all on table public.friendships, public.friend_requests, public.game_invites,
  public.notifications, public.user_presence, public.game_notification_claims
  from anon, authenticated;
grant select on table public.friendships, public.friend_requests, public.game_invites,
  public.notifications, public.user_presence to authenticated;
grant all on table public.friendships, public.friend_requests, public.game_invites,
  public.notifications, public.user_presence, public.game_notification_claims to service_role;

create policy friendships_read_own
  on public.friendships for select to authenticated
  using (user_low = auth.uid() or user_high = auth.uid());
create policy friend_requests_read_own
  on public.friend_requests for select to authenticated
  using (requester_id = auth.uid() or recipient_id = auth.uid());
create policy game_invites_read_own
  on public.game_invites for select to authenticated
  using (sender_id = auth.uid() or recipient_id = auth.uid());
create policy notifications_read_own
  on public.notifications for select to authenticated
  using (user_id = auth.uid());
create policy user_presence_read_self_or_friends
  on public.user_presence for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.friendships f
       where f.user_low = least(auth.uid(), user_presence.user_id)
         and f.user_high = greatest(auth.uid(), user_presence.user_id)
    )
  );

revoke all on function public.vanta_valid_time_control(integer, integer) from public, anon, authenticated;
grant execute on function public.vanta_valid_time_control(integer, integer) to service_role;
revoke all on function public.vanta_presence_status(timestamptz, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.vanta_presence_status(timestamptz, boolean, timestamptz) to service_role;
revoke all on function public.vanta_profile_public(uuid) from public, anon, authenticated;
grant execute on function public.vanta_profile_public(uuid) to service_role;
revoke all on function public.vanta_search_users(uuid, text) from public, anon, authenticated;
grant execute on function public.vanta_search_users(uuid, text) to service_role;
revoke all on function public.vanta_friend_request_send(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_friend_request_send(uuid, uuid) to service_role;
revoke all on function public.vanta_friend_request_respond(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.vanta_friend_request_respond(uuid, uuid, text) to service_role;
revoke all on function public.vanta_friend_request_cancel(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_friend_request_cancel(uuid, uuid) to service_role;
revoke all on function public.vanta_friend_remove(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_friend_remove(uuid, uuid) to service_role;
revoke all on function public.vanta_sweep_game_invites() from public, anon, authenticated;
grant execute on function public.vanta_sweep_game_invites() to service_role;
revoke all on function public.vanta_social_state(uuid) from public, anon, authenticated;
grant execute on function public.vanta_social_state(uuid) to service_role;
revoke all on function public.vanta_game_invite_create(uuid, uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function public.vanta_game_invite_create(uuid, uuid, integer, integer, text) to service_role;
revoke all on function public.vanta_game_invite_respond(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.vanta_game_invite_respond(uuid, uuid, text) to service_role;
revoke all on function public.vanta_game_invite_cancel(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_game_invite_cancel(uuid, uuid) to service_role;
revoke all on function public.vanta_notify_move(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.vanta_notify_move(uuid, uuid, integer, text) to service_role;
revoke all on function public.vanta_notify_game_end(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_notify_game_end(uuid, uuid) to service_role;
revoke all on function public.vanta_my_games(uuid) from public, anon, authenticated;
grant execute on function public.vanta_my_games(uuid) to service_role;
revoke all on function public.vanta_notifications_list(uuid, integer) from public, anon, authenticated;
grant execute on function public.vanta_notifications_list(uuid, integer) to service_role;
revoke all on function public.vanta_notifications_mark_read(uuid, uuid[], boolean) from public, anon, authenticated;
grant execute on function public.vanta_notifications_mark_read(uuid, uuid[], boolean) to service_role;
revoke all on function public.vanta_presence_ping(uuid, boolean) from public, anon, authenticated;
grant execute on function public.vanta_presence_ping(uuid, boolean) to service_role;
revoke all on function public.vanta_mark_absent(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_mark_absent(uuid, uuid) to service_role;

-- Social tables use Postgres Changes, guarded by their RLS read policies.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
      execute 'alter publication supabase_realtime add table public.notifications';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'friendships') then
      execute 'alter publication supabase_realtime add table public.friendships';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'friend_requests') then
      execute 'alter publication supabase_realtime add table public.friend_requests';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'game_invites') then
      execute 'alter publication supabase_realtime add table public.game_invites';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_presence') then
      execute 'alter publication supabase_realtime add table public.user_presence';
    end if;
  end if;
end $$;
