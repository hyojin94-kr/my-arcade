-- The GitHub Integration applies the migration atomically.
do $rollout$
begin
  perform set_config('lock_timeout','5s',true);
  lock table public.arcade_rooms in share mode nowait;
  if exists (
    select from public.arcade_rooms where game_id='lifeline' and status='playing'
      and active_match is not null and closed_at is null and updated_at>now()-interval '24 hours'
  ) then
    raise exception 'Finish active LIFELINE matches before deploying the results update.';
  end if;
end;
$rollout$;

create or replace function arcade_private.lifeline_defaults() returns jsonb
language sql immutable set search_path='' as $$
  select '{"first":1,"last":72,"handSizes":[6,5,4,4,4],"refill":"end",
    "lines":3,"rises":1,"falls":1,"relay":true,"anchors":[0,36,73],
    "rise":"strict","fall":"strict","reverse":true,"reverseGap":6,"reverseMode":"within",
    "relayParity":"different","relayGap":12,"min":1,"max":3,"unlimited":false,"emptyMin":1,"turnEnd":"manual",
    "charging":true,"initialCharge":1,"maxCharge":3,"chargeGain":"relay","reverseCost":true,
    "signaling":true,"signalLimit":1,"timed":false,"seconds":60,"cardCounting":false}'::jsonb;
$$;

create or replace function arcade_private.lifeline_rules(options jsonb, seats integer) returns jsonb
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
  foreach key in array array['relay','reverse','unlimited','charging','reverseCost','signaling','timed','cardCounting'] loop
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

-- Older matches retained only the current and previous turn of signals.
create function arcade_private.lifeline_signal_stats(s jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select coalesce(s->'signalStats', jsonb_build_object('counts', (
    select jsonb_agg((select count(*) from jsonb_array_elements(s->'signals') entry
      where (entry->>'seat')::integer=seat) order by seat)
    from generate_series(0,jsonb_array_length(s->'players')-1) seat
  ),'complete',(s->>'turn')::integer<=2));
$$;

revoke all on function arcade_private.lifeline_signal_stats(jsonb) from public,anon,authenticated;

create or replace function arcade_private.lifeline_end(s jsonb, at_ms bigint) returns jsonb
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
    'signalStats',arcade_private.lifeline_signal_stats(s),
    'deadline',case when rules->'timed'='true' then at_ms+(rules->'seconds')::integer*1000 end),at_ms);
end $$;

create or replace function arcade_private.lifeline_apply(s jsonb, actor integer, action text, req jsonb, at_ms bigint)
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
  stats jsonb;
  count_path text[] := array['counts',actor::text];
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
    stats := arcade_private.lifeline_signal_stats(s);
    s := jsonb_set(s,'{signalStats}',jsonb_set(stats,count_path,to_jsonb((stats#>>count_path)::integer+1)));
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

create or replace function arcade_private.lifeline_view(s jsonb, viewer uuid) returns jsonb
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
    'hand',case when own>=0 and (s->'leases'->>viewer::text)::bigint>arcade_private.now_ms() then s->'hands'->own else '[]' end)
    || case when s->>'result' in ('cleared','blocked') then jsonb_build_object(
      'signalStats',arcade_private.lifeline_signal_stats(s),'finalHands',(
        select jsonb_agg(coalesce((
          select jsonb_agg(card order by card::integer) from jsonb_array_elements(hand) cards(card)
        ),'[]') order by seat)
        from jsonb_array_elements(s->'hands') with ordinality hands(hand,seat)
      )
    ) else '{}'::jsonb end;
end $$;
