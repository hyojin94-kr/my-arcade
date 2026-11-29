-- Preserve absolute turn numbers and the existing RPC contract across fresh deals.
create or replace function arcade_private.clean_settings(p jsonb)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  humans integer;
  npc jsonb;
  npcs jsonb := '[]';
  name text;
begin
  if (p ? 'roundCount' and (jsonb_typeof(p->'roundCount') <> 'number'
       or p->>'roundCount' not in ('1','2','3','5'))) or (p ? 'selectionSeconds' and (jsonb_typeof(p->'selectionSeconds') <> 'number'
    or p->>'selectionSeconds' not in ('0','10','15','20','30','60')))
    or (p ? 'replaceMissing' and jsonb_typeof(p->'replaceMissing') <> 'boolean')
    or (p ? 'reconnectSeconds' and (jsonb_typeof(p->'reconnectSeconds') <> 'number'
      or p->>'reconnectSeconds' not in ('15','30','60','90'))) then
    raise exception '제한시간 또는 재접속 유예시간을 확인하세요.';
  end if;
  if jsonb_typeof(p->'humans') is distinct from 'number' or coalesce(p->>'humans','') !~ '^[1-6]$'
    or jsonb_typeof(p->'npcs') is distinct from 'array' then
    raise exception '실제 플레이어는 1명 이상, 전체 좌석은 2~6명입니다.';
  end if;
  humans := (p->>'humans')::integer;
  if humans + jsonb_array_length(p->'npcs') not between 2 and 6 then
    raise exception '전체 좌석은 2~6명입니다.';
  end if;
  for npc in select value from jsonb_array_elements(p->'npcs') loop
    name := regexp_replace(npc->>'name', '^\s+|\s+$', '', 'g');
    if jsonb_typeof(npc->'name') is distinct from 'string' or char_length(name) not between 1 and 16
      or coalesce(npc->>'level','') not in ('easy','normal','hard') then
      raise exception 'NPC 이름과 난이도를 확인하세요.';
    end if;
    npcs := npcs || jsonb_build_array(jsonb_build_object('name',name,'level',npc->>'level'));
  end loop;
  return jsonb_build_object(
    'humans', humans, 'npcs', npcs,
    'roundCount', coalesce(p->'roundCount','1'),
    'selectionSeconds', coalesce(p->'selectionSeconds', '0'),
    'replaceMissing', coalesce(p->'replaceMissing', 'false'),
    'reconnectSeconds', coalesce(p->'reconnectSeconds', '30')
  );
end;
$$;

update public.arcade_games set default_settings = default_settings || '{"roundCount":1}' where id = '6nimmt';

create function arcade_private.nimmt_new_deal(s jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare fresh jsonb := arcade_private.nimmt_new((s->>'id')::uuid,s->'players');
begin
  return fresh || jsonb_build_object(
    'round', (s->>'round')::integer + 1,
    'totalRounds', s->'totalRounds', 'roundReady', '[]'::jsonb,
    'initialRows', s->'initialRows', 'deals', s->'deals' || jsonb_build_array(fresh->'rows'),
    'scores', s->'scores', 'events', s->'events', 'substitutes', s->'substitutes'
  );
end;
$$;

create function arcade_private.nimmt_round_break(s jsonb, at_ms bigint)
returns jsonb language plpgsql set search_path = ''
as $$
begin
  if not exists (
    select 1 from jsonb_array_elements(s->'players') with ordinality as p(player,i)
    where player->>'level' = 'human'
      and not coalesce((s->'substitutes'->>((i-1)::integer))::boolean,false)
      and not coalesce((s->'roundReady'->>((i-1)::integer))::boolean,false)
  ) or coalesce((s->>'deadline')::bigint <= at_ms,false) then
    return arcade_private.nimmt_new_deal(s);
  end if;
  return s;
end;
$$;

create or replace function arcade_private.nimmt_resolve(s jsonb)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  entry jsonb;
  target integer;
  seat integer;
  round integer := (s->>'round')::integer;
begin
  while jsonb_array_length(s->'queue') > 0 loop
    entry := s->'queue'->0;
    seat := (entry->>'seat')::integer;
    target := arcade_private.nimmt_target(s->'rows', (entry->>'card')::integer);
    if target < 0 and s->'players'->seat->>'level' = 'human' then
      return s || '{"phase":"take"}'::jsonb;
    end if;
    s := arcade_private.nimmt_record(s,
      case when target < 0 then arcade_private.nimmt_cheapest(s->'rows') else target end, target < 0);
  end loop;
  if round = coalesce((s->>'totalRounds')::integer,1) * 10 then
    return s || '{"phase":"end"}'::jsonb;
  end if;
  if round % 10 = 0 then
    return s || '{"phase":"round-end","roundReady":[]}'::jsonb;
  end if;
  return arcade_private.nimmt_begin(s || jsonb_build_object('round', round + 1));
end;
$$;

create or replace function arcade_private.nimmt_clock(s jsonb, prior jsonb, settings jsonb, at_ms bigint)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  seconds integer := coalesce((settings->>'selectionSeconds')::integer, 0);
  placements integer := jsonb_array_length(s->'events') - coalesce(jsonb_array_length(prior->'events'), 0);
  opened bigint;
begin
  if s->>'phase' = 'round-end' then seconds := 30; end if;
  if seconds = 0 or s->>'phase' = 'end' then return s - 'opensAt' - 'deadline'; end if;
  if prior is not null and (s->>'round', s->>'phase', jsonb_array_length(s->'events')) =
    (prior->>'round', prior->>'phase', jsonb_array_length(prior->'events')) then return s; end if;
  opened := at_ms + case when prior is null then 0
    else 400 + placements * 3300 + case when prior->>'phase' = 'pick' then 3200 else 0 end end;
  return s || jsonb_build_object('opensAt', opened, 'deadline', opened + seconds * 1000);
end;
$$;

create or replace function arcade_private.nimmt_drive(s jsonb, at_ms bigint)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  match_id_value uuid := (s->>'id')::uuid;
  match_round integer := (s->>'round')::integer;
  expired boolean := coalesce((s->>'deadline')::bigint <= at_ms, false);
  size integer := jsonb_array_length(s->'players');
  picked_card integer;
  row_index integer;
  event_count integer;
  substitute boolean;
  seat_index integer;
begin
  if coalesce((s->>'opensAt')::bigint > at_ms, false) then return s; end if;
  if s->>'phase' = 'round-end' then return arcade_private.nimmt_round_break(s,at_ms); end if;
  if s->>'phase' = 'pick' then
    for i in 0..size-1 loop
      if s->>'phase' <> 'pick' or (s->>'round')::integer <> match_round then exit; end if;
      substitute := coalesce((s->'substitutes'->>i)::boolean, false);
      if s->'picks'->i is distinct from 'null'::jsonb or not (expired or substitute) then continue; end if;
      if substitute then
        picked_card := arcade_private.nimmt_ai(s->'hands'->i, 'normal', s->'rows', s->'seen', size - 1);
      else
        picked_card := (s->'hands'->i->>floor(random() * jsonb_array_length(s->'hands'->i))::integer)::integer;
      end if;
      s := arcade_private.nimmt_pick(s, i, picked_card);
      insert into public.arcade_turn_actions(match_id, round, seat, action, ordinal, payload)
        values (match_id_value, match_round, i, 'pick', 0,
          jsonb_build_object('card', picked_card, 'automatic', case when substitute then 'npc' else 'timeout' end));
    end loop;
  elsif s->>'phase' = 'take' then
    seat_index := (s->'queue'->0->>'seat')::integer;
    substitute := coalesce((s->'substitutes'->>seat_index)::boolean, false);
    if expired or substitute then
      row_index := arcade_private.nimmt_cheapest(s->'rows');
      event_count := jsonb_array_length(s->'events');
      s := arcade_private.nimmt_take(s, seat_index, event_count, row_index);
      insert into public.arcade_turn_actions(match_id, round, seat, action, ordinal, payload)
        values (match_id_value, match_round, seat_index, 'take', event_count,
          jsonb_build_object('row', row_index, 'automatic', case when substitute then 'npc' else 'timeout' end));
    end if;
  end if;
  return s;
end;
$$;

-- Heartbeats for an unchanged revision only need fresh clock metadata.
create function arcade_private.nimmt_timing(s jsonb, viewer uuid, at_ms bigint)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id',s->'id','serverNow',at_ms,'opensAt',s->'opensAt','deadline',s->'deadline',
    'nextLease', min(l.expires_at) filter (where l.expires_at > at_ms or not coalesce((s->'substitutes'->>ps.seat)::boolean,false)),
    'ownLease', max(l.expires_at) filter (where l.user_id=viewer)
  )
  from arcade_private.nimmt_leases l join public.arcade_player_states ps
    on ps.match_id=l.match_id and ps.user_id=l.user_id where l.match_id=(s->>'id')::uuid
$$;

create or replace function public.arcade_command(p_action text, p_code text default null, p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  r public.arcade_rooms;
  prior jsonb;
  s jsonb;
  response jsonb;
  at_ms bigint;
  lease_ms bigint;
  automatic boolean;
  new_host uuid;
  rejected text;
  departed jsonb;
  actor_seat integer;
  seq integer := 0;
  match_round integer;
  selected jsonb;
begin
  if uid is null then raise exception '로그인이 필요합니다.'; end if;
  if p_action not in ('start','pick','take','pulse','withdraw','rematch','round-ready') then
    return arcade_private.arcade_command_v1(p_action, p_code, p_payload);
  end if;

  select * into r from public.arcade_rooms where code = upper(p_code) for update;
  if not found or r.updated_at <= now() - interval '24 hours' or not public.arcade_is_member(r.id) then
    raise exception '방을 찾을 수 없거나 참가하지 않았습니다.';
  end if;
  at_ms := arcade_private.now_ms();
  automatic := r.game_id = '6nimmt' and coalesce((r.settings->>'replaceMissing')::boolean, false);
  lease_ms := coalesce((r.settings->>'reconnectSeconds')::integer, 30) * 1000;

  if p_action = 'start' then
    response := arcade_private.arcade_command_v1(p_action, p_code, p_payload);
    select * into r from public.arcade_rooms where id = r.id;
    s := arcade_private.nimmt_load(r.active_match);
    if s is null then return response; end if;
    at_ms := arcade_private.now_ms();
    s := arcade_private.nimmt_clock(s || jsonb_build_object('initialRows',s->'rows','deals',jsonb_build_array(s->'rows'),'totalRounds',coalesce(r.settings->'roundCount','1')), null, r.settings, at_ms);
    perform arcade_private.nimmt_store(r.active_match, s);
    if automatic then
      insert into arcade_private.nimmt_leases(match_id,user_id,expires_at)
        select r.active_match,m.user_id,at_ms + lease_ms from public.arcade_members m where m.room_id = r.id;
    end if;
    return response;
  end if;

  if p_action = 'rematch' and (not automatic or r.status <> 'finished') then
    return arcade_private.arcade_command_v1(p_action, p_code, p_payload);
  end if;
  if r.active_match is null or r.game_id <> '6nimmt' or
     (p_action <> 'rematch' and r.active_match::text is distinct from p_payload->>'matchId') then
    raise exception '이미 끝났거나 다른 게임입니다.';
  end if;
  prior := arcade_private.nimmt_load(r.active_match);
  s := prior;

  if automatic then
    -- Only the authenticated seat can renew or end its lease. Presence is not an authority.
    if p_action in ('pulse','withdraw','rematch') then
      insert into arcade_private.nimmt_leases(match_id,user_id,expires_at)
      values (r.active_match,uid,case when p_action = 'withdraw' then at_ms else at_ms + lease_ms end)
      on conflict (match_id,user_id) do update set expires_at = excluded.expires_at;
    end if;
    s := s || jsonb_build_object('substitutes', arcade_private.nimmt_substitutes(s, at_ms));
    select m.user_id into new_host
    from public.arcade_members m
    join arcade_private.nimmt_leases l on l.user_id = m.user_id and l.match_id = r.active_match
    where m.room_id = r.id and l.expires_at > at_ms
    order by (m.user_id = r.host_id) desc, m.joined_order limit 1;
  end if;

  if p_action = 'rematch' then
    if coalesce(new_host,r.host_id) <> uid then raise exception '방장만 설정할 수 있습니다.'; end if;
    if new_host is distinct from r.host_id and new_host is not null then
      update public.arcade_rooms set host_id = new_host where id = r.id;
    end if;
    -- Retain active humans and fill expired seats with regular NPCs in the new lobby.
    with removed as (
      delete from public.arcade_members m using arcade_private.nimmt_leases l
      where m.room_id = r.id and l.user_id = m.user_id and l.match_id = r.active_match
        and l.expires_at <= at_ms and m.user_id <> uid
      returning m.name, m.joined_order
    )
    select coalesce(jsonb_agg(jsonb_build_object('name',name,'level','normal') order by joined_order),'[]')
      into departed from removed;
    if jsonb_array_length(departed) > 0 then
      update public.arcade_rooms set settings = settings || jsonb_build_object(
        'humans', (settings->>'humans')::integer - jsonb_array_length(departed),
        'npcs', (settings->'npcs') || departed
      ) where id = r.id;
    end if;
    return arcade_private.arcade_command_v1(p_action, p_code, p_payload);
  end if;

  if p_action in ('pulse','withdraw') then
    if r.status = 'playing' then
      s := arcade_private.nimmt_drive(s, at_ms);
      s := arcade_private.nimmt_clock(s, prior, r.settings, arcade_private.now_ms());
    end if;
  elsif p_action = 'round-ready' then
    if r.status <> 'playing' or s->>'phase' <> 'round-end'
      or p_payload->'round' is distinct from s->'round' then
      raise exception '현재 라운드 결과에서 준비할 수 없습니다.';
    end if;
    select seat into actor_seat from public.arcade_player_states where match_id = r.active_match and user_id = uid;
    if not found or coalesce((s->'substitutes'->>actor_seat)::boolean,false) then
      raise exception '좌석에 다시 접속한 뒤 준비하세요.';
    end if;
    s := jsonb_set(s,array['roundReady'],coalesce((
      select jsonb_agg(i = actor_seat or coalesce((s->'roundReady'->>i)::boolean,false) order by i)
      from generate_series(0,jsonb_array_length(s->'players')-1) i
    ),'[]'));
    s := arcade_private.nimmt_clock(arcade_private.nimmt_round_break(s,at_ms),prior,r.settings,arcade_private.now_ms());
  else
    if r.status <> 'playing' then raise exception '이미 끝났거나 다른 게임입니다.'; end if;
    if coalesce((s->>'deadline')::bigint <= at_ms, false) then
      s := arcade_private.nimmt_clock(arcade_private.nimmt_drive(s, at_ms), prior, r.settings, arcade_private.now_ms());
      rejected := '제한시간이 종료되어 서버가 대신 선택했습니다.';
    elsif exists (
      select 1 from arcade_private.nimmt_leases
      where match_id = r.active_match and user_id = uid and expires_at <= at_ms
    ) then
      raise exception '좌석에 다시 접속한 뒤 선택하세요.';
    else
      match_round := (s->>'round')::integer;
      if p_payload->'round' is distinct from s->'round' then raise exception '현재 라운드를 확인하세요.'; end if;
      select seat into actor_seat from public.arcade_player_states where match_id = r.active_match and user_id = uid;
      if not found then raise exception '실제 플레이어만 입력할 수 있습니다.'; end if;
      if p_action = 'pick' then
        if jsonb_typeof(p_payload->'card') is distinct from 'number' or coalesce(p_payload->>'card','') !~ '^[0-9]{1,3}$' then
          raise exception '올바른 카드를 선택하세요.';
        end if;
        s := arcade_private.nimmt_pick(s,actor_seat,(p_payload->>'card')::integer);
        selected := jsonb_build_object('card',p_payload->'card');
      else
        if jsonb_typeof(p_payload->'row') is distinct from 'number' or coalesce(p_payload->>'row','') !~ '^[0-3]$'
          or jsonb_typeof(p_payload->'seq') is distinct from 'number' or coalesce(p_payload->>'seq','') !~ '^[0-9]{1,3}$' then
          raise exception '올바른 줄을 선택하세요.';
        end if;
        seq := (p_payload->>'seq')::integer;
        s := arcade_private.nimmt_take(s,actor_seat,seq,(p_payload->>'row')::integer);
        selected := jsonb_build_object('row',p_payload->'row');
      end if;
      insert into public.arcade_turn_actions(match_id,round,seat,action,ordinal,payload)
        values (r.active_match,match_round,actor_seat,p_action,seq,selected);
      if automatic then
        update arcade_private.nimmt_leases set expires_at = at_ms + lease_ms where match_id = r.active_match and user_id = uid;
      end if;
      s := arcade_private.nimmt_clock(s,prior,r.settings,arcade_private.now_ms());
    end if;
  end if;

  if s is distinct from prior or coalesce(new_host,r.host_id) <> r.host_id then
    perform arcade_private.nimmt_store(r.active_match, s);
    if s->>'phase' = 'end' then
      insert into public.arcade_results(match_id, rankings)
        values (r.active_match, arcade_private.nimmt_rankings(s)) on conflict do nothing;
    end if;
    update public.arcade_rooms set revision = revision+1, updated_at = now(),
      host_id = coalesce(new_host,r.host_id),
      status = case when s->>'phase' = 'end' then 'finished' else r.status end
    where id = r.id returning * into r;
  end if;
  if p_action = 'pulse' and r.revision::text = p_payload->>'revision' then
    return arcade_private.room_view(r,uid) || jsonb_build_object('match',arcade_private.nimmt_timing(s,uid,arcade_private.now_ms()));
  end if;
  if p_action in ('pulse','withdraw') then return public.arcade_snapshot(p_code,true); end if;
  return arcade_private.room_view(r,uid) || jsonb_build_object('rejected',rejected);
end;
$$;

create or replace function public.arcade_snapshot(p_code text, p_match boolean default false)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  r public.arcade_rooms;
  s jsonb;
  match_view jsonb;
  at_ms bigint := arcade_private.now_ms();
begin
  if uid is null then raise exception '로그인이 필요합니다.'; end if;
  select * into r from public.arcade_rooms where code = upper(p_code) and updated_at > now() - interval '24 hours';
  if not found or not public.arcade_is_member(r.id) then raise exception '방을 찾을 수 없거나 참가하지 않았습니다.'; end if;
  if p_match and r.active_match is not null and r.game_id = '6nimmt' then
    s := arcade_private.nimmt_load(r.active_match);
    match_view := arcade_private.nimmt_view(s,uid) || arcade_private.nimmt_timing(s,uid,at_ms) || jsonb_build_object(
      'initialRows', s->'initialRows', 'deals',s->'deals',
      'totalRounds',coalesce(s->'totalRounds','1'), 'roundReady',s->'roundReady', 'substitutes', s->'substitutes'
    );
  end if;
  return arcade_private.room_view(r,uid) || jsonb_build_object('match',match_view);
end;
$$;

revoke execute on all functions in schema arcade_private from public, anon, authenticated;
