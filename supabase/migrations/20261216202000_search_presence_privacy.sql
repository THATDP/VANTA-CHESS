-- Privacy fix: username search must not disclose presence for anyone the
-- caller is not friends with. `vanta_search_users` is SECURITY DEFINER and
-- runs as the service role, so it bypasses the `user_presence` RLS policy
-- (`user_presence_read_self_or_friends`); the friendship check has to be
-- applied inside the function as well. Confirmed friends keep seeing each
-- other's presence, mirroring `vanta_social_state`.
--
-- `20261216180000_social_notifications.sql` is already applied to the remote
-- database and is left untouched; this migration replaces only the function.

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
               -- Presence is only disclosed to confirmed friends; everyone else
               -- gets an explicit null, matching what the RLS policy on
               -- public.user_presence lets the caller read directly.
               'presence', case
                 when exists (
                   select 1 from public.friendships f
                    where f.user_low = least(p_user_id, p.id)
                      and f.user_high = greatest(p_user_id, p.id)
                 ) then public.vanta_presence_status(up.last_seen_at, up.away, v_now)
                 else null
               end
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

-- CREATE OR REPLACE keeps the existing ACLs, but the grants are restated so a
-- fresh database applying the migrations in order ends in the same state.
revoke all on function public.vanta_search_users(uuid, text) from public, anon, authenticated;
grant execute on function public.vanta_search_users(uuid, text) to service_role;
