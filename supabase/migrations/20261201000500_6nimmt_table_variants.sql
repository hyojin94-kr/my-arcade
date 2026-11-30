create function arcade_private.nimmt_rules(raw jsonb)
returns jsonb language plpgsql immutable set search_path = ''
as $$
begin
  if raw is null or raw='null' then return null; end if;
  if jsonb_typeof(raw) is distinct from 'object' or raw->'version' is distinct from '1'::jsonb
    or jsonb_typeof(raw->'rows') is distinct from 'number' or coalesce(raw->>'rows','') !~ '^[3-6]$'
    or jsonb_typeof(raw->'capacity') is distinct from 'number' or coalesce(raw->>'capacity','') !~ '^[3-7]$'
    or not (raw ? 'penaltyMax') or (raw->'penaltyMax' <> 'null'
      and (jsonb_typeof(raw->'penaltyMax') is distinct from 'number' or raw->>'penaltyMax' !~ '^([2-9]|1[0-9]|20)$')) then
    raise exception '하우스룰의 줄 수, 카드 수와 벌점 범위를 확인하세요.';
  end if;
  return jsonb_build_object('version',1,'rows',raw->'rows','capacity',raw->'capacity','penaltyMax',raw->'penaltyMax');
end;
$$;

alter function arcade_private.clean_settings(jsonb) rename to clean_settings_npcs;
create function arcade_private.clean_settings(p jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare valid jsonb:=arcade_private.clean_settings_npcs(p);
declare variant jsonb:=arcade_private.nimmt_rules(p->'rules');
begin
  if variant is null then return valid; end if;
  return valid||jsonb_build_object('rules',variant,'houseRulesEnabled',true);
end;
$$;

create function arcade_private.nimmt_visible_points(points jsonb, cards jsonb)
returns jsonb language sql immutable strict set search_path = ''
as $$
  select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(points)
  where cards @> to_jsonb(key::integer)
$$;

create function arcade_private.nimmt_visible_cards(rows jsonb)
returns jsonb language sql immutable strict set search_path = ''
as $$
  select coalesce(jsonb_agg(card),'[]') from jsonb_array_elements(rows) as r(cards)
  cross join lateral jsonb_array_elements(r.cards) as c(card)
$$;

create function arcade_private.nimmt_npc_seat(s jsonb, chair integer, difficulty text)
returns integer language sql volatile set search_path = ''
as $$
  select arcade_private.nimmt_ai_seeded(s->'hands'->chair,difficulty,s->'rows',s->'seen',
    jsonb_array_length(s->'players')-1,1+floor(random()*2147483646)::integer,
    coalesce((s->'rules'->>'capacity')::integer,5),
    arcade_private.nimmt_visible_points(s->'penalties',(s->'hands'->chair)||(s->'seen')||arcade_private.nimmt_visible_cards(s->'rows')),
    (1+(s->'rules'->>'penaltyMax')::integer)/2.0,s->'scores',chair,((s->>'round')::integer-1)%10+1)
$$;

create or replace function arcade_private.nimmt_begin(s jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare picks jsonb:='[]';
declare difficulty text;
declare seats integer:=jsonb_array_length(s->'players');
begin
  for chair in 0..seats-1 loop
    difficulty:=s->'players'->chair->>'level';
    picks:=picks||jsonb_build_array(case when difficulty='human' then null else arcade_private.nimmt_npc_seat(s,chair,difficulty) end);
  end loop;
  return s||jsonb_build_object('phase','pick','picks',picks,'reveal','[]'::jsonb,'queue','[]'::jsonb);
end;
$$;

create function arcade_private.nimmt_deal(match_id uuid,players jsonb,variant jsonb,turn integer,scores jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare cards integer[];
declare seats integer:=jsonb_array_length(players);
declare rows jsonb:='[]';
declare hands jsonb:='[]';
declare hand jsonb;
declare points jsonb;
declare maximum integer:=(variant->>'penaltyMax')::integer;
declare state jsonb;
begin
  select array_agg(n order by gen_random_uuid()) into cards from generate_series(1,104) n;
  for chair in 0..seats-1 loop
    select jsonb_agg(n order by n) into hand from unnest(cards[chair*10+1:chair*10+10]) n;
    hands:=hands||jsonb_build_array(hand);
  end loop;
  for i in 1..coalesce((variant->>'rows')::integer,4) loop
    rows:=rows||jsonb_build_array(jsonb_build_array(cards[seats*10+i]));
  end loop;
  state:=jsonb_build_object('id',match_id,'players',players,'round',turn,'rows',rows,'scores',scores,'hands',hands,
    'seen','[]'::jsonb,'events','[]'::jsonb);
  if variant is not null then state:=state||jsonb_build_object('rules',variant); end if;
  if maximum is not null then
    select jsonb_object_agg(n,1+floor(random()*maximum)::integer) into points from generate_series(1,104) n;
    state:=state||jsonb_build_object('penalties',points,'dealPenalties',
      jsonb_build_array(arcade_private.nimmt_visible_points(points,arcade_private.nimmt_visible_cards(rows))));
  end if;
  return arcade_private.nimmt_begin(state);
end;
$$;

create or replace function arcade_private.nimmt_new(match_id uuid,players jsonb)
returns jsonb language sql volatile set search_path = ''
as $$
  select arcade_private.nimmt_deal(match_id,players,nullif(current_setting('arcade.nimmt_rules',true),'')::jsonb,1,
    (select jsonb_agg(0) from jsonb_array_elements(players)))
$$;

create or replace function arcade_private.nimmt_new_deal(s jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare fresh jsonb:=arcade_private.nimmt_deal((s->>'id')::uuid,s->'players',s->'rules',(s->>'round')::integer+1,s->'scores');
begin
  if fresh ? 'dealPenalties' then
    fresh:=jsonb_set(fresh,'{dealPenalties}',coalesce(s->'dealPenalties','[]')||(fresh->'dealPenalties'));
  end if;
  return fresh||jsonb_build_object('totalRounds',s->'totalRounds','roundReady','[]'::jsonb,
    'initialRows',s->'initialRows','deals',s->'deals'||jsonb_build_array(fresh->'rows'),
    'events',s->'events','substitutes',s->'substitutes');
end;
$$;

create or replace function arcade_private.nimmt_record(s jsonb,row_index integer,forced boolean)
returns jsonb language plpgsql set search_path = ''
as $$
declare entry jsonb:=s->'queue'->0;
declare seat integer:=(entry->>'seat')::integer;
declare card integer:=(entry->>'card')::integer;
declare capacity integer:=coalesce((s->'rules'->>'capacity')::integer,5);
declare placed jsonb:=arcade_private.nimmt_v2_place(s->'rows',card,row_index,forced,capacity,s->'penalties',null);
declare penalty integer:=(placed->>'cost')::integer;
declare scores jsonb:=jsonb_set(s->'scores',array[seat::text],to_jsonb((s->'scores'->>seat)::integer+penalty));
declare event jsonb;
begin
  event:=jsonb_build_object('seq',jsonb_array_length(s->'events')+1,'round',s->'round','card',card,'seat',seat,
    'row',row_index,'penalty',penalty,'rows',placed->'rows','scores',scores,'reveal',s->'reveal',
    'taken',case when penalty>0 then s->'rows'->row_index else null end,
    'cause',case when forced then 'forced' when penalty>0 then case capacity when 5 then 'sixth' else 'overflow' end end);
  return s||jsonb_build_object('rows',placed->'rows','scores',scores,'queue',(s->'queue')-0,'events',(s->'events')||event);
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
      case when target < 0 then arcade_private.nimmt_v2_cheapest(s->'rows',s->'penalties',null) else target end, target < 0);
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

create or replace function arcade_private.nimmt_pick(s jsonb, seat integer, card integer)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  picks jsonb;
  reveal jsonb;
  hands jsonb;
begin
  if s->>'phase' is distinct from 'pick' or s->'picks'->seat is distinct from 'null'::jsonb
    or not coalesce(s->'hands'->seat @> to_jsonb(card), false) then
    raise exception '선택할 수 없는 카드이거나 이미 확정한 턴입니다.';
  end if;
  picks := jsonb_set(s->'picks', array[seat::text], to_jsonb(card));
  s := s || jsonb_build_object('picks', picks);
  if picks @> '[null]'::jsonb then return s; end if;

  select jsonb_agg((jsonb_build_object('card',value,'seat',i-1)||case when s ? 'penalties'
    then jsonb_build_object('points',s->'penalties'->(value #>> '{}')) else '{}' end) order by value::integer) into reveal
  from jsonb_array_elements(picks) with ordinality as p(value, i);
  select jsonb_agg(coalesce((
    select jsonb_agg(c.value order by c.i) from jsonb_array_elements(h.cards) with ordinality as c(value, i)
    where c.value <> picks->((h.i - 1)::integer)
  ), '[]'::jsonb) order by h.i) into hands
  from jsonb_array_elements(s->'hands') with ordinality as h(cards, i);
  return arcade_private.nimmt_resolve(s || jsonb_build_object(
    'queue', reveal, 'reveal', reveal, 'seen', (s->'seen') || picks, 'hands', hands
  ));
end;
$$;

create or replace function arcade_private.nimmt_take(s jsonb, seat integer, sequence integer, row_index integer)
returns jsonb
language plpgsql set search_path = ''
as $$
begin
  if s->>'phase' is distinct from 'take' or (s->'queue'->0->>'seat')::integer is distinct from seat
    or jsonb_array_length(s->'events') is distinct from sequence or row_index is null or row_index not between 0 and jsonb_array_length(s->'rows')-1 then
    raise exception '현재 가져갈 수 없는 줄입니다.';
  end if;
  return arcade_private.nimmt_resolve(arcade_private.nimmt_record(s, row_index, true));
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
        picked_card := arcade_private.nimmt_npc_seat(s,i,'lv3');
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
      row_index := arcade_private.nimmt_v2_cheapest(s->'rows',s->'penalties',null);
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

create or replace function arcade_private.arcade_command_game(p_action text, p_code text default null, p_payload jsonb default '{}')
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
        if jsonb_typeof(p_payload->'row') is distinct from 'number' or coalesce(p_payload->>'row','') !~ '^[0-5]$'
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

create or replace function arcade_private.arcade_snapshot_game(p_code text, p_match boolean default false)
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
    if s ? 'rules' then
      match_view:=match_view||jsonb_build_object('rules',s->'rules','dealPenalties',s->'dealPenalties',
        'penalties',arcade_private.nimmt_visible_points(s->'penalties',arcade_private.nimmt_visible_cards(s->'rows')||(s->'seen')||coalesce(match_view->'own'->'hand','[]')));
    end if;
  end if;
  return arcade_private.room_view(r,uid) || jsonb_build_object('match',match_view);
end;
$$;

create or replace function arcade_private.create_directory_room(p_payload jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare title text;
declare show_in_directory boolean := false;
declare response jsonb;
declare configured jsonb;
begin
  if (p_payload ? 'roomName' and jsonb_typeof(p_payload->'roomName') is distinct from 'string')
    or (p_payload ? 'listed' and jsonb_typeof(p_payload->'listed') is distinct from 'boolean') then
    raise exception '방 이름과 공개 범위를 확인하세요.';
  end if;
  title := regexp_replace(coalesce(p_payload->>'roomName',''),'^[[:space:]]+|[[:space:]]+$','','g');
  if char_length(title)>30 or title ~ '[[:cntrl:]]' then
    raise exception '방 이름은 줄바꿈 없이 30자 이하여야 합니다.';
  end if;
  show_in_directory := coalesce((p_payload->>'listed')::boolean,false);
  response := arcade_private.arcade_command_game('create',null,p_payload);
  if title='' then title := (response->'members'->0->>'name') || '님의 방'; end if;
  configured:=response->'settings';
  if response->>'game'='6nimmt' and (p_payload ? 'rules' or p_payload ? 'clockMode') then
    configured:=arcade_private.clean_settings(configured||coalesce((
      select jsonb_object_agg(key,value) from jsonb_each(p_payload) where key in ('rules','clockMode','selectionSeconds')
    ),'{}'));
  end if;
  update public.arcade_rooms set room_name=title,listed=show_in_directory,settings=configured where id=(response->>'id')::uuid;
  return response||jsonb_build_object('roomName',title,'listed',show_in_directory,'settings',configured);
end;
$$;

create or replace function arcade_private.room_command(p_action text,p_code text,p_payload jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare r public.arcade_rooms;
declare uid uuid := auth.uid();
declare response jsonb;
declare prior text:=current_setting('arcade.nimmt_rules',true);
begin
  if p_action='create' then return arcade_private.create_directory_room(p_payload); end if;
  if p_action='close' then
    select * into r from public.arcade_rooms where code=upper(p_code) for update;
    if not found or uid is null or r.closed_at is not null or r.updated_at<=now()-interval '24 hours'
      or not public.arcade_is_member(r.id) then
      raise exception '방이 없거나 만료되었습니다.';
    end if;
    if r.host_id<>uid then raise exception '방장만 방을 폐쇄할 수 있습니다.'; end if;
    if p_payload->>'confirmation' is distinct from r.code then raise exception '방 폐쇄를 확인하세요.'; end if;
    perform arcade_private.mark_room_closed(r.id);
    return arcade_private.room_view(r,uid) || '{"closed":true}';
  end if;
  if p_action in ('join','ready','start') then
    select * into r from public.arcade_rooms where code=upper(p_code) for update;
    if found and r.game_id='6nimmt' and r.settings ? 'rules' then
      if p_payload->'protocol' is distinct from '2'::jsonb then raise exception '이 방은 V2 하우스룰을 사용합니다. 페이지를 새로고침하세요.'; end if;
      if p_action='start' then
        perform set_config('arcade.nimmt_rules',(r.settings->'rules')::text,true);
        response:=arcade_private.arcade_command_game(p_action,p_code,p_payload);
        perform set_config('arcade.nimmt_rules',coalesce(prior,''),true);
        return response;
      end if;
    end if;
  end if;
  return arcade_private.arcade_command_game(p_action,p_code,p_payload);
end;
$$;

revoke execute on all functions in schema arcade_private from public,anon,authenticated;
