-- GoTrue's admin createUser inserts the auth.users row with only the provider
-- app metadata and merges the caller's app_metadata (vanta_identity) in a
-- separate UPDATE inside the same transaction. Provision the VANTA profile
-- when that identity arrives instead of rejecting the INSERT, and keep the
-- guest conversion in sync when GoTrue updates user_metadata afterwards.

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
  -- Pending identity: GoTrue creates the row first and applies app_metadata
  -- (including vanta_identity) in the following UPDATE handled below.
  if v_identity = '' then
    if new.email is null
       or (new.email !~ '^[a-z0-9]{24,40}@guests[.]vantachess[.]invalid$'
           and new.email !~ '^[a-z0-9_]{3,20}@players[.]vantachess[.]invalid$') then
      raise exception 'unsupported VANTA identity email';
    end if;
    return new;
  end if;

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

create or replace function public.vanta_auth_user_updated()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_old_identity text := coalesce(old.raw_app_meta_data ->> 'vanta_identity', '');
  v_new_identity text := coalesce(new.raw_app_meta_data ->> 'vanta_identity', '');
  v_username text;
  v_username_key text;
  v_display_name text;
  v_display_key text;
  v_display_fallback text;
begin
  if v_new_identity = '' then
    return new;
  end if;
  if v_new_identity not in ('guest', 'registered') then
    raise exception 'unsupported VANTA identity type';
  end if;

  -- Identity supplied after the INSERT (GoTrue adminUserCreate order).
  if v_old_identity = '' then
    if v_new_identity = 'guest' then
      if new.email is null or new.email !~ '^[a-z0-9]{24,40}@guests[.]vantachess[.]invalid$' then
        raise exception 'invalid guest identity';
      end if;
    else
      if new.email is null or new.email !~ '^[a-z0-9_]{3,20}@players[.]vantachess[.]invalid$' then
        raise exception 'invalid username identity';
      end if;
      v_username_key := split_part(new.email, '@', 1);
      v_username := coalesce(new.raw_user_meta_data ->> 'username', v_username_key);
      if v_username !~ '^[A-Za-z0-9_]{3,20}$' or lower(v_username) <> v_username_key then
        raise exception 'invalid username';
      end if;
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

    delete from public.profile_names where user_id = new.id;
    insert into public.profiles (
      id, is_guest, username, username_normalized, display_name, display_name_key
    ) values (
      new.id,
      v_new_identity = 'guest',
      v_username,
      v_username_key,
      v_display_name,
      v_display_key
    )
    on conflict (id) do update
      set is_guest = excluded.is_guest,
          username = excluded.username,
          username_normalized = excluded.username_normalized,
          display_name = excluded.display_name,
          display_name_key = excluded.display_name_key;

    if v_username_key is not null then
      insert into public.profile_names (normalized_name, user_id, kind)
      values (v_username_key, new.id, 'username');
    end if;
    if v_display_key <> coalesce(v_username_key, '') then
      insert into public.profile_names (normalized_name, user_id, kind)
      values (v_display_key, new.id, 'display_name');
    end if;
    insert into public.profile_preferences (user_id) values (new.id)
      on conflict (user_id) do nothing;
    return new;
  end if;

  if v_new_identity = 'guest' then
    -- Intermediate GoTrue updates while an identity is still a guest
    -- (password, email, confirmation) do not touch the profile.
    return new;
  end if;

  -- Guest -> registered conversion, and registered metadata refinements
  -- (GoTrue applies app_metadata before user_metadata in the same update).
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
  v_display_fallback := case when v_old_identity = 'guest' then 'Convidado' else v_username end;
  v_display_name := btrim(regexp_replace(
    coalesce(new.raw_user_meta_data ->> 'display_name', v_display_fallback),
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
  if not found then
    insert into public.profiles (
      id, is_guest, username, username_normalized, display_name, display_name_key
    ) values (
      new.id,
      false,
      v_username,
      v_username_key,
      v_display_name,
      v_display_key
    );
    insert into public.profile_preferences (user_id) values (new.id)
      on conflict (user_id) do nothing;
  end if;
  return new;
end;
$$;
