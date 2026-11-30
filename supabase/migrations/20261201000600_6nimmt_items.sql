create function arcade_private.nimmt_item_pool(raw jsonb,timed boolean)
returns jsonb language plpgsql immutable set search_path = ''
as $$
declare pool jsonb;
declare count_all integer;
declare count_unique integer;
begin
  if raw is null then return '[]'; end if;
  if jsonb_typeof(raw) is distinct from 'array' then raise exception '아이템 목록을 확인하세요.'; end if;
  select count(*),count(distinct key),coalesce(jsonb_agg(key order by pos) filter (where key<>'steal' or timed),'[]')
  into count_all,count_unique,pool from jsonb_array_elements_text(raw) with ordinality as e(key,pos)
  where key in ('mind','foresight','blackout','steal','shield','change','swap','trap','seal','gamble');
  if count_all<>jsonb_array_length(raw) or count_unique<>count_all or jsonb_array_length(pool)<2 then
    raise exception '이 모드에서 사용할 수 있는 아이템을 두 종류 이상 선택하세요.';
  end if;
  return pool;
end;
$$;

alter function arcade_private.clean_settings(jsonb) rename to clean_settings_table;
create function arcade_private.clean_settings(p jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare valid jsonb:=arcade_private.clean_settings_table(p);
declare pool jsonb;
begin
  if not coalesce(p->'rules' ? 'items',false) then return valid; end if;
  pool:=arcade_private.nimmt_item_pool(p->'rules'->'items',coalesce((valid->>'selectionSeconds')::integer,0)>0);
  return jsonb_set(valid,'{rules,items}',pool);
end;
$$;

create function arcade_private.nimmt_active_effects(s jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_agg(effect),'[]') from jsonb_array_elements(s#>'{itemState,effects}') effect
  where effect->'turn'=s->'round'
$$;

create function arcade_private.nimmt_blackout(s jsonb,chair integer)
returns bigint language sql immutable set search_path = ''
as $$
  select case when s->>'phase'='pick' and exists (
    select 1 from jsonb_array_elements(arcade_private.nimmt_active_effects(s)) e
    where e->>'key'='blackout' and (e->>'seat')::integer<>chair)
    then (s->>'turnStartedAt')::bigint+3000 end
$$;

create function arcade_private.nimmt_pick_deadline(s jsonb,chair integer)
returns bigint language sql immutable set search_path = ''
as $$
  select case when s->>'deadline' is null then null
    when s->>'phase'<>'pick' then (s->>'deadline')::bigint
    else greatest((s->>'opensAt')::bigint+3000,(s->>'deadline')::bigint-3000*(
      select count(*) from jsonb_array_elements(arcade_private.nimmt_active_effects(s)) e
      where e->>'key'='steal' and (e->>'target')::integer=chair)) end
$$;

create function arcade_private.nimmt_item_apply(s jsonb,chair integer,request jsonb,at_ms bigint)
returns jsonb language plpgsql set search_path = ''
as $$
declare inventory jsonb:=s#>'{itemState,hands}'->chair;
declare key text:=request->>'key';
declare turn_no integer:=(s->>'round')::integer;
declare p text:=chair::text;
declare target integer;
declare card integer;
declare row_index integer;
declare rival integer;
declare pool jsonb;
declare replaced jsonb;
declare private_cards jsonb;
declare public_event jsonb;
declare scheduled boolean:=key in ('blackout','steal','seal');
begin
  if key is null or s->>'phase' is distinct from 'pick' or request->'round' is distinct from s->'round'
    or not coalesce(inventory @> to_jsonb(key),false)
    or coalesce((s->'itemState'->'used'->>chair)::integer,3)>=3
    or (s->'itemState'->'last'->>chair)::integer=turn_no
    or arcade_private.nimmt_pick_deadline(s,chair)<=at_ms
    or exists (select 1 from jsonb_array_elements(arcade_private.nimmt_active_effects(s)) e
      where e->>'key'='seal' and (e->>'target')::integer=chair) then
    raise exception '현재 사용할 수 없는 아이템입니다.';
  end if;
  if (key='change')=(s->'picks'->chair='null') then
    raise exception '카드를 확정할 수 있는 아이템 사용 단계를 확인하세요.';
  end if;
  if scheduled and turn_no%10=0 then raise exception '이번 라운드에는 다음 턴이 없습니다.'; end if;
  if key in ('mind','foresight','swap','seal','steal') then
    if jsonb_typeof(request->'target') is distinct from 'number' or request->>'target' !~ '^[0-5]$' then
      raise exception '다른 플레이어를 선택하세요.';
    end if;
    target:=(request->>'target')::integer;
    if target=chair or target>=jsonb_array_length(s->'players') then raise exception '다른 플레이어를 선택하세요.'; end if;
  end if;
  if key in ('swap','change') then
    if jsonb_typeof(request->'card') is distinct from 'number' or request->>'card' !~ '^[0-9]{1,3}$'
      or not ((s->'hands'->chair) @> (request->'card')) or request->'card'=s->'picks'->chair then
      raise exception '보유한 미제출 카드를 선택하세요.';
    end if;
    card:=(request->>'card')::integer;
  end if;
  if key='trap' then
    if jsonb_typeof(request->'row') is distinct from 'number' or request->>'row' !~ '^[0-5]$'
      or (request->>'row')::integer>=jsonb_array_length(s->'rows') then raise exception '유효한 줄을 선택하세요.'; end if;
    row_index:=(request->>'row')::integer;
  end if;

  public_event:=jsonb_strip_nulls(jsonb_build_object('key',key,'seat',chair,'turn',turn_no,'target',target,'row',row_index));
  case key
    when 'mind' then
      select jsonb_agg(value) into private_cards from (
        select value from jsonb_array_elements(s->'hands'->target) order by random() limit 2
      ) sample;
      if private_cards is null then raise exception '상대에게 확인할 카드가 없습니다.'; end if;
    when 'foresight' then
      if s->'picks'->target='null' then raise exception '아직 미제출입니다. 잠시 후 시도하거나 취소하세요.'; end if;
      private_cards:=jsonb_build_array(s->'picks'->target);
    when 'change' then
      s:=jsonb_set(s,array['picks',p],to_jsonb(card));
    when 'swap' then
      select jsonb_agg(value) into pool from jsonb_array_elements(s->'hands'->target)
        where value is distinct from s->'picks'->target;
      if pool is null then raise exception '상대에게 교환할 미제출 카드가 없습니다.'; end if;
      rival:=(pool->>floor(random()*jsonb_array_length(pool))::integer)::integer;
      select jsonb_agg(value order by value::integer) into replaced
        from jsonb_array_elements((s->'hands'->chair)||to_jsonb(rival)) where value<>to_jsonb(card);
      s:=jsonb_set(s,array['hands',p],replaced);
      select jsonb_agg(value order by value::integer) into replaced
        from jsonb_array_elements((s->'hands'->target)||to_jsonb(card)) where value<>to_jsonb(rival);
      s:=jsonb_set(s,array['hands',target::text],replaced);
    else
      s:=jsonb_set(s,'{itemState,effects}',(s#>'{itemState,effects}')||
        jsonb_set(public_event,'{turn}',to_jsonb(turn_no+case when scheduled then 1 else 0 end)));
  end case;
  if private_cards is not null then
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('card',value,'points',s->'penalties'->(value #>> '{}'))))
      into private_cards from jsonb_array_elements(private_cards);
    s:=jsonb_set(s,array['itemState','insights',p],jsonb_build_object('key',key,'target',target,'cards',private_cards));
  end if;
  select (i-1)::integer into rival from jsonb_array_elements_text(inventory) with ordinality as v(value,i)
    where value=key order by i limit 1;
  s:=jsonb_set(s,array['itemState','hands',p],inventory-rival);
  s:=jsonb_set(s,array['itemState','used',p],to_jsonb((s->'itemState'->'used'->>chair)::integer+1));
  s:=jsonb_set(s,array['itemState','last',p],to_jsonb(turn_no));
  return jsonb_set(s,'{itemEvents}',(s->'itemEvents')||public_event);
end;
$$;

create function arcade_private.nimmt_deal_items(s jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare inventory jsonb;
declare hands jsonb:='[]';
declare zeroes jsonb;
declare nulls jsonb;
declare pool jsonb:=s->'rules'->'items';
declare size integer:=jsonb_array_length(s->'players');
begin
  if pool is null then return s; end if;
  for i in 1..size loop
    select jsonb_agg(value) into inventory from (select value from jsonb_array_elements(pool) order by random() limit 2) choices;
    hands:=hands||jsonb_build_array(inventory);
  end loop;
  select jsonb_agg(0),jsonb_agg(null::integer) into zeroes,nulls from generate_series(1,size);
  return s||jsonb_build_object('itemEvents','[]'::jsonb,'itemState',
    jsonb_build_object('hands',hands,'used',zeroes,'last',nulls,'insights',nulls,'effects','[]'::jsonb));
end;
$$;

create function arcade_private.nimmt_start_items(s jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare prior jsonb;
declare pool jsonb:=s->'rules'->'items';
declare turn_no integer:=(s->>'round')::integer;
declare size integer:=jsonb_array_length(s->'players');
declare effects jsonb;
declare inventory jsonb;
declare nulls jsonb;
begin
  if pool is null then return s; end if;
  if not (s ? 'itemState') then s:=arcade_private.nimmt_deal_items(s); end if;
  prior:=s->'itemState';
  select coalesce(jsonb_agg(effect),'[]') into effects from jsonb_array_elements(prior->'effects') effect
    where (effect->>'turn')::integer>=turn_no;
  select jsonb_agg(null::integer) into nulls from generate_series(1,size);
  prior:=prior||jsonb_build_object('effects',effects,'insights',nulls);
  if turn_no%10=5 and (prior->>'grantedAt')::integer is distinct from turn_no then
    for i in 0..size-1 loop
      inventory:=(prior->'hands'->i)||(pool->floor(random()*jsonb_array_length(pool))::integer);
      prior:=jsonb_set(prior,array['hands',i::text],inventory);
    end loop;
    prior:=prior||jsonb_build_object('grantedAt',turn_no);
  end if;
  return (s-'deadline'-'opensAt')||jsonb_build_object('itemState',prior,'turnStartedAt',arcade_private.now_ms());
end;
$$;

-- Auto-use gets public scores, the public table (unless blacked out), and the current seat's inventory and cards only.
create function arcade_private.nimmt_npc_item(hand jsonb,inventory jsonb,rows jsonb,scores jsonb,
  chair integer,difficulty text,turn_no integer,timed boolean,picked jsonb)
returns jsonb language plpgsql volatile set search_path = ''
as $$
declare key text;
declare target integer;
declare row_index integer;
declare threats boolean;
declare observed integer;
declare deficit integer;
declare rank integer:=case difficulty when 'easy' then 1 when 'lv1' then 1 when 'lv2' then 2
  when 'lv4' then 4 when 'hard' then 5 when 'lv5' then 5 else 3 end;
declare worth integer;
begin
  select (i-1)::integer into target from jsonb_array_elements_text(scores) with ordinality as a(score,i)
    where (i-1)::integer<>chair order by score::integer,i limit 1;
  select (i-1)::integer,jsonb_array_length(row)>=4 into row_index,threats
    from jsonb_array_elements(rows) with ordinality as a(row,i)
    order by jsonb_array_length(row) desc,i limit 1;
  select (i-1)::integer into observed from jsonb_array_elements(picked) with ordinality as a(used,i)
    where used='true' and (i-1)::integer<>chair order by i limit 1;
  deficit:=(scores->>chair)::integer-(select min(n::integer) from jsonb_array_elements_text(scores) n);
  if rank=2 and random()>.63 then return null; end if;
  select item,priority into key,worth from (
    select value as item,case value when 'shield' then case when threats then 10 else 5 end
      when 'mind' then 5 when 'foresight' then 6 when 'blackout' then (case when timed then 4 else 2 end)+case when rank=5 and turn_no%10<9 and threats then 3 else 0 end
      when 'steal' then case when timed then 6 else 0 end when 'trap' then case when threats then 8 else 3 end-case when rank=5 and not threats then 2 else 0 end
      when 'seal' then 3+case when rank>=4 and turn_no%10<9 and deficit>10 then 3 else 0 end when 'swap' then case when (hand->>0)::integer<8 then 8 else 2 end
      when 'gamble' then case when (rows->0->>0)::integer<(hand->>-1)::integer then 7 else 1 end else 0 end as priority
    from jsonb_array_elements_text(inventory)
    where value<>'change' and (value<>'foresight' or observed is not null) and (turn_no%10<>0 or value not in ('blackout','steal','seal'))
  ) options order by case when rank=1 then random() else -priority end limit 1;
  if key is null or rank>=3 and turn_no%10<5 and worth<(case rank when 5 then 6 else 5 end) then return null; end if;
  return jsonb_build_object('key',key,'round',turn_no,'target',case when key='foresight' then observed else target end,'row',row_index,'card',hand->0);
end;
$$;

create function arcade_private.nimmt_try_npc_item(s jsonb,chair integer,difficulty text,at_ms bigint)
returns jsonb language plpgsql set search_path = ''
as $$
declare request jsonb;
declare blind boolean:=coalesce(arcade_private.nimmt_blackout(s,chair)<=at_ms,false);
begin
  if not (s ? 'itemState') then return s; end if;
  request:=arcade_private.nimmt_npc_item(s->'hands'->chair,s->'itemState'->'hands'->chair,
    case when blind then '[]'::jsonb else s->'rows' end,s->'scores',chair,difficulty,(s->>'round')::integer,
    coalesce((s->>'timed')::boolean,false),(select jsonb_agg(value<>'null'::jsonb order by i) from jsonb_array_elements(s->'picks') with ordinality as p(value,i)));
  if request is null then return s; end if;
  return arcade_private.nimmt_item_apply(s,chair,request,at_ms);
exception when raise_exception then return s;
end;
$$;

create or replace function arcade_private.nimmt_npc_seat(s jsonb,chair integer,difficulty text)
returns integer language plpgsql volatile set search_path = ''
as $$
declare hand jsonb:=s->'hands'->chair;
declare insight jsonb:=s->'itemState'->'insights'->chair->'cards';
declare known jsonb;
begin
  if arcade_private.nimmt_blackout(s,chair)<=arcade_private.now_ms() then
    return (hand->>floor(random()*jsonb_array_length(hand))::integer)::integer;
  end if;
  select coalesce(jsonb_agg(info->'card'),'[]') into known from jsonb_array_elements(insight) info;
  return arcade_private.nimmt_ai_seeded(hand,difficulty,s->'rows',s->'seen',jsonb_array_length(s->'players')-1,
    1+floor(random()*2147483646)::integer,coalesce((s->'rules'->>'capacity')::integer,5),
    arcade_private.nimmt_visible_points(s->'penalties',hand||(s->'seen')||arcade_private.nimmt_visible_cards(s->'rows')||known),
    (1+(s->'rules'->>'penaltyMax')::integer)/2.0,s->'scores',chair,((s->>'round')::integer-1)%10+1);
end;
$$;

create or replace function arcade_private.nimmt_begin(s jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare picks jsonb;
declare difficulty text;
declare seats integer:=jsonb_array_length(s->'players');
begin
  select jsonb_agg(null::integer) into picks from generate_series(1,seats);
  s:=s||jsonb_build_object('phase','pick','picks',picks,'reveal','[]'::jsonb,'queue','[]'::jsonb);
  s:=arcade_private.nimmt_start_items(s);
  for chair in 0..seats-1 loop
    difficulty:=s->'players'->chair->>'level';
    if difficulty='human' then continue; end if;
    s:=arcade_private.nimmt_try_npc_item(s,chair,difficulty,arcade_private.now_ms());
    s:=jsonb_set(s,array['picks',chair::text],to_jsonb(arcade_private.nimmt_npc_seat(s,chair,difficulty)));
  end loop;
  return s;
end;
$$;

alter function arcade_private.nimmt_record(jsonb,integer,boolean) rename to nimmt_record_base;
create function arcade_private.nimmt_record(s jsonb,row_index integer,forced boolean)
returns jsonb language plpgsql set search_path = ''
as $$
declare updated jsonb:=arcade_private.nimmt_record_base(s,row_index,forced);
declare base integer:=(updated->'events'->-1->>'penalty')::integer;
declare chair integer:=(updated->'events'->-1->>'seat')::integer;
declare previous integer:=(s->'scores'->>chair)::integer;
declare effects jsonb:=arcade_private.nimmt_active_effects(s);
declare shield integer;
declare traps integer;
declare gamble integer;
declare penalty integer;
declare scores jsonb;
declare event jsonb;
begin
  if not (s ? 'itemState') then return updated; end if;
  select case when count(*) filter (where e->>'key'='shield' and (e->>'seat')::integer=chair)>0 then least(3,base) else 0 end,
    case when base>0 then 2*count(*) filter (where e->>'key'='trap' and (e->>'row')::integer=row_index) else 0 end,
    case when count(*) filter (where e->>'key'='gamble' and (e->>'seat')::integer=chair)>0 then (case when base>0 then 2 else -2 end) else 0 end
  into shield,traps,gamble from jsonb_array_elements(effects) e;
  if traps>0 then
    select coalesce(jsonb_agg(e),'[]') into effects from jsonb_array_elements(s#>'{itemState,effects}') e
      where not (e->>'key'='trap' and (e->>'row')::integer=row_index and e->'turn'=s->'round');
    updated:=jsonb_set(updated,'{itemState,effects}',effects);
  end if;
  penalty:=greatest(-previous,base-shield+traps+gamble);
  scores:=jsonb_set(updated->'scores',array[chair::text],to_jsonb(previous+penalty));
  event:=updated->'events'->-1||jsonb_build_object('base',base,'penalty',penalty,'scores',scores,
    'modifiers',jsonb_build_object('penalty',penalty,'shield',shield,'trap',traps,'gamble',gamble));
  return updated||jsonb_build_object('scores',scores,'events',jsonb_set(updated->'events','{-1}',event));
end;
$$;
create or replace function arcade_private.nimmt_deal(match_id uuid,players jsonb,variant jsonb,turn integer,scores jsonb)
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
    'seen','[]'::jsonb,'events','[]'::jsonb,'timed',coalesce((variant->>'timed')::boolean,false));
  if variant is not null then state:=state||jsonb_build_object('rules',variant); end if;
  if maximum is not null then
    select jsonb_object_agg(n,1+floor(random()*maximum)::integer) into points from generate_series(1,104) n;
    state:=state||jsonb_build_object('penalties',points,'dealPenalties',
      jsonb_build_array(arcade_private.nimmt_visible_points(points,arcade_private.nimmt_visible_cards(rows))));
  end if;
  return arcade_private.nimmt_begin(state);
end;
$$;

create or replace function arcade_private.nimmt_new_deal(s jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare fresh jsonb:=arcade_private.nimmt_deal((s->>'id')::uuid,s->'players',s->'rules',(s->>'round')::integer+1,s->'scores');
begin
  if fresh ? 'dealPenalties' then
    fresh:=jsonb_set(fresh,'{dealPenalties}',coalesce(s->'dealPenalties','[]')||(fresh->'dealPenalties'));
  end if;
  if fresh ? 'itemEvents' then
    fresh:=jsonb_set(fresh,'{itemEvents}',coalesce(s->'itemEvents','[]')||(fresh->'itemEvents'));
  end if;
  return fresh||jsonb_build_object('totalRounds',s->'totalRounds','roundReady','[]'::jsonb,
    'initialRows',s->'initialRows','deals',s->'deals'||jsonb_build_array(fresh->'rows'),
    'events',s->'events','substitutes',s->'substitutes');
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
      if s->'picks'->i is distinct from 'null'::jsonb or not (substitute or coalesce(arcade_private.nimmt_pick_deadline(s,i)<=at_ms,false)) then continue; end if;
      if substitute then
        s:=arcade_private.nimmt_try_npc_item(s,i,'lv3',at_ms);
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
    select seat into actor_seat from public.arcade_player_states where match_id=r.active_match and user_id=uid;
    if not found then raise exception '실제 플레이어만 입력할 수 있습니다.'; end if;
    if coalesce(arcade_private.nimmt_pick_deadline(s,actor_seat)<=at_ms,false) then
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
        perform set_config('arcade.nimmt_rules',((r.settings->'rules')||jsonb_build_object('timed',coalesce((r.settings->>'selectionSeconds')::integer,0)>0))::text,true);
        response:=arcade_private.arcade_command_game(p_action,p_code,p_payload);
        perform set_config('arcade.nimmt_rules',coalesce(prior,''),true);
        return response;
      end if;
    end if;
  end if;
  return arcade_private.arcade_command_game(p_action,p_code,p_payload);
end;
$$;


alter function arcade_private.nimmt_clock(jsonb,jsonb,jsonb,bigint) rename to nimmt_clock_base;
create function arcade_private.nimmt_clock(s jsonb,prior jsonb,settings jsonb,at_ms bigint)
returns jsonb language plpgsql set search_path = ''
as $$
declare updated jsonb:=arcade_private.nimmt_clock_base(s,prior,settings,at_ms);
begin
  if (s ? 'itemState') and s->>'phase'='pick'
    and (prior is null or prior->'round' is distinct from s->'round' or prior->>'phase'<>'pick') then
    return jsonb_set(updated,'{turnStartedAt}',to_jsonb(at_ms));
  end if;
  return updated;
end;
$$;

alter function arcade_private.nimmt_timing(jsonb,uuid,bigint) rename to nimmt_timing_base;
create function arcade_private.nimmt_timing(s jsonb,viewer uuid,at_ms bigint)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare base jsonb:=arcade_private.nimmt_timing_base(s,viewer,at_ms);
declare actor integer;
declare next_deadline bigint;
begin
  if not (s ? 'itemState') then return base; end if;
  select (i-1)::integer into actor from jsonb_array_elements(s->'players') with ordinality as p(player,i)
    where player->>'id'=viewer::text and player->>'level'='human';
  if s->>'phase'='pick' then
    select min(arcade_private.nimmt_pick_deadline(s,(i-1)::integer)) into next_deadline
      from jsonb_array_elements(s->'picks') with ordinality as p(pick,i) where pick='null';
  end if;
  return base||jsonb_build_object('ownDeadline',arcade_private.nimmt_pick_deadline(s,actor),
    'nextInputDeadline',next_deadline,'blackoutAt',arcade_private.nimmt_blackout(s,actor));
end;
$$;

create function arcade_private.nimmt_item_view(s jsonb,view jsonb,at_ms bigint)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare chair integer:=(view->'own'->>'seat')::integer;
declare masked jsonb;
begin
  view:=jsonb_set(view,'{rules}',(s->'rules')-'timed');
  if chair is null or not (s ? 'itemState') then return view; end if;
  view:=view||jsonb_build_object('effects',arcade_private.nimmt_active_effects(s),'itemEvents',s->'itemEvents',
    'own',(view->'own')||jsonb_build_object('items',s->'itemState'->'hands'->chair,'itemsUsed',s->'itemState'->'used'->chair,
      'itemUsedThisTurn',coalesce(s->'itemState'->'last'->chair=s->'round',false),'insight',s->'itemState'->'insights'->chair));
  if arcade_private.nimmt_blackout(s,chair)<=at_ms then
    select jsonb_agg((select jsonb_agg(null::integer) from generate_series(1,jsonb_array_length(row))) order by i)
      into masked from jsonb_array_elements(s->'rows') with ordinality as r(row,i);
    view:=view||jsonb_build_object('rows',masked,'penalties',
      arcade_private.nimmt_visible_points(s->'penalties',s->'hands'->chair));
  end if;
  return view;
end;
$$;

alter function arcade_private.room_command(text,text,jsonb) rename to room_command_rules;
create function arcade_private.room_command(p_action text,p_code text,p_payload jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare r public.arcade_rooms;
declare uid uuid:=auth.uid();
declare chair integer;
declare s jsonb;
declare at_ms bigint;
declare event jsonb;
begin
  if p_action is distinct from 'item' then return arcade_private.room_command_rules(p_action,p_code,p_payload); end if;
  select * into r from public.arcade_rooms where code=upper(p_code) for update;
  if not found or r.game_id<>'6nimmt' or r.status<>'playing' or r.active_match::text is distinct from p_payload->>'matchId'
    or r.updated_at<=now()-interval '24 hours' or not public.arcade_is_member(r.id) then
    raise exception '현재 게임에서 아이템을 사용할 수 없습니다.';
  end if;
  select seat into chair from public.arcade_player_states where match_id=r.active_match and user_id=uid;
  if not found or exists (select 1 from arcade_private.nimmt_leases where match_id=r.active_match and user_id=uid and expires_at<=arcade_private.now_ms()) then
    raise exception '좌석에 다시 접속한 뒤 아이템을 사용하세요.';
  end if;
  at_ms:=arcade_private.now_ms();
  s:=arcade_private.nimmt_item_apply(arcade_private.nimmt_load(r.active_match),chair,p_payload,at_ms);
  event:=s->'itemEvents'->-1;
  insert into public.arcade_turn_actions(match_id,round,seat,action,ordinal,payload)
    values(r.active_match,(s->>'round')::integer,chair,'item',0,event);
  perform arcade_private.nimmt_store(r.active_match,s);
  update public.arcade_rooms set revision=revision+1,updated_at=now() where id=r.id returning * into r;
  return arcade_private.room_view(r,uid);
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
      match_view:=arcade_private.nimmt_item_view(s,match_view,at_ms);
    end if;
  end if;
  return arcade_private.room_view(r,uid) || jsonb_build_object('match',match_view);
end;
$$;

create or replace function public.arcade_command(p_action text,p_code text default null,p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare response jsonb;
declare old_context text := current_setting('arcade.in_command',true);
begin
  perform set_config('arcade.in_command','yes',true);
  response := arcade_private.room_command(p_action,p_code,p_payload-'_usage');
  perform set_config('arcade.in_command',coalesce(old_context,''),true);
  perform arcade_private.usage_rpc(response,false,p_action in ('start','pick','take','pulse','withdraw','round-ready','close','item'));
  if p_payload ? '_usage' then
    perform arcade_private.usage_sample(response->>'game',(response->>'id')::uuid,p_payload->'_usage');
  end if;
  return response;
end;
$$;

create function arcade_private.nimmt_npc_change(s jsonb,chair integer,at_ms bigint)
returns jsonb language plpgsql set search_path = ''
as $$
declare committed integer:=(s->'picks'->>chair)::integer;
declare difficulty text:=s->'players'->chair->>'level';
declare capacity integer:=(s->'rules'->>'capacity')::integer;
declare traps integer[];
declare chosen integer;
declare wild boolean:=difficulty in ('easy','lv1') and random()<.15;
begin
  if committed is null or not coalesce(s->'itemState'->'hands'->chair @> '"change"'::jsonb,false)
    or arcade_private.nimmt_blackout(s,chair)<=at_ms then return s; end if;
  select coalesce(array_agg((e->>'row')::integer),'{}') into traps
    from jsonb_array_elements(arcade_private.nimmt_active_effects(s)) e where e->>'key'='trap';
  if not wild and not (arcade_private.nimmt_target(s->'rows',committed)=any(traps)) then return s; end if;
  select card into chosen from (
    select n::integer as card,arcade_private.nimmt_target(s->'rows',n::integer) as target
    from jsonb_array_elements_text(s->'hands'->chair) n where n::integer<>committed
  ) candidates where wild or (target>=0 and not(target=any(traps)) and jsonb_array_length(s->'rows'->target)<capacity)
  order by random() limit 1;
  if chosen is null then return s; end if;
  return arcade_private.nimmt_item_apply(s,chair,
    jsonb_build_object('key','change','round',s->'round','card',chosen),at_ms);
exception when raise_exception then return s;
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
  if picks @> '[null]'::jsonb then
    if s ? 'itemState' then
      for chair in 0..jsonb_array_length(s->'players')-1 loop
        if s->'players'->chair->>'level'<>'human' or s->'substitutes'->chair='true' then
          s:=arcade_private.nimmt_npc_change(s,chair,arcade_private.now_ms());
        end if;
      end loop;
    end if;
    return s;
  end if;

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

revoke execute on all functions in schema arcade_private from public,anon,authenticated;
