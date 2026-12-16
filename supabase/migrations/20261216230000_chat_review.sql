-- VANTA CHESS chat layer (Global chat, per-game chat and friend DMs).
--
-- Design goals
-- ------------
-- * Three strictly separated conversation kinds share one schema:
--     - `global`: public room available to every authenticated profile;
--     - `game`  : exactly the two players of a public.games row;
--     - `dm`    : exactly two profiles that are CURRENT friends.
--   Channels, access rules, history and read state are never mixed: every
--   query below resolves the conversation (and its kind) on the server before
--   checking authorization.
-- * Browser roles only SELECT rows allowed by RLS (used by Realtime Postgres
--   Changes). Every write goes through the `vanta_chat_*` SECURITY DEFINER
--   functions, which are executable by `service_role` only and are called by
--   the `vanta-online` Edge Function after it resolves the caller identity
--   from the JWT. The client never supplies the sender id.
-- * Realtime for the game itself (games/game_moves/game_presence) is not
--   touched: chat subscribes to separate channels on `public.messages`.
-- * Additive and reversible: this migration only creates new tables/functions,
--   adds one nullable column to `public.notifications` and relaxes its kind
--   check so dm/mention notifications can be stored. No existing row, policy,
--   function or grant is removed or rewritten.
--
-- Moderation / retention policy (enforced here and in the Edge Function)
-- ---------------------------------------------------------------------
-- * Size: 1..1000 characters, control characters (except newline/tab) refused.
-- * Duplicates: an idempotency `client_id` per sender+conversation and an
--   identical-body window (30 s) return the original message instead of
--   creating another row. The global room also enforces a minimum 1.2 s gap
--   between two messages of the same author; the Edge Function applies
--   per-user rate limits before reaching the database.
-- * Restrictions: `chat_restrictions.muted_until` (set by the service role /
--   operator) blocks sending without deleting data.
-- * Blocks: `user_blocks` stops DMs in BOTH directions between blocker and
--   blocked, and hides the blocked author's global messages from the blocker
--   (both in vanta_chat_messages and in the messages RLS policy).
-- * Deletion: only the author can soft-delete their own message (body is
--   cleared immediately, a tombstone timestamp remains). Nobody can delete
--   somebody else's message. There is no hard-delete endpoint for users.
-- * Editing: only the author, only a non-deleted message, within 24 h of
--   sending; `edited_at` marks the message.
-- * Reports: `chat_reports` stores one report per reporter+message for the
--   operator (service role / dashboard). Reports never auto-delete messages.
-- * Retention: messages live with their conversation. Deleting a game
--   cascades its game chat; deleting a profile cascades its messages. A DM
--   conversation keeps its history but becomes inaccessible (and disappears
--   from the list) when the friendship ends; it becomes available again if
--   the same two profiles become friends again.
-- * Game chat stays readable by its two participants after the game ends.

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('global', 'dm', 'game')),
  game_id uuid references public.games(id) on delete cascade,
  user_low uuid references public.profiles(id) on delete cascade,
  user_high uuid references public.profiles(id) on delete cascade,
  title text,
  created_at timestamptz not null default now(),
  constraint conversations_shape check (
    (kind = 'global' and game_id is null and user_low is null and user_high is null)
    or (kind = 'game' and game_id is not null and user_low is null and user_high is null)
    or (kind = 'dm' and game_id is null and user_low is not null and user_high is not null and user_low < user_high)
  )
);
create unique index conversations_global_idx on public.conversations ((kind)) where kind = 'global';
create unique index conversations_game_idx on public.conversations (game_id) where kind = 'game';
create unique index conversations_dm_pair_idx on public.conversations (user_low, user_high) where kind = 'dm';
create index conversations_dm_low_idx on public.conversations (user_low) where kind = 'dm';
create index conversations_dm_high_idx on public.conversations (user_high) where kind = 'dm';

insert into public.conversations (kind, title)
select 'global', 'Chat global'
where not exists (select 1 from public.conversations where kind = 'global');

create table public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index conversation_members_user_idx on public.conversation_members (user_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null default '',
  client_id uuid,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  reply_to_id uuid references public.messages(id) on delete set null,
  constraint messages_body_check check (
    char_length(body) <= 1000 and (deleted_at is not null or char_length(body) >= 1)
  )
);
create unique index messages_client_idx
  on public.messages (conversation_id, sender_id, client_id)
  where client_id is not null;
create index messages_conversation_created_idx
  on public.messages (conversation_id, created_at desc, id desc);
create index messages_sender_created_idx on public.messages (sender_id, created_at desc);

create table public.conversation_reads (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  last_read_message_id uuid references public.messages(id) on delete set null,
  primary key (conversation_id, user_id)
);
create index conversation_reads_user_idx on public.conversation_reads (user_id);

create table public.user_blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint user_blocks_distinct check (blocker_id <> blocked_id)
);
create index user_blocks_blocked_idx on public.user_blocks (blocked_id);

create table public.chat_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  message_id uuid not null references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  reason text not null check (reason in ('spam', 'abuse', 'harassment', 'other')),
  detail text,
  status text not null default 'open' check (status in ('open', 'reviewed', 'dismissed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  constraint chat_reports_detail_check check (detail is null or char_length(detail) <= 300)
);
create unique index chat_reports_reporter_message_idx on public.chat_reports (reporter_id, message_id);
create index chat_reports_status_idx on public.chat_reports (status, created_at desc);

create table public.chat_restrictions (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  muted_until timestamptz,
  reason text,
  updated_at timestamptz not null default now()
);

-- Notifications learn two new kinds. `conversation_id` is nullable so every
-- existing row and every existing notification kind keeps working unchanged.
alter table public.notifications add column if not exists conversation_id uuid references public.conversations(id) on delete cascade;
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'friend_request_received', 'friend_request_accepted',
  'invite_received', 'invite_accepted', 'invite_declined', 'invite_expired',
  'opponent_moved', 'opponent_left', 'game_finished', 'game_cancelled',
  'dm_message', 'mention_received'
));

create or replace function public.vanta_are_friends(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_a is not null and p_b is not null and p_a <> p_b
     and exists (
       select 1 from public.friendships f
        where f.user_low = least(p_a, p_b) and f.user_high = greatest(p_a, p_b)
     );
$$;

create or replace function public.vanta_chat_message_json(m public.messages)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', m.id,
    'conversationId', m.conversation_id,
    'sender', public.vanta_profile_public(m.sender_id),
    'body', case when m.deleted_at is null then m.body else null end,
    'createdAt', m.created_at,
    'editedAt', m.edited_at,
    'deletedAt', m.deleted_at,
    'clientId', m.client_id,
    'replyTo', case when m.reply_to_id is null then null else (
      select jsonb_build_object(
        'id', r.id,
        'senderId', r.sender_id,
        'senderName', p.display_name,
        'body', case when r.deleted_at is null then left(r.body, 240) else null end,
        'deletedAt', r.deleted_at
      )
      from public.messages r
      left join public.profiles p on p.id = r.sender_id
      where r.id = m.reply_to_id
    ) end
  );
$$;

-- Ensures (and returns) the DM conversation of two confirmed friends.
create or replace function public.vanta_chat_open_dm(p_user_id uuid, p_peer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_low uuid;
  v_high uuid;
  v_conversation uuid;
begin
  if p_peer_id is null or p_user_id is null or p_peer_id = p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if not exists (select 1 from public.profiles where id = p_peer_id) then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if not public.vanta_are_friends(p_user_id, p_peer_id) then
    return jsonb_build_object('ok', false, 'reason', 'not-friends');
  end if;
  v_low := least(p_user_id, p_peer_id);
  v_high := greatest(p_user_id, p_peer_id);
  insert into public.conversations (kind, user_low, user_high)
  values ('dm', v_low, v_high)
  on conflict (user_low, user_high) where kind = 'dm' do nothing;
  select id into v_conversation
    from public.conversations
   where kind = 'dm' and user_low = v_low and user_high = v_high;
  insert into public.conversation_members (conversation_id, user_id)
  values (v_conversation, p_user_id), (v_conversation, p_peer_id)
  on conflict (conversation_id, user_id) do nothing;
  return jsonb_build_object('ok', true, 'conversation_id', v_conversation);
end;
$$;

create or replace function public.vanta_chat_send(
  p_user_id uuid,
  p_conversation_id uuid,
  p_body text,
  p_client_id uuid default null,
  p_reply_to uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_body text;
  v_conv public.conversations%rowtype;
  v_peer uuid;
  v_recipient uuid;
  v_existing public.messages%rowtype;
  v_message public.messages%rowtype;
  v_reply uuid;
  v_mention uuid;
  v_username text;
  v_min_gap interval;
begin
  v_body := replace(replace(coalesce(p_body, ''), E'\r\n', E'\n'), E'\r', E'\n');
  v_body := btrim(v_body);
  if char_length(v_body) < 1 or char_length(v_body) > 1000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-message');
  end if;
  if replace(replace(v_body, E'\n', ''), E'\t', '') ~ '[[:cntrl:]]' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-message');
  end if;

  select * into v_conv from public.conversations where id = p_conversation_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  if exists (
    select 1 from public.chat_restrictions r
     where r.user_id = p_user_id and r.muted_until is not null and r.muted_until > v_now
  ) then
    return jsonb_build_object('ok', false, 'reason', 'restricted');
  end if;

  if v_conv.kind = 'dm' then
    if p_user_id not in (v_conv.user_low, v_conv.user_high) then
      return jsonb_build_object('ok', false, 'reason', 'forbidden');
    end if;
    v_peer := case when v_conv.user_low = p_user_id then v_conv.user_high else v_conv.user_low end;
    v_recipient := v_peer;
    if not public.vanta_are_friends(p_user_id, v_peer) then
      return jsonb_build_object('ok', false, 'reason', 'not-friends');
    end if;
    if exists (
      select 1 from public.user_blocks b
       where (b.blocker_id = p_user_id and b.blocked_id = v_peer)
          or (b.blocker_id = v_peer and b.blocked_id = p_user_id)
    ) then
      return jsonb_build_object('ok', false, 'reason', 'blocked');
    end if;
    v_min_gap := interval '250 milliseconds';
  elsif v_conv.kind = 'game' then
    if not exists (
      select 1 from public.games g
       where g.id = v_conv.game_id
         and p_user_id in (g.white_player_id, g.black_player_id)
    ) then
      return jsonb_build_object('ok', false, 'reason', 'forbidden');
    end if;
    v_min_gap := interval '250 milliseconds';
  else
    v_min_gap := interval '1200 milliseconds';
  end if;

  -- Idempotent retry of the same client message id.
  if p_client_id is not null then
    select * into v_existing from public.messages
     where conversation_id = v_conv.id and sender_id = p_user_id and client_id = p_client_id;
    if found then
      return jsonb_build_object(
        'ok', true,
        'duplicate', true,
        'message', public.vanta_chat_message_json(v_existing)
      );
    end if;
  end if;

  -- Same author repeating the exact same text in the same conversation.
  select * into v_existing from public.messages
   where conversation_id = v_conv.id
     and sender_id = p_user_id
     and deleted_at is null
     and body = v_body
     and created_at > v_now - interval '30 seconds'
   order by created_at desc
   limit 1;
  if found then
    return jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'message', public.vanta_chat_message_json(v_existing)
    );
  end if;

  -- Anti-automation: minimum gap between consecutive messages of one author.
  if exists (
    select 1 from public.messages m
     where m.conversation_id = v_conv.id
       and m.sender_id = p_user_id
       and m.created_at > v_now - v_min_gap
  ) then
    return jsonb_build_object('ok', false, 'reason', 'too-fast');
  end if;

  if p_reply_to is not null then
    select id into v_reply from public.messages
     where id = p_reply_to and conversation_id = v_conv.id;
  end if;

  insert into public.messages (conversation_id, sender_id, body, client_id, reply_to_id, created_at)
  values (v_conv.id, p_user_id, v_body, p_client_id, v_reply, v_now)
  returning * into v_message;

  insert into public.conversation_reads (conversation_id, user_id, last_read_at, last_read_message_id)
  values (v_conv.id, p_user_id, v_now, v_message.id)
  on conflict (conversation_id, user_id) do update
    set last_read_at = excluded.last_read_at,
        last_read_message_id = excluded.last_read_message_id;

  if v_conv.kind = 'dm' then
    insert into public.notifications (user_id, kind, actor_id, conversation_id, dedupe_key, metadata, created_at, read_at)
    values (
      v_recipient, 'dm_message', p_user_id, v_conv.id,
      'dm:' || v_conv.id || ':' || v_recipient,
      jsonb_build_object('conversationId', v_conv.id, 'peerId', p_user_id, 'preview', left(v_body, 140)),
      v_now, null
    )
    on conflict (dedupe_key) do update
      set actor_id = excluded.actor_id,
          conversation_id = excluded.conversation_id,
          metadata = excluded.metadata,
          created_at = excluded.created_at,
          read_at = null;
  elsif v_conv.kind = 'global' then
    for v_username in
      select distinct lower(rm.m[1])
        from regexp_matches(v_body, '@([A-Za-z0-9_]{3,20})', 'g') as rm(m)
    loop
      select id into v_mention
        from public.profiles
       where username_normalized = v_username and id <> p_user_id;
      if v_mention is not null then
        insert into public.notifications (user_id, kind, actor_id, conversation_id, dedupe_key, metadata, created_at)
        values (
          v_mention, 'mention_received', p_user_id, v_conv.id,
          'mention:' || v_message.id || ':' || v_mention,
          jsonb_build_object('conversationId', v_conv.id, 'preview', left(v_body, 140)),
          v_now
        )
        on conflict (dedupe_key) do nothing;
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'message', public.vanta_chat_message_json(v_message)
  );
end;
$$;

-- Paginated history + unread counter. Resolves and authorizes the conversation
-- on the server: `global` is public, `game` requires being one of the two
-- players, `dm` requires being one of the two members and still being friends.
create or replace function public.vanta_chat_messages(
  p_user_id uuid,
  p_kind text default null,
  p_conversation_id uuid default null,
  p_peer_id uuid default null,
  p_game_id uuid default null,
  p_before timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 40
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_conv public.conversations%rowtype;
  v_limit integer := greatest(10, least(coalesce(p_limit, 40), 80));
  v_ids uuid[];
  v_count integer;
  v_messages jsonb;
  v_last_read timestamptz;
  v_unread integer;
  v_peer uuid;
  v_peer_json jsonb;
  v_has_more boolean;
begin
  if p_conversation_id is not null then
    select * into v_conv from public.conversations where id = p_conversation_id;
  elsif p_kind = 'global' then
    select * into v_conv from public.conversations where kind = 'global' limit 1;
  elsif p_kind = 'game' then
    if p_game_id is null or not exists (
      select 1 from public.games g
       where g.id = p_game_id and p_user_id in (g.white_player_id, g.black_player_id)
    ) then
      return jsonb_build_object('ok', false, 'reason', 'forbidden');
    end if;
    insert into public.conversations (kind, game_id)
    select 'game', p_game_id
     where not exists (select 1 from public.conversations where kind = 'game' and game_id = p_game_id);
    select * into v_conv from public.conversations where kind = 'game' and game_id = p_game_id;
  elsif p_kind = 'dm' then
    if p_peer_id is null or p_peer_id = p_user_id then
      return jsonb_build_object('ok', false, 'reason', 'invalid');
    end if;
    if not public.vanta_are_friends(p_user_id, p_peer_id) then
      return jsonb_build_object('ok', false, 'reason', 'not-friends');
    end if;
    -- Opening a thread with a friend resolves (or creates) its conversation so
    -- an empty conversation can be read before the first message is sent.
    perform public.vanta_chat_open_dm(p_user_id, p_peer_id);
    select * into v_conv from public.conversations
     where kind = 'dm'
       and user_low = least(p_user_id, p_peer_id)
       and user_high = greatest(p_user_id, p_peer_id);
  end if;

  if v_conv.id is null then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;

  if v_conv.kind = 'dm' then
    if p_user_id not in (v_conv.user_low, v_conv.user_high) then
      return jsonb_build_object('ok', false, 'reason', 'forbidden');
    end if;
    v_peer := case when v_conv.user_low = p_user_id then v_conv.user_high else v_conv.user_low end;
    if not public.vanta_are_friends(p_user_id, v_peer) then
      return jsonb_build_object('ok', false, 'reason', 'not-friends');
    end if;
    v_peer_json := public.vanta_profile_public(v_peer);
  elsif v_conv.kind = 'game' then
    if not exists (
      select 1 from public.games g
       where g.id = v_conv.game_id
         and p_user_id in (g.white_player_id, g.black_player_id)
    ) then
      return jsonb_build_object('ok', false, 'reason', 'forbidden');
    end if;
  end if;

  select coalesce(array_agg(ids.id order by ids.created_at asc, ids.id asc), '{}'::uuid[])
    into v_ids
    from (
      select m.id, m.created_at
        from public.messages m
       where m.conversation_id = v_conv.id
         and (
           p_before is null
           or (m.created_at, m.id) < (p_before, coalesce(p_before_id, '00000000-0000-0000-0000-000000000000'::uuid))
         )
         and (
           v_conv.kind <> 'global'
           or not exists (
             select 1 from public.user_blocks b
              where b.blocker_id = p_user_id and b.blocked_id = m.sender_id
           )
         )
       order by m.created_at desc, m.id desc
       limit v_limit + 1
    ) ids;

  v_count := coalesce(array_length(v_ids, 1), 0);
  v_has_more := v_count > v_limit;
  if v_has_more then
    v_ids := v_ids[2:v_count];
  end if;

  if coalesce(array_length(v_ids, 1), 0) = 0 then
    v_messages := '[]'::jsonb;
  else
    select coalesce(jsonb_agg(public.vanta_chat_message_json(m) order by m.created_at asc, m.id asc), '[]'::jsonb)
      into v_messages
      from public.messages m
     where m.id = any(v_ids);
  end if;

  select last_read_at into v_last_read
    from public.conversation_reads
   where conversation_id = v_conv.id and user_id = p_user_id;

  select count(*) into v_unread
    from public.messages m
   where m.conversation_id = v_conv.id
     and m.sender_id <> p_user_id
     and m.deleted_at is null
     and m.created_at > coalesce(v_last_read, '-infinity'::timestamptz)
     and (
       v_conv.kind <> 'global'
       or not exists (
         select 1 from public.user_blocks b
          where b.blocker_id = p_user_id and b.blocked_id = m.sender_id
       )
     );

  return jsonb_build_object(
    'ok', true,
    'conversation', jsonb_build_object(
      'id', v_conv.id,
      'kind', v_conv.kind,
      'title', v_conv.title,
      'gameId', v_conv.game_id,
      'peer', v_peer_json
    ),
    'messages', v_messages,
    'hasMore', v_has_more,
    'unread', v_unread,
    'lastReadAt', v_last_read,
    'serverNowMs', floor(extract(epoch from v_now) * 1000)::bigint
  );
end;
$$;

create or replace function public.vanta_chat_mark_read(
  p_user_id uuid,
  p_conversation_id uuid,
  p_message_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_conv public.conversations%rowtype;
  v_at timestamptz := v_now;
  v_message uuid;
  v_unread integer;
begin
  select * into v_conv from public.conversations where id = p_conversation_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if v_conv.kind = 'dm' then
    if p_user_id not in (v_conv.user_low, v_conv.user_high) then
      return jsonb_build_object('ok', false, 'reason', 'forbidden');
    end if;
  elsif v_conv.kind = 'game' then
    if not exists (
      select 1 from public.games g
       where g.id = v_conv.game_id and p_user_id in (g.white_player_id, g.black_player_id)
    ) then
      return jsonb_build_object('ok', false, 'reason', 'forbidden');
    end if;
  end if;

  if p_message_id is not null then
    select m.id, m.created_at into v_message, v_at
      from public.messages m
     where m.id = p_message_id and m.conversation_id = v_conv.id;
    if v_message is null then
      v_at := v_now;
    end if;
  end if;

  insert into public.conversation_reads (conversation_id, user_id, last_read_at, last_read_message_id)
  values (v_conv.id, p_user_id, v_at, v_message)
  on conflict (conversation_id, user_id) do update
    set last_read_at = greatest(public.conversation_reads.last_read_at, excluded.last_read_at),
        last_read_message_id = coalesce(excluded.last_read_message_id, public.conversation_reads.last_read_message_id);

  update public.notifications n
     set read_at = coalesce(n.read_at, v_now)
   where n.user_id = p_user_id
     and n.read_at is null
     and n.conversation_id = v_conv.id;

  select r.last_read_at into v_at
    from public.conversation_reads r
   where r.conversation_id = v_conv.id and r.user_id = p_user_id;

  select count(*) into v_unread
    from public.messages m
   where m.conversation_id = v_conv.id
     and m.sender_id <> p_user_id
     and m.deleted_at is null
     and m.created_at > coalesce(v_at, v_now);

  return jsonb_build_object('ok', true, 'unread', v_unread, 'lastReadAt', v_at);
end;
$$;

create or replace function public.vanta_chat_delete_message(p_user_id uuid, p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_message public.messages%rowtype;
begin
  select * into v_message from public.messages where id = p_message_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if v_message.sender_id <> p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  if v_message.deleted_at is not null then
    return jsonb_build_object('ok', true, 'message', public.vanta_chat_message_json(v_message));
  end if;
  update public.messages
     set body = '', deleted_at = v_now
   where id = v_message.id
  returning * into v_message;
  return jsonb_build_object('ok', true, 'message', public.vanta_chat_message_json(v_message));
end;
$$;

create or replace function public.vanta_chat_edit_message(p_user_id uuid, p_message_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_body text;
  v_message public.messages%rowtype;
begin
  v_body := replace(replace(coalesce(p_body, ''), E'\r\n', E'\n'), E'\r', E'\n');
  v_body := btrim(v_body);
  if char_length(v_body) < 1 or char_length(v_body) > 1000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid-message');
  end if;
  if replace(replace(v_body, E'\n', ''), E'\t', '') ~ '[[:cntrl:]]' then
    return jsonb_build_object('ok', false, 'reason', 'invalid-message');
  end if;
  select * into v_message from public.messages where id = p_message_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if v_message.sender_id <> p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  if v_message.deleted_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'deleted');
  end if;
  if v_message.created_at <= v_now - interval '24 hours' then
    return jsonb_build_object('ok', false, 'reason', 'too-old');
  end if;
  if v_message.body = v_body then
    return jsonb_build_object('ok', true, 'message', public.vanta_chat_message_json(v_message));
  end if;
  update public.messages
     set body = v_body, edited_at = v_now
   where id = v_message.id
  returning * into v_message;
  return jsonb_build_object('ok', true, 'message', public.vanta_chat_message_json(v_message));
end;
$$;

create or replace function public.vanta_chat_report_message(
  p_user_id uuid,
  p_message_id uuid,
  p_reason text,
  p_detail text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_message public.messages%rowtype;
  v_conv public.conversations%rowtype;
  v_detail text;
  v_report uuid;
begin
  if p_reason is null or p_reason not in ('spam', 'abuse', 'harassment', 'other') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-reason');
  end if;
  v_detail := nullif(btrim(replace(replace(coalesce(p_detail, ''), E'\r\n', E'\n'), E'\r', E'\n')), '');
  if v_detail is not null and (char_length(v_detail) > 300 or v_detail ~ '[[:cntrl:]]') then
    return jsonb_build_object('ok', false, 'reason', 'invalid-detail');
  end if;
  select * into v_message from public.messages where id = p_message_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if v_message.sender_id = p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'own-message');
  end if;
  select * into v_conv from public.conversations where id = v_message.conversation_id;
  if v_conv.kind = 'dm' then
    if p_user_id not in (v_conv.user_low, v_conv.user_high) then
      return jsonb_build_object('ok', false, 'reason', 'forbidden');
    end if;
    if not public.vanta_are_friends(v_conv.user_low, v_conv.user_high) then
      return jsonb_build_object('ok', false, 'reason', 'not-friends');
    end if;
  elsif v_conv.kind = 'game' then
    if not exists (
      select 1 from public.games g
       where g.id = v_conv.game_id and p_user_id in (g.white_player_id, g.black_player_id)
    ) then
      return jsonb_build_object('ok', false, 'reason', 'forbidden');
    end if;
  end if;

  insert into public.chat_reports (reporter_id, message_id, conversation_id, reason, detail, created_at)
  values (p_user_id, v_message.id, v_conv.id, p_reason, v_detail, v_now)
  on conflict (reporter_id, message_id) do nothing;
  select id into v_report from public.chat_reports where reporter_id = p_user_id and message_id = v_message.id;
  return jsonb_build_object('ok', true, 'report_id', v_report);
end;
$$;

create or replace function public.vanta_chat_set_block(p_user_id uuid, p_target_id uuid, p_blocked boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_target_id is null or p_user_id is null or p_target_id = p_user_id then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if not exists (select 1 from public.profiles where id = p_target_id) then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  if coalesce(p_blocked, false) then
    insert into public.user_blocks (blocker_id, blocked_id)
    values (p_user_id, p_target_id)
    on conflict (blocker_id, blocked_id) do nothing;
  else
    delete from public.user_blocks where blocker_id = p_user_id and blocked_id = p_target_id;
  end if;
  return jsonb_build_object('ok', true, 'blocked', coalesce(p_blocked, false));
end;
$$;

create or replace function public.vanta_chat_block_list(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_blocked jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'profile', public.vanta_profile_public(b.blocked_id),
           'blockedAt', b.created_at
         ) order by b.created_at desc), '[]'::jsonb)
    into v_blocked
    from public.user_blocks b
   where b.blocker_id = p_user_id;
  return jsonb_build_object('blocked', v_blocked);
end;
$$;

create or replace function public.vanta_chat_dm_list(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_conversations jsonb;
begin
  select coalesce(jsonb_agg(entry.item order by entry.activity desc), '[]'::jsonb)
    into v_conversations
    from (
      select coalesce(lm.created_at, c.created_at) as activity,
             jsonb_build_object(
               'id', c.id,
               'peer', public.vanta_profile_public(peer.user_id),
               'peerPresence', public.vanta_presence_status(up.last_seen_at, up.away, v_now),
               'lastMessage', case when lm.id is null then null else jsonb_build_object(
                 'id', lm.id,
                 'senderId', lm.sender_id,
                 'body', case when lm.deleted_at is null then left(lm.body, 200) else null end,
                 'deletedAt', lm.deleted_at,
                 'createdAt', lm.created_at
               ) end,
               'unread', coalesce(u.unread, 0),
               'blockedByMe', exists (
                 select 1 from public.user_blocks b
                  where b.blocker_id = p_user_id and b.blocked_id = peer.user_id
               ),
               'blockedMe', exists (
                 select 1 from public.user_blocks b
                  where b.blocker_id = peer.user_id and b.blocked_id = p_user_id
               ),
               'lastActivityAt', coalesce(lm.created_at, c.created_at)
             ) as item
        from public.conversations c
        cross join lateral (
          select case when c.user_low = p_user_id then c.user_high else c.user_low end as user_id
        ) peer
        left join public.user_presence up on up.user_id = peer.user_id
        left join public.conversation_reads r
          on r.conversation_id = c.id and r.user_id = p_user_id
        left join lateral (
          select m.id, m.sender_id, m.body, m.deleted_at, m.created_at
            from public.messages m
           where m.conversation_id = c.id
           order by m.created_at desc, m.id desc
           limit 1
        ) lm on true
        left join lateral (
          select count(*)::int as unread
            from public.messages m
           where m.conversation_id = c.id
             and m.sender_id <> p_user_id
             and m.deleted_at is null
             and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
        ) u on true
       where c.kind = 'dm'
         and (c.user_low = p_user_id or c.user_high = p_user_id)
         and exists (
           select 1 from public.friendships f
            where f.user_low = c.user_low and f.user_high = c.user_high
         )
         and lm.id is not null
    ) entry;

  return jsonb_build_object(
    'conversations', v_conversations,
    'serverNowMs', floor(extract(epoch from v_now) * 1000)::bigint
  );
end;
$$;

-- Operator-only moderation: mute a profile's chat writes until a timestamp.
-- There is no browser-facing action that calls this; it is run by the service
-- role (Edge Function credentials / SQL console) and never deletes messages.
create or replace function public.vanta_chat_restrict_user(
  p_user_id uuid,
  p_muted_until timestamptz,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_user_id is null or not exists (select 1 from public.profiles where id = p_user_id) then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  insert into public.chat_restrictions (user_id, muted_until, reason, updated_at)
  values (p_user_id, p_muted_until, nullif(btrim(coalesce(p_reason, '')), ''), clock_timestamp())
  on conflict (user_id) do update
    set muted_until = excluded.muted_until,
        reason = excluded.reason,
        updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true);
end;
$$;

-- ───────────── RLS: browser roles only read what they may see ─────────────
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.conversation_reads enable row level security;
alter table public.user_blocks enable row level security;
alter table public.chat_reports enable row level security;
alter table public.chat_restrictions enable row level security;

revoke all on table public.conversations, public.conversation_members, public.messages,
  public.conversation_reads, public.user_blocks, public.chat_reports, public.chat_restrictions
  from anon, authenticated;
grant select on table public.conversations, public.conversation_members, public.messages,
  public.conversation_reads, public.user_blocks, public.chat_reports, public.chat_restrictions
  to authenticated;
grant all on table public.conversations, public.conversation_members, public.messages,
  public.conversation_reads, public.user_blocks, public.chat_reports, public.chat_restrictions
  to service_role;

create policy conversations_read_allowed
  on public.conversations for select to authenticated
  using (
    kind = 'global'
    or exists (
      select 1 from public.conversation_members m
       where m.conversation_id = conversations.id and m.user_id = auth.uid()
    )
    or exists (
      select 1 from public.games g
       where g.id = conversations.game_id
         and auth.uid() in (g.white_player_id, g.black_player_id)
    )
  );
-- Members may only read their own membership row; this policy is deliberately
-- self-contained so `conversations` (which reads conversation_members) cannot
-- recurse into itself through this table's policy.
create policy conversation_members_read_own
  on public.conversation_members for select to authenticated
  using (user_id = auth.uid());
create policy messages_read_allowed
  on public.messages for select to authenticated
  using (
    exists (
      select 1 from public.conversations c
       where c.id = messages.conversation_id
         and (
           (c.kind = 'global' and not exists (
             select 1 from public.user_blocks b
              where b.blocker_id = auth.uid() and b.blocked_id = messages.sender_id
           ))
           or exists (
             select 1 from public.conversation_members m
              where m.conversation_id = c.id and m.user_id = auth.uid()
           )
           or exists (
             select 1 from public.games g
              where g.id = c.game_id
                and auth.uid() in (g.white_player_id, g.black_player_id)
           )
         )
    )
  );
create policy conversation_reads_read_own
  on public.conversation_reads for select to authenticated
  using (user_id = auth.uid());
create policy user_blocks_read_own
  on public.user_blocks for select to authenticated
  using (blocker_id = auth.uid());
create policy chat_reports_read_own
  on public.chat_reports for select to authenticated
  using (reporter_id = auth.uid());
create policy chat_restrictions_read_own
  on public.chat_restrictions for select to authenticated
  using (user_id = auth.uid());

revoke all on function public.vanta_are_friends(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_are_friends(uuid, uuid) to service_role;
revoke all on function public.vanta_chat_message_json(public.messages) from public, anon, authenticated;
grant execute on function public.vanta_chat_message_json(public.messages) to service_role;
revoke all on function public.vanta_chat_open_dm(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_chat_open_dm(uuid, uuid) to service_role;
revoke all on function public.vanta_chat_send(uuid, uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_chat_send(uuid, uuid, text, uuid, uuid) to service_role;
revoke all on function public.vanta_chat_messages(uuid, text, uuid, uuid, uuid, timestamptz, uuid, integer) from public, anon, authenticated;
grant execute on function public.vanta_chat_messages(uuid, text, uuid, uuid, uuid, timestamptz, uuid, integer) to service_role;
revoke all on function public.vanta_chat_mark_read(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_chat_mark_read(uuid, uuid, uuid) to service_role;
revoke all on function public.vanta_chat_delete_message(uuid, uuid) from public, anon, authenticated;
grant execute on function public.vanta_chat_delete_message(uuid, uuid) to service_role;
revoke all on function public.vanta_chat_edit_message(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.vanta_chat_edit_message(uuid, uuid, text) to service_role;
revoke all on function public.vanta_chat_report_message(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.vanta_chat_report_message(uuid, uuid, text, text) to service_role;
revoke all on function public.vanta_chat_set_block(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.vanta_chat_set_block(uuid, uuid, boolean) to service_role;
revoke all on function public.vanta_chat_block_list(uuid) from public, anon, authenticated;
grant execute on function public.vanta_chat_block_list(uuid) to service_role;
revoke all on function public.vanta_chat_dm_list(uuid) from public, anon, authenticated;
grant execute on function public.vanta_chat_dm_list(uuid) to service_role;
revoke all on function public.vanta_chat_restrict_user(uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.vanta_chat_restrict_user(uuid, timestamptz, text) to service_role;

-- Chat tables use Postgres Changes, guarded by their RLS read policies.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages') then
      execute 'alter publication supabase_realtime add table public.messages';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversations') then
      execute 'alter publication supabase_realtime add table public.conversations';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversation_members') then
      execute 'alter publication supabase_realtime add table public.conversation_members';
    end if;
  end if;
end $$;
