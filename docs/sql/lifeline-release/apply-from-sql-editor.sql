-- Apply once in the existing MY ARCADE project's Supabase SQL Editor.
-- See docs/lifeline-online-release.md before running this file.
-- SQL bodies are from the reviewed candidates. One outer transaction owns
-- the DDL and its migration history entries.
begin;
set local lock_timeout = '5s';

do $lifeline_release$
declare
  migration_sql text;
  expected_versions constant text[] := array[
    '20261129000100', '20261129000200', '20261129000300',
    '20261130000100', '20261130000200', '20261130000300',
    '20261130000400', '20261130000500', '20261201000100',
    '20261201000200', '20261201000300', '20261201000400',
    '20261201000500', '20261201000600', '20261201000700'
  ];
begin
  lock table supabase_migrations.schema_migrations in exclusive mode nowait;
  if (select array_agg(version order by version) from supabase_migrations.schema_migrations)
      is distinct from expected_versions then
    raise exception 'Expected the 15 baseline migration versions. Stop and check migration history.';
  end if;

  -- Keep a room from starting between the active-game check and the DDL.
  lock table public.arcade_rooms, public.arcade_matches in access exclusive mode nowait;
  if exists (
    select 1 from public.arcade_rooms
    where status = 'playing' and active_match is not null and closed_at is null
      and updated_at > now() - interval '24 hours'
  ) then
    raise exception 'There is an active game. Wait for it to finish before applying the release.';
  end if;
  if exists (
    select 1 from public.arcade_matches m left join public.arcade_rooms r on r.id = m.room_id
    where r.id is null or r.game_id <> m.game_id
  ) or exists (
    select 1 from public.arcade_rooms r left join public.arcade_matches m on m.id = r.active_match
    where r.active_match is not null and (m.id is null or m.room_id <> r.id or m.game_id <> r.game_id)
  ) then
    raise exception 'Existing room and match records disagree. Stop and check preflight.';
  end if;

  migration_sql := $migration_20261201000800$
-- Review draft. Keep outside supabase/migrations until deployment is authorized.
-- Before promotion, query existing rows for a room/game or active-match mismatch.
-- Do not rewrite previous migrations or silently repair existing rows.

alter table public.arcade_rooms
  add constraint arcade_rooms_id_game_unique unique (id, game_id);
alter table public.arcade_matches
  add constraint arcade_matches_id_room_unique unique (id, room_id),
  add constraint arcade_matches_room_game_fk foreign key (room_id, game_id)
    references public.arcade_rooms (id, game_id) on delete cascade not valid;
alter table public.arcade_rooms
  add constraint arcade_rooms_active_match_room_fk foreign key (active_match, id)
    references public.arcade_matches (id, room_id) deferrable initially deferred not valid;

-- Shared context for a future game-scoped RPC. Keep the room locked for
-- mutations and call it only inside the existing authenticated wrapper.
-- Join still needs its own invite, phase, capacity and profile validation.
create function arcade_private.resolve_game_room(
  p_code text, p_expected_game text, p_require_member boolean, p_lock boolean
)
returns public.arcade_rooms
language plpgsql set search_path = ''
as $$
declare
  r public.arcade_rooms;
begin
  if auth.uid() is null then
    raise exception '로그인이 필요합니다.' using errcode = '42501';
  end if;
  if p_lock then
    select * into r from public.arcade_rooms where code = upper(p_code) for update;
  else
    select * into r from public.arcade_rooms where code = upper(p_code);
  end if;

  if r.id is null or r.closed_at is not null or r.updated_at <= now() - interval '24 hours'
    or (p_expected_game is not null and r.game_id <> p_expected_game)
    or (p_require_member and not public.arcade_is_member(r.id)) then
    raise exception '방을 찾을 수 없거나 참가하지 않았습니다.' using errcode = 'P0002';
  end if;
  return r;
end;
$$;

revoke all on function arcade_private.resolve_game_room(text,text,boolean,boolean)
  from public, anon, authenticated;

create or replace function public.arcade_reaction_access(p_topic text,p_write boolean)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case
    when auth.uid() is null or p_topic is null or
      p_topic !~ '^arcade-reaction:[0-9a-f-]{36}:[0-9a-f-]{36}:[0-9a-f-]{36}$' then false
    else exists (
      select 1 from public.arcade_rooms r
      join public.arcade_members m on m.room_id=r.id and m.user_id::text=split_part(p_topic,':',4)
      where r.id::text=split_part(p_topic,':',2) and r.active_match::text=split_part(p_topic,':',3)
        and r.status='playing' and r.closed_at is null and r.updated_at > now() - interval '24 hours'
        and public.arcade_is_member(r.id)
        and (not p_write or m.user_id=auth.uid())
    )
  end
$$;

-- Private channels require a Broadcast read check when joining even if the browser
-- only subscribes to Presence and Postgres Changes. Keep publication write access separate.
create policy arcade_room_channel_read on realtime.messages for select to authenticated
  using (extension='broadcast' and exists (
    select 1 from public.arcade_rooms r
    where 'arcade:'||r.id::text=(select realtime.topic())
      and r.closed_at is null and r.updated_at>now()-interval '24 hours'
      and public.arcade_is_member(r.id)
  ));

-- Validate in a separate approved migration after checking legacy data and locks.
-- alter table public.arcade_matches validate constraint arcade_matches_room_game_fk;
-- alter table public.arcade_rooms validate constraint arcade_rooms_active_match_room_fk;
$migration_20261201000800$;
  execute migration_sql;
  insert into supabase_migrations.schema_migrations (version, name, statements)
    values ('20261201000800', 'arcade_multi_game', array[migration_sql]);

  migration_sql := $migration_20261201000900$
-- Review against the deployed ARCADE CORE migrations on an isolated database.
-- The earlier Linkline draft is the source for the room, lease and projection handlers.

create function arcade_private.lifeline_defaults() returns jsonb
language sql immutable set search_path='' as $$
  select '{"first":1,"last":72,"handSizes":[6,5,4,4,4],"refill":"end",
    "lines":3,"rises":1,"falls":1,"relay":true,"anchors":[0,36,73],
    "rise":"strict","fall":"strict","reverse":true,"reverseGap":6,"reverseMode":"within",
    "relayParity":"different","relayGap":12,"min":1,"max":3,"unlimited":false,"emptyMin":1,"turnEnd":"manual",
    "charging":true,"initialCharge":1,"maxCharge":3,"chargeGain":"relay","reverseCost":true,
    "signaling":true,"signalLimit":1,"timed":false,"seconds":60}'::jsonb;
$$;

create function arcade_private.lifeline_integer(value jsonb, low integer, high integer) returns boolean
language sql immutable set search_path='' as $$
  select case when jsonb_typeof(value)='number' then
    (value::numeric between low and high) and value::numeric=trunc(value::numeric)
    else false end;
$$;

create function arcade_private.lifeline_kind(tops jsonb, charge integer, card integer, lane integer, rules jsonb)
returns text language sql immutable strict set search_path='' as $$
  select case
    when card not between (rules->'first')::integer and (rules->'last')::integer
         or lane not between 0 and (rules->'lines')::integer-1 then null
    when rules->'relay'='true' and lane=(rules->'rises')::integer then
      case when gap between 1 and (rules->'relayGap')::integer and
        (rules->>'relayParity'='any' or gap%2=case when rules->>'relayParity'='different' then 1 else 0 end) then 'relay' end
    when forward>0 or (forward=0 and direction='inclusive') then 'forward'
    when forward<0 and rules->'reverse'='true' and
      (rules->'charging'='false' or rules->'reverseCost'='false' or charge>0) and
      (case when rules->>'reverseMode'='exact' then gap=(rules->'reverseGap')::integer else gap<=(rules->'reverseGap')::integer end)
      then 'return'
  end
  from (select abs(card-(tops->lane)::integer) gap,
    (card-(tops->lane)::integer)*(case when lane<(rules->'rises')::integer then 1 else -1 end) forward,
    case when lane<(rules->'rises')::integer then rules->>'rise' else rules->>'fall' end direction) d;
$$;

create function arcade_private.lifeline_rules(options jsonb, seats integer) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
  s jsonb := arcade_private.lifeline_defaults();
  key text;
  item record;
  size integer;
  total integer;
  charge_possible boolean;
  reverse_between_cards boolean;
begin
  if jsonb_typeof(options) is distinct from 'object' then raise exception '규칙 설정을 확인하세요.'; end if;
  for key in select jsonb_object_keys(s) loop
    if options->key is not null and options->key<>'null' then s := jsonb_set(s,array[key],options->key); end if;
  end loop;
  for item in select * from (values ('first',-999,999),('last',-999,999),('lines',1,9),('rises',0,9),('falls',0,9),
    ('reverseGap',1,2000),('relayGap',1,2000),('min',1,30),('max',1,30),('emptyMin',1,30),
    ('initialCharge',0,30),('maxCharge',1,30),('signalLimit',1,20),('seconds',5,600)) n(name,lo,hi) loop
    if not arcade_private.lifeline_integer(s->item.name,item.lo,item.hi) then
      raise exception '규칙 숫자 범위를 확인하세요 (%).',item.name;
    end if;
  end loop;
  foreach key in array array['relay','reverse','unlimited','charging','reverseCost','signaling','timed'] loop
    if jsonb_typeof(s->key) is distinct from 'boolean' then raise exception '규칙 스위치를 확인하세요.'; end if;
  end loop;
  if (s->'first')::integer>(s->'last')::integer then raise exception '카드 범위를 확인하세요.'; end if;
  if (s->'rises')::integer+(s->'falls')::integer+(s->'relay')::boolean::integer<>(s->'lines')::integer then
    raise exception '상승, 하강, 교차 줄의 합이 전체 줄 수와 같아야 합니다.';
  end if;
  if jsonb_typeof(s->'anchors')<>'array' or jsonb_array_length(s->'anchors')<>(s->'lines')::integer or
     exists (select 1 from jsonb_array_elements(s->'anchors') a where not arcade_private.lifeline_integer(a,-1000,1000)) then
    raise exception '각 줄의 시작 수를 확인하세요.';
  end if;
  if jsonb_typeof(s->'handSizes')<>'array' or jsonb_array_length(s->'handSizes')<>5 or
     exists (select 1 from jsonb_array_elements(s->'handSizes') h where not arcade_private.lifeline_integer(h,1,30)) then
    raise exception '인원별 초기 손패를 확인하세요.';
  end if;
  size := (s->'handSizes'->(seats-1))::integer;
  total := (s->'last')::integer-(s->'first')::integer+1;
  if seats not between 1 and 5 or size*seats>total then
    raise exception '선택한 인원에게 나눠 줄 카드가 부족합니다.';
  end if;
  if s->>'refill' not in ('end','immediate','empty') or s->>'turnEnd' not in ('manual','automatic') or
     s->>'rise' not in ('strict','inclusive') or s->>'fall' not in ('strict','inclusive') or
     s->>'reverseMode' not in ('exact','within') or s->>'relayParity' not in ('different','same','any') or
     s->>'chargeGain' not in ('relay','forward','any') then raise exception '규칙 선택지를 확인하세요.'; end if;
  if s->'unlimited'='false' and (s->'max')::integer<greatest((s->'min')::integer,(s->'emptyMin')::integer) then
    raise exception '최대 제출 수는 두 최소 제출 수 이상이어야 합니다.';
  end if;
  if (s->'emptyMin')::integer>size or (s->>'refill'<>'immediate' and total<>seats*size and (s->'min')::integer>size) then
    raise exception '최소 제출 수를 충족할 수 있도록 초기 손패 또는 보충 방식을 조정하세요.';
  end if;
  if s->'charging'='true' and (s->'initialCharge')::integer>(s->'maxCharge')::integer then
    raise exception '초기 충전은 최대 충전 이하여야 합니다.';
  end if;
  if not exists (select 1 from generate_series((s->'first')::integer,(s->'last')::integer) n
    cross join generate_series(0,(s->'lines')::integer-1) lane
    where arcade_private.lifeline_kind(s->'anchors',case when s->'charging'='true' then (s->'initialCharge')::integer else 0 end,n,lane,s) is not null) then
    raise exception '시작 배치가 가능한 카드가 없습니다.';
  end if;
  charge_possible := s->'charging'='true' and ((s->'initialCharge')::integer>0 or s->>'chargeGain'<>'relay' or s->'relay'='true');
  reverse_between_cards := s->'reverse'='true' and (s->'charging'='false' or s->'reverseCost'='false' or charge_possible)
    and (s->>'reverseMode'='within' or (s->'reverseGap')::integer<total);
  if exists (
    with cards as materialized (select generate_series((s->'first')::integer,(s->'last')::integer) as card),
    openings as materialized (
      select lane,min(card) as low,max(card) as high from cards
        cross join generate_series(0,(s->'lines')::integer-1) lane
        where arcade_private.lifeline_kind(s->'anchors',charge_possible::integer,card,lane,s) is not null
        group by lane
    )
    select 1 from cards where not exists(select 1 from openings where case
      when s->'relay'='true' and lane=(s->'rises')::integer then
        s->>'relayParity'<>'same' or (card-(s->'anchors'->lane)::integer)%2=0
      when reverse_between_cards then true
      when lane<(s->'rises')::integer then card>=low
      else card<=high end)
  ) then raise exception '어느 줄에도 배치할 수 없는 카드가 있습니다.'; end if;
  return s;
end $$;

create function arcade_private.lifeline_settings(p jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
  humans integer;
  rules jsonb;
  npcs jsonb := coalesce(p->'npcs','[]');
  npc jsonb;
  name text;
  normalized jsonb := '[]';
begin
  if not arcade_private.lifeline_integer(coalesce(p->'humans','2'),1,5) or jsonb_typeof(npcs) is distinct from 'array' then
    raise exception '실제 플레이어와 NPC 좌석을 확인하세요.';
  end if;
  humans := coalesce(p->'humans','2')::integer;
  if humans+jsonb_array_length(npcs)>5 then raise exception '전체 좌석은 1–5명입니다.'; end if;
  for npc in select value from jsonb_array_elements(npcs) loop
    name := regexp_replace(coalesce(npc->>'name',''),'^[[:space:]]+|[[:space:]]+$','','g');
    if jsonb_typeof(npc->'name') is distinct from 'string' or char_length(name) not between 1 and 16 then
      raise exception 'NPC 이름은 1~16자로 입력하세요.';
    end if;
    normalized := normalized||jsonb_build_array(jsonb_build_object('name',name,'level','npc'));
  end loop;
  rules := arcade_private.lifeline_rules(coalesce(p->'rules','{}'),humans+jsonb_array_length(normalized));
  return jsonb_build_object('humans',humans,'npcs',normalized,'rules',rules,
    'selectionSeconds',case when rules->'timed'='true' then rules->'seconds' else '0'::jsonb end);
end $$;

insert into public.arcade_games(id,default_settings) values ('lifeline',arcade_private.lifeline_settings('{}'));
-- Install the server with new room creation paused until the approved rollout.
insert into arcade_private.creation_blocks(scope) values ('lifeline') on conflict do nothing;

create function arcade_private.lifeline_legal(tops jsonb, charge integer, hand jsonb, rules jsonb)
returns table(card integer,lane integer,kind text) language sql immutable set search_path='' as $$
  select c::integer,i,placed.kind
  from jsonb_array_elements(hand) with ordinality h(c,position) cross join generate_series(0,(rules->'lines')::integer-1) l(i)
  cross join lateral (select arcade_private.lifeline_kind(tops,charge,c::integer,i,rules) kind) placed
  where placed.kind is not null order by position,i;
$$;

create function arcade_private.lifeline_charge(rules jsonb, charge integer, kind text) returns integer
language sql immutable set search_path='' as $$
  select case when rules->'charging'='false' then 0 else least((rules->'maxCharge')::integer,charge
    - (kind='return' and rules->'reverseCost'='true')::integer + (rules->>'chargeGain' in ('any',kind))::integer) end;
$$;

create function arcade_private.lifeline_can_end(s jsonb) returns boolean
language sql immutable set search_path='' as $$
  select (s->'placed')::integer>0 and (s->'placed')::integer>=least(
    (s->'settings'->(case when jsonb_array_length(s->'deck')>0 then 'min' else 'emptyMin' end))::integer,
    (s->'placed')::integer+jsonb_array_length(s->'hands'->((s->'seat')::integer)));
$$;

create function arcade_private.lifeline_has_move(s jsonb) returns boolean
language sql immutable set search_path='' as $$
  select exists(select 1 from arcade_private.lifeline_legal(s->'tops',(s->'charge')::integer,s->'hands'->((s->'seat')::integer),s->'settings'));
$$;

create function arcade_private.lifeline_check(s jsonb, at_ms bigint) returns jsonb
language plpgsql immutable set search_path='' as $$
declare outcome text;
begin
  if jsonb_array_length(s->'history')=(s->'settings'->'last')::integer-(s->'settings'->'first')::integer+1 then outcome := 'cleared';
  elsif not arcade_private.lifeline_can_end(s) and not arcade_private.lifeline_has_move(s) then outcome := 'blocked';
  end if;
  if outcome is null then return s; end if;
  return s||jsonb_build_object('result',outcome,'ended',at_ms,'deadline',null);
end $$;

create function arcade_private.lifeline_deal(match_id uuid, players jsonb, rules jsonb, at_ms bigint, deck integer[])
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  hands jsonb := '[]';
  n integer := jsonb_array_length(players);
  size integer := (rules->'handSizes'->(n-1))::integer;
  remaining integer := cardinality(deck);
begin
  for seat in 1..n loop
    hands := hands||jsonb_build_array(to_jsonb(deck[remaining-size+1:remaining]));
    remaining := remaining-size;
  end loop;
  return arcade_private.lifeline_check(jsonb_build_object('id',match_id,'version',0,'players',players,'hands',hands,
    'deck',to_jsonb(deck[1:remaining]),'tops',rules->'anchors','charge',case when rules->'charging'='true' then rules->'initialCharge' else '0'::jsonb end,
    'turn',1,'seat',0,'placed',0,'history','[]'::jsonb,'signals','[]'::jsonb,'result',null,
    'started',at_ms,'ended',null,'settings',rules,'deadline',case when rules->'timed'='true' then at_ms+(rules->'seconds')::integer*1000 end),at_ms);
end $$;

create function arcade_private.lifeline_refill(s jsonb, seat integer) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
  deck jsonb := s->'deck';
  hand jsonb := s->'hands'->seat;
  count integer := jsonb_array_length(deck);
  size integer := (s->'settings'->'handSizes'->(jsonb_array_length(s->'players')-1))::integer;
begin
  while count>0 and jsonb_array_length(hand)<size loop
    count := count-1;
    hand := hand||jsonb_build_array(deck->count);
    deck := deck-count;
  end loop;
  return s||jsonb_build_object('deck',deck,'hands',jsonb_set(s->'hands',array[seat::text],hand));
end $$;

create function arcade_private.lifeline_end(s jsonb, at_ms bigint) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
  rules jsonb := s->'settings';
  seat integer := (s->'seat')::integer;
  turn integer := (s->'turn')::integer+1;
  n integer := jsonb_array_length(s->'players');
  signals jsonb;
begin
  if rules->>'refill'='end' or (rules->>'refill'='empty' and s->'hands'->seat='[]') then s := arcade_private.lifeline_refill(s,seat); end if;
  loop
    seat := (seat+1)%n;
    exit when s->'hands'->seat<>'[]';
  end loop;
  select coalesce(jsonb_agg(value order by i),'[]') into signals
    from jsonb_array_elements(s->'signals') with ordinality e(value,i) where (value->'turn')::integer>=turn-1;
  return arcade_private.lifeline_check(s||jsonb_build_object('seat',seat,'turn',turn,'placed',0,'signals',signals,
    'deadline',case when rules->'timed'='true' then at_ms+(rules->'seconds')::integer*1000 end),at_ms);
end $$;

create function arcade_private.lifeline_apply(s jsonb, actor integer, action text, req jsonb, at_ms bigint)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  seat integer := (s->'seat')::integer;
  turn integer := (s->'turn')::integer;
  version integer := (s->'version')::integer;
  rules jsonb := s->'settings';
  placed integer := (s->'placed')::integer;
  charge integer := (s->'charge')::integer;
  tops jsonb := s->'tops';
  hand jsonb := s->'hands'->seat;
  card integer;
  lane integer;
  position integer;
  kind text;
  message text;
begin
  if s->>'result' is not null or actor is null or actor not between 0 and jsonb_array_length(s->'players')-1 then
    raise exception '진행 중인 경기의 좌석을 확인하세요.';
  end if;
  if not arcade_private.lifeline_integer(req->'version',0,2147483647) or (req->'version')::integer is distinct from version then
    raise exception '상태가 바뀌었습니다.' using errcode='PT409';
  end if;
  if action='signal' then
    message := req->>'key';
    if rules->'signaling'='false' or message is null or message not in ('hold','use','help') or
      (message='help' and req->'lane' is distinct from 'null'::jsonb) or
      (message<>'help' and not arcade_private.lifeline_integer(req->'lane',0,(rules->'lines')::integer-1)) then
      raise exception '사용할 수 있는 협력 신호를 골라 주세요.';
    end if;
    if (select count(*) from jsonb_array_elements(s->'signals') e where (e->'seat')::integer=actor and (e->'turn')::integer=turn)
        >= (rules->'signalLimit')::integer then raise exception '이번 턴의 신호 한도에 도달했습니다.'; end if;
    s := jsonb_set(s,'{signals}',s->'signals'||jsonb_build_array(jsonb_build_object('seat',actor,'turn',turn,'key',message,'lane',req->'lane')));
  else
    if actor<>seat then raise exception '현재 차례인 좌석만 진행할 수 있습니다.'; end if;
    if action='place' then
      if not arcade_private.lifeline_integer(req->'card',(rules->'first')::integer,(rules->'last')::integer) or
        not arcade_private.lifeline_integer(req->'lane',0,(rules->'lines')::integer-1) then raise exception '배치할 카드와 줄을 확인하세요.'; end if;
      card := (req->'card')::integer;
      lane := (req->'lane')::integer;
      select (i-1)::integer into position from jsonb_array_elements(hand) with ordinality h(value,i) where value=to_jsonb(card);
      kind := arcade_private.lifeline_kind(tops,charge,card,lane,rules);
      if position is null or kind is null or (rules->'unlimited'='false' and placed>=(rules->'max')::integer) then
        raise exception '이 카드를 해당 줄에 놓을 수 없습니다.';
      end if;
      placed := placed+1;
      s := s||jsonb_build_object('history',s->'history'||jsonb_build_array(jsonb_build_object('seat',seat,'turn',turn,
        'lane',lane,'card',card,'kind',kind,'previous',tops->lane,'charge',charge)),
        'tops',jsonb_set(tops,array[lane::text],to_jsonb(card)), 'placed',placed,
        'hands',jsonb_set(s->'hands',array[seat::text],hand-position),'charge',arcade_private.lifeline_charge(rules,charge,kind));
      if rules->>'refill'='immediate' then s := arcade_private.lifeline_refill(s,seat); end if;
      s := arcade_private.lifeline_check(s,at_ms);
      if s->>'result' is null and rules->>'turnEnd'='automatic' and arcade_private.lifeline_can_end(s) and
        ((rules->'unlimited'='false' and placed>=(rules->'max')::integer) or not arcade_private.lifeline_has_move(s)) then
        s := arcade_private.lifeline_end(s,at_ms);
      end if;
    elsif action='end' then
      if not arcade_private.lifeline_can_end(s) then raise exception '턴을 마치려면 최소 제출 수를 채워야 합니다.'; end if;
      s := arcade_private.lifeline_end(s,at_ms);
    else raise exception '지원하지 않는 동작입니다.';
    end if;
  end if;
  return jsonb_set(s,'{version}',to_jsonb(version+1));
end $$;

create function arcade_private.lifeline_npc(tops jsonb, charge integer, hand jsonb, rules jsonb, signals jsonb, needs_another boolean)
returns jsonb language sql immutable set search_path='' as $$
  with moves as (
    select card,lane,kind,ordinal,abs(card-(tops->lane)::integer) as gap,
      arcade_private.lifeline_charge(rules,charge,kind) as next_charge
    from arcade_private.lifeline_legal(tops,charge,hand,rules) with ordinality m(card,lane,kind,ordinal)
  ), scored as (
    select m.*,
      (next_charge-charge)*4 +
      coalesce((select sum(case e->>'key' when 'hold' then -5 else 3 end) from jsonb_array_elements(signals) e
        where (e->>'lane')::integer=m.lane),0) +
      case kind when 'return' then 6+least(gap,12)*0.5 when 'relay' then 11-gap*0.35 else 9-gap*0.8 end -
      case when needs_another and not exists(select 1 from arcade_private.lifeline_legal(
        jsonb_set(tops,array[lane::text],to_jsonb(card)),next_charge,
        (select coalesce(jsonb_agg(value order by i),'[]') from jsonb_array_elements(hand) with ordinality h(value,i) where value<>to_jsonb(m.card)),rules))
        then 100 else 0 end as score
    from moves m
  )
  select jsonb_build_object('card',card,'lane',lane) from scored order by score desc,ordinal limit 1;
$$;

create function arcade_private.lifeline_view(s jsonb, viewer uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  own integer;
  players jsonb;
begin
  select coalesce(jsonb_agg(p||jsonb_build_object('count',jsonb_array_length(s->'hands'->(i::integer-1)),
    'substitute',coalesce((s->'leases'->>(p->>'id'))::bigint<=arcade_private.now_ms(),false)) order by i),'[]'),
    coalesce(max(i::integer-1) filter (where p->>'id'=viewer::text),-1)
  into players,own from jsonb_array_elements(s->'players') with ordinality as seats(p,i);
  return jsonb_build_object('id',s->'id','version',s->'version','players',players,'seat',s->'seat','placed',s->'placed',
    'turn',s->'turn','tops',s->'tops','charge',s->'charge','history',s->'history','signals',s->'signals',
    'settings',s->'settings','result',s->'result','started',s->'started','ended',s->'ended','deadline',s->'deadline',
    'remaining',jsonb_array_length(s->'deck'),'own',own,'serverNow',arcade_private.now_ms(),
    'hand',case when own>=0 and (s->'leases'->>viewer::text)::bigint>arcade_private.now_ms() then s->'hands'->own else '[]' end);
end $$;

create function arcade_private.lifeline_drive(s jsonb, at_ms bigint) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
  rules jsonb := s->'settings';
  seat integer;
  mine jsonb;
  move jsonb;
  placed integer;
  minimum integer;
  hand jsonb;
  timed_out boolean;
  remaining integer;
begin
  -- Each automatic turn submits at least one card before advancing.
  for step in 1..2*((rules->'last')::integer-(rules->'first')::integer+1) loop
    exit when s->>'result' is not null;
    seat := (s->'seat')::integer;
    mine := s->'players'->seat;
    timed_out := coalesce((s->>'deadline')::bigint<=at_ms,false);
    if mine->>'level'='human' and coalesce((s->'leases'->>(mine->>'id'))::bigint>at_ms,false) and not timed_out then exit; end if;
    move := null;
    if not arcade_private.lifeline_can_end(s) then
      placed := (s->'placed')::integer;
      hand := s->'hands'->seat;
      remaining := jsonb_array_length(s->'deck');
      minimum := least(placed+jsonb_array_length(hand),
        (rules->(case when remaining>0 then 'min' else 'emptyMin' end))::integer);
      if timed_out then
        select jsonb_build_object('card',card,'lane',lane) into move
          from arcade_private.lifeline_legal(s->'tops',(s->'charge')::integer,hand,rules) limit 1;
      else
        move := arcade_private.lifeline_npc(s->'tops',(s->'charge')::integer,hand,rules,
          (select coalesce(jsonb_agg(e),'[]') from jsonb_array_elements(s->'signals') e where (e->'seat')::integer<>seat),
          placed+1<minimum and (rules->>'refill'<>'immediate' or remaining=0));
      end if;
    end if;
    s := arcade_private.lifeline_apply(s,seat,case when move is null then 'end' else 'place' end,
      coalesce(move,'{}')||jsonb_build_object('version',s->'version'),at_ms);
  end loop;
  return s;
end $$;

create function arcade_private.lifeline_record_result(match_id uuid, s jsonb) returns void
language plpgsql set search_path='' as $$
begin
  insert into public.arcade_results(match_id,rankings) values(match_id,
    jsonb_build_object('result',s->'result','remaining',(s->'settings'->'last')::integer-(s->'settings'->'first')::integer+1-jsonb_array_length(s->'history')));
end $$;

create function arcade_private.lifeline_snapshot(r public.arcade_rooms,p_match boolean) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  uid uuid := auth.uid();
  s jsonb;
begin
  if uid is null or not public.arcade_is_member(r.id) then raise exception '이 방에 참가하세요.' using errcode='42501'; end if;
  if r.closed_at is not null then raise exception '방이 폐쇄되었습니다.' using errcode='PT410'; end if;
  if r.updated_at<=now()-interval '24 hours' then raise exception '방이 만료되었습니다.' using errcode='PT410'; end if;
  if p_match and r.active_match is not null then
    select state into s from public.arcade_matches where id=r.active_match and room_id=r.id and game_id='lifeline';
  end if;
  return arcade_private.room_view(r,uid)||jsonb_build_object('match',case when s is not null then arcade_private.lifeline_view(s,uid) end);
end $$;

create function arcade_private.lifeline_command(action text, code text, p jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  uid uuid := auth.uid();
  r public.arcade_rooms;
  member public.arcade_members;
  nickname text;
  room_name text;
  seat_count integer;
  at_ms bigint;
  s jsonb;
  previous jsonb;
  current_id uuid;
  players jsonb;
  seat integer;
  taking_over boolean := false;
  new_host uuid;
  new_ready boolean;
  attempt integer;
  settings jsonb;
begin
  if uid is null then raise exception '로그인이 필요합니다.' using errcode='42501'; end if;
  if action is null or action not in ('create','join','settings','ready','leave','start','close','rematch','place','end','signal','pulse','withdraw') then
    raise exception '지원하지 않는 동작입니다.';
  end if;
  select ap.nickname into nickname from public.arcade_profiles ap where ap.user_id=uid;
  if action='create' then
    if coalesce(nickname,'')='' then raise exception '닉네임을 먼저 설정하세요.'; end if;
    room_name := coalesce(nullif(trim(p->>'roomName'),''),nickname||'님의 방');
    if char_length(room_name)>30 or room_name ~ '[[:cntrl:]]'
      or (p?'listed' and jsonb_typeof(p->'listed') is distinct from 'boolean')
      or (p?'roomName' and jsonb_typeof(p->'roomName') is distinct from 'string') then
      raise exception '방 이름과 공개 범위를 확인하세요.';
    end if;
    settings := arcade_private.lifeline_settings(p);
    for attempt in 1..5 loop
      insert into public.arcade_rooms(code,game_id,host_id,settings,room_name,listed)
        values(arcade_private.invite_code(),'lifeline',uid,settings,room_name,coalesce((p->>'listed')::boolean,false))
        on conflict on constraint arcade_rooms_code_key do nothing
        returning * into r;
      exit when found;
    end loop;
    if r.id is null then raise exception '초대 코드를 만들 수 없습니다.'; end if;
    insert into public.arcade_members(room_id,user_id,name) values(r.id,uid,nickname);
    return arcade_private.room_view(r,uid);
  end if;

  select * into r from public.arcade_rooms ar where ar.code=upper(lifeline_command.code) and game_id='lifeline' for update;
  if not found then raise exception 'LIFELINE 방을 찾을 수 없습니다.'; end if;
  at_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  select * into member from public.arcade_members where room_id=r.id and user_id=uid;
  if r.closed_at is not null or r.updated_at<=now()-interval '24 hours' then
    if member.user_id is not null then raise exception '방이 폐쇄되었거나 만료되었습니다.' using errcode='PT410'; end if;
    raise exception 'LIFELINE 방을 찾을 수 없습니다.';
  end if;
  if action='join' then
    if member.user_id is not null then return arcade_private.room_view(r,uid); end if;
    select count(*) into seat_count from public.arcade_members where room_id=r.id;
    if r.status<>'waiting' or seat_count>=(r.settings->>'humans')::integer or coalesce(nickname,'')='' then
      raise exception '빈 좌석이 없거나 참가할 수 없는 방입니다.';
    end if;
    insert into public.arcade_members(room_id,user_id,name) values(r.id,uid,nickname);
  else
    if member.user_id is null then raise exception '이 방에 참가하세요.' using errcode='42501'; end if;
    if action in ('settings','start','rematch','close') and r.host_id<>uid then raise exception '방장만 실행할 수 있습니다.'; end if;
    if action in ('settings','start','ready','leave') and r.status<>'waiting' then raise exception '대기 중인 방에서 실행하세요.'; end if;

    if action='settings' then
      settings := arcade_private.lifeline_settings(p);
      select count(*) into seat_count from public.arcade_members where room_id=r.id;
      if seat_count>(settings->>'humans')::integer then raise exception '참가자 수보다 좌석을 줄일 수 없습니다.'; end if;
      r.settings := settings;
      update public.arcade_members set ready=false where room_id=r.id;
    elsif action='ready' then
      if jsonb_typeof(p->'ready') is distinct from 'boolean' then raise exception '준비 상태를 확인하세요.'; end if;
      new_ready := (p->>'ready')::boolean;
      update public.arcade_members set ready=new_ready where room_id=r.id and user_id=uid;
    elsif action='leave' then
      delete from public.arcade_members where room_id=r.id and user_id=uid;
      if r.host_id=uid then
        select user_id into new_host from public.arcade_members where room_id=r.id order by joined_order limit 1;
        if not found then
          delete from public.arcade_rooms where id=r.id;
          return arcade_private.room_view(r,uid);
        end if;
        r.host_id := new_host;
      end if;
    elsif action='close' then
      if p->>'confirmation' is distinct from r.code then raise exception '방 코드를 확인하세요.'; end if;
      perform arcade_private.mark_room_closed(r.id);
      return arcade_private.room_view(r,uid)||'{"closed":true}'::jsonb;
    elsif action='start' then
      select count(*),coalesce(jsonb_agg(jsonb_build_object('id',user_id,'name',name,'level','human') order by joined_order),'[]')
        into seat_count,players from public.arcade_members where room_id=r.id and arcade_members.ready;
      if seat_count<>(r.settings->>'humans')::integer then raise exception '모든 참가자가 준비해야 합니다.'; end if;
      players := players||(select coalesce(jsonb_agg(npc||jsonb_build_object('id','npc-'||(i-1)) order by i),'[]')
        from jsonb_array_elements(r.settings->'npcs') with ordinality n(npc,i));
      current_id := gen_random_uuid();
      s := arcade_private.lifeline_deal(current_id,players,r.settings->'rules',at_ms,
        (select array_agg(n order by random()) from generate_series(
          (r.settings->'rules'->'first')::integer,(r.settings->'rules'->'last')::integer) g(n)));
      s := s||jsonb_build_object('leases',(select jsonb_object_agg(user_id::text,at_ms+60000) from public.arcade_members where room_id=r.id));
      insert into public.arcade_matches(id,room_id,game_id,state) values(current_id,r.id,'lifeline',s);
      r.active_match := current_id;
      r.status := case when s->>'result' is null then 'playing' else 'finished' end;
      perform arcade_private.usage_add('lifeline',r.id,jsonb_build_object('started',1,'participants',seat_count));
      if r.status='finished' then perform arcade_private.lifeline_record_result(current_id,s); end if;
    elsif action='rematch' then
      if r.status<>'finished' then raise exception '종료된 경기만 다시 플레이할 수 있습니다.'; end if;
      select state into s from public.arcade_matches where id=r.active_match and room_id=r.id and game_id='lifeline';
      with left_room as (
        delete from public.arcade_members m where m.room_id=r.id and m.user_id<>uid
          and (s->'leases'->>m.user_id::text)::bigint<=at_ms returning name
      )
      select count(*),coalesce(jsonb_agg(jsonb_build_object('name',name,'level','npc')),'[]')
        into seat_count,players from left_room;
      r.settings := r.settings||jsonb_build_object('humans',(r.settings->>'humans')::integer-seat_count,'npcs',r.settings->'npcs'||players);
      r.status := 'waiting';
      r.active_match := null;
      update public.arcade_members set ready=false where room_id=r.id;
    else
      if r.status<>'playing' or p->>'matchId' is distinct from r.active_match::text then
        raise exception '진행 중인 경기를 확인하세요.' using errcode='PT409';
      end if;
      select state into strict s from public.arcade_matches where id=r.active_match and room_id=r.id and game_id='lifeline';
      previous := s;
      taking_over := coalesce((s->'leases'->>uid::text)::bigint<=at_ms,false);
      s := jsonb_set(s,array['leases',uid::text],to_jsonb(case when action='withdraw' then 0 else at_ms+60000 end));
      if action not in ('pulse','withdraw') then
        if (s->>'deadline')::bigint<=at_ms then raise exception '턴 제한시간이 지났습니다.' using errcode='PT409'; end if;
        select i::integer-1 into seat from jsonb_array_elements(s->'players') with ordinality seats(v,i) where v->>'id'=uid::text;
        s := arcade_private.lifeline_apply(s,seat,action,p,at_ms);
      end if;
      if (s->'leases'->>r.host_id::text)::bigint<=at_ms then
        select user_id into new_host from public.arcade_members
          where room_id=r.id and (s->'leases'->>user_id::text)::bigint>at_ms order by joined_order limit 1;
        if new_host is not null then r.host_id := new_host; end if;
      end if;
      if exists(select 1 from jsonb_each_text(s->'leases') lease where lease.value::bigint>at_ms) then
        s := arcade_private.lifeline_drive(s,at_ms);
      end if;
      update public.arcade_matches set state=s where id=r.active_match and room_id=r.id and game_id='lifeline';
      if s->'version' is distinct from previous->'version' then
        perform arcade_private.usage_add('lifeline',r.id,jsonb_build_object('turns',(s->>'turn')::integer-(previous->>'turn')::integer));
      end if;
      if s->>'result' is not null then
        r.status := 'finished';
        perform arcade_private.lifeline_record_result(r.active_match,s);
      elsif action='pulse' and not taking_over and s->'version' = previous->'version' and new_host is null then
        return arcade_private.lifeline_snapshot(r,true);
      end if;
    end if;
  end if;
  update public.arcade_rooms set status=r.status,settings=r.settings,active_match=r.active_match,
    host_id=r.host_id,revision=r.revision+1,updated_at=now() where id=r.id returning * into r;
  if action in ('pulse','place','end','signal') then return arcade_private.lifeline_snapshot(r,true); end if;
  return arcade_private.room_view(r,uid);
end $$;

-- The old RPCs remain the handlers for existing clients and games.
alter function public.arcade_command(text,text,jsonb) rename to arcade_command_before_lifeline;
alter function public.arcade_snapshot(text,boolean) rename to arcade_snapshot_before_lifeline;
revoke all on function public.arcade_command_before_lifeline(text,text,jsonb),public.arcade_snapshot_before_lifeline(text,boolean)
  from public, anon, authenticated;

create function public.arcade_command(p_action text,p_code text default null,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  game text;
  response jsonb;
begin
  if p_action='create' then game := p_payload->>'game';
  else
    select game_id into game from public.arcade_rooms where code=upper(p_code);
    if p_payload->>'game' is not null and (game='lifeline' or p_payload->>'game'='lifeline')
      and game is distinct from p_payload->>'game' then raise exception '방이 없거나 만료되었습니다.'; end if;
  end if;
  if game is distinct from 'lifeline' then return public.arcade_command_before_lifeline(p_action,p_code,p_payload); end if;
  response := arcade_private.lifeline_command(p_action,p_code,coalesce(p_payload,'{}')-'_usage');
  perform arcade_private.usage_rpc(response,false,p_action in ('start','place','end','signal','pulse','withdraw','close'));
  if p_payload?'_usage' then perform arcade_private.usage_sample('lifeline',(response->>'id')::uuid,p_payload->'_usage'); end if;
  return response;
end $$;

create function public.arcade_snapshot(p_code text,p_match boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  r public.arcade_rooms;
  response jsonb;
begin
  select * into r from public.arcade_rooms where code=upper(p_code) and game_id='lifeline';
  if not found then return public.arcade_snapshot_before_lifeline(p_code,p_match); end if;
  response := arcade_private.lifeline_snapshot(r,p_match);
  perform arcade_private.usage_rpc(response,true,coalesce(p_match,false));
  return response;
end $$;

revoke execute on all functions in schema arcade_private from public,anon,authenticated;
revoke all on function public.arcade_command(text,text,jsonb),public.arcade_snapshot(text,boolean) from public,anon,authenticated;
grant execute on function public.arcade_command(text,text,jsonb),public.arcade_snapshot(text,boolean) to authenticated;

notify pgrst, 'reload schema';
$migration_20261201000900$;
  execute migration_sql;
  insert into supabase_migrations.schema_migrations (version, name, statements)
    values ('20261201000900', 'lifeline', array[migration_sql]);

  migration_sql := $migration_20261201001000$
-- Stage only after the ARCADE CORE and LIFELINE migrations.

create function public.arcade_lifeline_intent_access(p_topic text) returns boolean
language sql stable security definer set search_path='' as $$
  select case when auth.uid() is null or p_topic is null or p_topic !~
    '^arcade-lifeline-intent:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    then false else exists (
      select 1 from public.arcade_rooms r
      where r.id=split_part(p_topic,':',2)::uuid and r.active_match=split_part(p_topic,':',3)::uuid
        and r.game_id='lifeline' and r.status='playing' and r.closed_at is null
        and r.updated_at>now()-interval '24 hours' and public.arcade_is_member(r.id)
    ) end;
$$;

-- Read-only authority for the Edge service, using the caller's JWT through PostgREST.
create function public.arcade_lifeline_intent(p_room uuid,p_match uuid,p_turn integer,p_version integer,p_lane integer)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('roomId',r.id,'matchId',m.id,'playerId',auth.uid(),
    'turn',p_turn,'version',p_version,'lane',p_lane)
  from public.arcade_rooms r join public.arcade_matches m
    on m.id=r.active_match and m.room_id=r.id and m.game_id=r.game_id
  where r.id=p_room and m.id=p_match and r.game_id='lifeline' and r.status='playing'
    and r.closed_at is null and r.updated_at>now()-interval '24 hours'
    and auth.uid() is not null and public.arcade_is_member(r.id)
    and m.state->>'result' is null and (m.state->>'turn')::integer=p_turn
    and (m.state->>'version')::integer=p_version
    and m.state->'players'->((m.state->>'seat')::integer)->>'id'=auth.uid()::text
    and (m.state->'leases'->>auth.uid()::text)::bigint>arcade_private.now_ms()
    and coalesce((m.state->>'deadline')::bigint>arcade_private.now_ms(),true)
    and (p_lane is null or (
      p_lane between 0 and (m.state->'settings'->>'lines')::integer-1
      and (m.state->'settings'->>'unlimited'='true' or (m.state->>'placed')::integer<(m.state->'settings'->>'max')::integer)
      and exists (
        select 1 from jsonb_array_elements(m.state->'hands'->((m.state->>'seat')::integer)) as h(card)
        where arcade_private.lifeline_kind(m.state->'tops',(m.state->>'charge')::integer,card::integer,p_lane,m.state->'settings') is not null
      )
    ));
$$;

revoke all on function public.arcade_lifeline_intent_access(text),public.arcade_lifeline_intent(uuid,uuid,integer,integer,integer)
  from public,anon,authenticated;
grant execute on function public.arcade_lifeline_intent_access(text),public.arcade_lifeline_intent(uuid,uuid,integer,integer,integer)
  to authenticated;

create policy arcade_lifeline_intent_receive on realtime.messages for select to authenticated
  using (extension='broadcast' and public.arcade_lifeline_intent_access((select realtime.topic())));
-- A direct client Broadcast cannot bypass field validation in the relay.
create policy arcade_lifeline_intent_edge_only on realtime.messages as restrictive for insert to anon,authenticated
  with check (not coalesce(starts_with((select realtime.topic()),'arcade-lifeline-intent:'),false));

notify pgrst, 'reload schema';
$migration_20261201001000$;
  execute migration_sql;
  insert into supabase_migrations.schema_migrations (version, name, statements)
    values ('20261201001000', 'lifeline_intent', array[migration_sql]);

  if not exists (select from arcade_private.creation_blocks where scope = 'lifeline') then
    raise exception 'The LIFELINE creation block is missing. Roll back.';
  end if;
end;
$lifeline_release$;

commit;

select version, name,
  (select count(*) from supabase_migrations.schema_migrations) as migration_count,
  exists (select from arcade_private.creation_blocks where scope = 'lifeline') as lifeline_blocked
from supabase_migrations.schema_migrations
where version in ('20261201000800', '20261201000900', '20261201001000')
order by version;
