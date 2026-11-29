create function arcade_private.invite_code()
returns text
language sql volatile set search_path = ''
as $$
  with random_bytes as materialized (select uuid_send(gen_random_uuid()) as bytes)
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + get_byte(bytes, i) % 32, 1), '' order by i)
  from random_bytes cross join generate_series(0, 5) i
$$;

create function arcade_private.nimmt_store(p_match uuid, s jsonb)
returns void
language plpgsql set search_path = ''
as $$
begin
  update public.arcade_matches set state = s - 'hands' - 'picks' where id = p_match;
  insert into public.arcade_player_states(match_id, seat, user_id, state)
  select p_match, i-1,
    case when value->>'level' = 'human' then (value->>'id')::uuid end,
    jsonb_build_object('hand', s->'hands'->(i-1)::integer, 'pick', s->'picks'->(i-1)::integer)
  from jsonb_array_elements(s->'players') with ordinality as players(value, i)
  on conflict (match_id, seat) do update set state = excluded.state
    where arcade_player_states.state is distinct from excluded.state;
end;
$$;

create function arcade_private.nimmt_load(p_match uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select m.state || jsonb_build_object(
    'hands', (select jsonb_agg(s.state->'hand' order by s.seat) from public.arcade_player_states s where s.match_id = m.id),
    'picks', (select jsonb_agg(s.state->'pick' order by s.seat) from public.arcade_player_states s where s.match_id = m.id)
  )
  from public.arcade_matches m where m.id = p_match and m.game_id = '6nimmt'
$$;

create function arcade_private.nimmt_view(s jsonb, viewer uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id', s->'id', 'players', s->'players', 'round', s->'round', 'phase', s->'phase',
    'rows', s->'rows', 'scores', s->'scores', 'reveal', s->'reveal', 'events', s->'events',
    'pending', case when s->>'phase' = 'take' then s->'queue'->0 end,
    'picked', (
      select jsonb_agg(value <> 'null'::jsonb order by i)
      from jsonb_array_elements(s->'picks') with ordinality as picks(value, i)
    ),
    'own', (
      select ps.state || jsonb_build_object('seat', ps.seat) from public.arcade_player_states ps
      where ps.match_id = (s->>'id')::uuid and ps.user_id = viewer
    )
  )
$$;

create function public.arcade_snapshot(p_code text, p_match boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  r public.arcade_rooms;
  match_view jsonb;
begin
  if uid is null then raise exception '로그인이 필요합니다.'; end if;
  select * into r from public.arcade_rooms where code = upper(p_code) and updated_at > now() - interval '24 hours';
  if not found or not public.arcade_is_member(r.id) then raise exception '방을 찾을 수 없거나 참가하지 않았습니다.'; end if;
  if p_match and r.active_match is not null and r.game_id = '6nimmt' then
    match_view := arcade_private.nimmt_view(arcade_private.nimmt_load(r.active_match), uid);
  end if;
  return arcade_private.room_view(r, uid) || jsonb_build_object('match', match_view);
end;
$$;

create function public.arcade_command(p_action text, p_code text default null, p_payload jsonb default '{}')
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  r public.arcade_rooms;
  profile_name text;
  settings jsonb;
  players jsonb;
  s jsonb;
  seats integer;
  actor_seat integer;
  match_round integer;
  ordinal integer := 0;
begin
  if uid is null then raise exception '로그인이 필요합니다.'; end if;
  select nickname into profile_name from public.arcade_profiles where user_id = uid;
  if profile_name is null or profile_name = '' then raise exception '닉네임을 설정하세요.'; end if;

  if p_action = 'create' then
    select default_settings into settings from public.arcade_games where id = p_payload->>'game';
    if not found then raise exception '지원하지 않는 게임입니다.'; end if;
    for attempt in 1..5 loop
      insert into public.arcade_rooms(code, game_id, host_id, settings)
        values (arcade_private.invite_code(), p_payload->>'game', uid, settings)
        on conflict (code) do nothing returning * into r;
      exit when found;
    end loop;
    if r.id is null then raise exception '잠시 후 방을 다시 만들어 주세요.'; end if;
    insert into public.arcade_members(room_id, user_id, name) values (r.id, uid, profile_name);
    return arcade_private.room_view(r, uid);
  end if;

  -- Serialize membership, settings and game transitions for this room. Every validation below
  -- happens after obtaining this lock so a repeated command cannot advance a turn twice.
  select * into r from public.arcade_rooms where code = upper(p_code) for update;
  if not found or r.updated_at <= now() - interval '24 hours' then raise exception '방이 없거나 만료되었습니다.'; end if;
  if p_action = 'join' then
    if public.arcade_is_member(r.id) then return arcade_private.room_view(r, uid); end if;
    select count(*) into seats from public.arcade_members where room_id = r.id;
    if r.status <> 'waiting' or seats >= (r.settings->>'humans')::integer then
      raise exception '빈 좌석이 없거나 참가할 수 없는 방입니다.';
    end if;
    insert into public.arcade_members(room_id, user_id, name) values (r.id, uid, profile_name);
  else
    if not public.arcade_is_member(r.id) then raise exception '이 방에 참가하세요.'; end if;
    if p_action in ('settings', 'start', 'rematch') and r.host_id <> uid then
      raise exception '방장만 설정할 수 있습니다.';
    end if;
    if p_action in ('settings', 'start', 'ready', 'leave') and r.status <> 'waiting' then
      raise exception '대기 중인 방에서만 가능합니다.';
    end if;

    case p_action
      when 'settings' then
        select count(*) into seats from public.arcade_members where room_id = r.id;
        r.settings := arcade_private.clean_settings(p_payload);
        if (r.settings->>'humans')::integer < seats then raise exception '현재 참가자 수보다 좌석을 줄일 수 없습니다.'; end if;
        update public.arcade_members set ready = false where room_id = r.id;
      when 'ready' then
        if jsonb_typeof(p_payload->'ready') is distinct from 'boolean' then raise exception '준비 상태를 확인하세요.'; end if;
        update public.arcade_members set ready = (p_payload->>'ready')::boolean where room_id = r.id and user_id = uid;
      when 'leave' then
        delete from public.arcade_members where room_id = r.id and user_id = uid;
        if uid = r.host_id then
          select user_id into r.host_id from public.arcade_members where room_id = r.id order by joined_order limit 1;
          if r.host_id is null then
            delete from public.arcade_rooms where id = r.id;
            return arcade_private.room_view(r, uid);
          end if;
        end if;
      when 'start' then
        select count(*), jsonb_agg(jsonb_build_object('id', user_id, 'name', name, 'level', 'human') order by joined_order)
        into seats, players from public.arcade_members where room_id = r.id and ready;
        if seats <> (r.settings->>'humans')::integer then raise exception '실제 플레이어 좌석이 모두 채워지고 준비해야 합니다.'; end if;
        players := players || coalesce((
          select jsonb_agg(value || jsonb_build_object('id', 'npc-' || i::text) order by i)
          from jsonb_array_elements(r.settings->'npcs') with ordinality as npcs(value, i)
        ), '[]'::jsonb);
        insert into public.arcade_matches(room_id, game_id) values (r.id, r.game_id) returning id into r.active_match;
        case r.game_id
          when '6nimmt' then
            perform arcade_private.nimmt_store(r.active_match, arcade_private.nimmt_new(r.active_match, players));
          else raise exception '지원하지 않는 게임입니다.';
        end case;
        r.status := 'playing';
      when 'rematch' then
        if r.status <> 'finished' then raise exception '게임이 아직 끝나지 않았습니다.'; end if;
        r.status := 'waiting';
        r.active_match := null;
        update public.arcade_members set ready = false where room_id = r.id;
      when 'pick', 'take' then
        if r.status <> 'playing' or r.active_match::text is distinct from p_payload->>'matchId' then
          raise exception '이미 끝났거나 다른 게임입니다.';
        end if;
        if r.game_id <> '6nimmt' then raise exception '지원하지 않는 게임입니다.'; end if;
        s := arcade_private.nimmt_load(r.active_match);
        match_round := (s->>'round')::integer;
        if jsonb_typeof(p_payload->'round') is distinct from 'number' or p_payload->>'round' is distinct from match_round::text then
          raise exception '현재 라운드를 확인하세요.';
        end if;
        select seat into actor_seat from public.arcade_player_states where match_id = r.active_match and user_id = uid;
        if not found then raise exception '실제 플레이어만 입력할 수 있습니다.'; end if;
        if p_action = 'pick' then
          if jsonb_typeof(p_payload->'card') is distinct from 'number' or coalesce(p_payload->>'card', '') !~ '^[0-9]{1,3}$' then
            raise exception '올바른 카드를 선택하세요.';
          end if;
          s := arcade_private.nimmt_pick(s, actor_seat, (p_payload->>'card')::integer);
        else
          if jsonb_typeof(p_payload->'row') is distinct from 'number' or coalesce(p_payload->>'row', '') !~ '^[0-3]$'
            or jsonb_typeof(p_payload->'seq') is distinct from 'number' or coalesce(p_payload->>'seq', '') !~ '^[0-9]{1,2}$' then
            raise exception '올바른 줄을 선택하세요.';
          end if;
          ordinal := (p_payload->>'seq')::integer;
          s := arcade_private.nimmt_take(s, actor_seat, ordinal, (p_payload->>'row')::integer);
        end if;
        insert into public.arcade_turn_actions(match_id, round, seat, action, ordinal, payload)
          values (r.active_match, match_round, actor_seat, p_action, ordinal,
            case when p_action = 'pick' then jsonb_build_object('card', p_payload->'card') else jsonb_build_object('row', p_payload->'row') end);
        perform arcade_private.nimmt_store(r.active_match, s);
        if s->>'phase' = 'end' then
          insert into public.arcade_results(match_id, rankings) values (r.active_match, arcade_private.nimmt_rankings(s));
          r.status := 'finished';
        end if;
      else raise exception '지원하지 않는 동작입니다.';
    end case;
  end if;

  update public.arcade_rooms set host_id = r.host_id, status = r.status,
    settings = r.settings, active_match = r.active_match, updated_at = now(), revision = revision + 1
  where id = r.id returning * into r;
  return arcade_private.room_view(r, uid);
end;
$$;

revoke execute on all functions in schema arcade_private from public, anon, authenticated;
revoke all on function public.arcade_snapshot(text, boolean), public.arcade_command(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.arcade_snapshot(text, boolean), public.arcade_command(text, text, jsonb) to authenticated;
