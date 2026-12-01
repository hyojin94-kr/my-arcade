-- Candidate migration. Kept outside the automatically deployed migration directory.
begin;

insert into public.arcade_games(id,default_settings)
values ('the-game','{"humans":2,"npcs":[],"seconds":0,"selectionSeconds":0}');

create function arcade_private.link_settings(p jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
  humans integer := coalesce((p->>'humans')::integer,2);
  seconds integer := coalesce((p->>'seconds')::integer,0);
  npcs jsonb := coalesce(p->'npcs','[]');
  npc jsonb;
  normalized jsonb := '[]';
begin
  if jsonb_typeof(npcs) is distinct from 'array' or humans not between 1 and 5
    or humans+jsonb_array_length(npcs) not between 2 and 5 or seconds not in (0,30,60,90)
    or (p ? 'humans' and jsonb_typeof(p->'humans') is distinct from 'number')
    or (p ? 'seconds' and jsonb_typeof(p->'seconds') is distinct from 'number') then
    raise exception '좌석 및 제한시간을 확인하세요.';
  end if;
  for npc in select value from jsonb_array_elements(npcs) loop
    if jsonb_typeof(npc->'name') is distinct from 'string'
      or char_length(trim(npc->>'name')) not between 1 and 16
      or coalesce(npc->>'level','') not in ('easy','normal','hard') then raise exception 'NPC 설정을 확인하세요.'; end if;
    normalized := normalized||jsonb_build_array(jsonb_build_object('name',trim(npc->>'name'),'level',npc->>'level'));
  end loop;
  return jsonb_build_object('humans',humans,'seconds',seconds,'selectionSeconds',seconds,'npcs',normalized);
end $$;

create function arcade_private.link_hand_size(n integer) returns integer
language sql immutable set search_path='' as $$
  select case n when 1 then 6 when 2 then 5 else 4 end;
$$;

create function arcade_private.link_kind(tops jsonb, charge integer, card integer, lane integer)
returns text language sql immutable strict set search_path='' as $$
  select case
    when card not between 1 and 72 or lane not between 0 and 2 then null
    when lane=1 then case when abs(delta)<=12 and abs(delta)%2=1 then 'relay' end
    when forward>0 then 'forward'
    when charge>0 and forward between -6 and -1 then 'return'
  end
  from (select card-(tops->>lane)::integer delta,
    (card-(tops->>lane)::integer)*(case when lane=0 then 1 else -1 end) forward) d;
$$;

create function arcade_private.link_legal(tops jsonb, charge integer, hand jsonb)
returns table(card integer,lane integer,kind text) language sql immutable set search_path='' as $$
  select n::integer,i,placed.kind
  from jsonb_array_elements_text(hand) as h(n) cross join generate_series(0,2) as l(i)
  cross join lateral (select arcade_private.link_kind(tops,charge,n::integer,i) kind) placed
  where placed.kind is not null;
$$;

create function arcade_private.link_deal(match_id uuid,players jsonb,settings jsonb,at_ms bigint,deck integer[])
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  hands jsonb := '[]';
  n integer := jsonb_array_length(players);
  size integer := arcade_private.link_hand_size(n);
  seconds integer := (settings->>'seconds')::integer;
  remaining integer := cardinality(deck);
begin
  for seat in 1..n loop
    hands := hands||jsonb_build_array(to_jsonb(deck[remaining-size+1:remaining]));
    remaining := remaining-size;
  end loop;
  return jsonb_build_object('id',match_id,'version',0,'players',players,'hands',hands,
    'deck',to_jsonb(deck[1:remaining]),'tops','[0,36,73]'::jsonb,'charge',1,'turn',1,'seat',0,
    'placed',0,'history','[]'::jsonb,'signals','[]'::jsonb,'result',null,
    'started',at_ms,'ended',null,'settings',jsonb_build_object('seconds',seconds),
    'deadline',case when seconds>0 then at_ms+seconds*1000 end);
end $$;

create function arcade_private.link_apply(s jsonb, actor integer, action text, req jsonb, at_ms bigint)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  seat integer := (s->>'seat')::integer;
  turn integer := (s->>'turn')::integer;
  version integer := (s->>'version')::integer;
  num_players integer := jsonb_array_length(s->'players');
  tops jsonb := s->'tops';
  charge integer := (s->>'charge')::integer;
  placed integer := (s->>'placed')::integer;
  seconds integer := (s->'settings'->>'seconds')::integer;
  deck jsonb := s->'deck';
  hands jsonb := s->'hands';
  history jsonb := s->'history';
  messages jsonb := s->'signals';
  cards jsonb := hands->seat;
  card integer;
  lane integer;
  kind text;
  message text;
  outcome text;
begin
  if s->>'result' is not null or actor is null or actor not between 0 and num_players-1 then
    raise exception '진행 중인 경기의 좌석을 확인하세요.';
  end if;
  if jsonb_typeof(req->'version') is distinct from 'number' or (req->>'version')::integer is distinct from version then
    raise exception '상태가 바뀌었습니다.' using errcode='PT409';
  end if;
  if action='signal' then
    message := req->>'key';
    if message is null or message not in ('hold','use','help')
      or (message='help' and req->'lane' is distinct from 'null'::jsonb)
      or (message<>'help' and (jsonb_typeof(req->'lane') is distinct from 'number'
        or (req->>'lane')::integer not between 0 and 2)) then
      raise exception '협력 신호를 확인하세요.';
    end if;
    if exists (select 1 from jsonb_array_elements(messages) e
      where (e->>'seat')::integer=actor and (e->>'turn')::integer=turn) then raise exception '한 턴에 신호를 한 번 보낼 수 있습니다.'; end if;
    select coalesce(jsonb_agg(value order by ordinal),'[]') into messages
      from jsonb_array_elements(messages) with ordinality as e(value,ordinal) where (value->>'turn')::integer>=turn-1;
    messages := messages||jsonb_build_array(jsonb_build_object('seat',actor,'turn',turn,'key',message,'lane',req->'lane'));
    return s||jsonb_build_object('signals',messages,'version',version+1);
  end if;
  if actor<>seat then raise exception '현재 차례인 좌석만 진행할 수 있습니다.'; end if;
  if action='place' then
    if jsonb_typeof(req->'card') is distinct from 'number' or jsonb_typeof(req->'lane') is distinct from 'number' then
      raise exception '배치할 카드와 줄을 확인하세요.';
    end if;
    card := (req->>'card')::integer;
    lane := (req->>'lane')::integer;
    kind := arcade_private.link_kind(tops,charge,card,lane);
    if placed>=3 or kind is null or not cards @> jsonb_build_array(card) then raise exception '이 카드를 해당 줄에 놓을 수 없습니다.'; end if;
    history := history||jsonb_build_array(jsonb_build_object('seat',seat,'turn',turn,'lane',lane,
      'card',card,'kind',kind,'previous',tops->lane,'charge',charge));
    tops := jsonb_set(tops,array[lane::text],to_jsonb(card));
    select coalesce(jsonb_agg(value order by ordinal),'[]') into cards
      from jsonb_array_elements(cards) with ordinality h(value,ordinal) where value<>to_jsonb(card);
    hands := jsonb_set(hands,array[seat::text],cards);
    charge := least(3,charge+case kind when 'relay' then 1 when 'return' then -1 else 0 end);
    placed := placed+1;
  elsif action='end' then
    if placed=0 then raise exception '턴을 마치기 전에 한 장을 놓아야 합니다.'; end if;
    while jsonb_array_length(deck)>0 and jsonb_array_length(cards)<arcade_private.link_hand_size(num_players) loop
      cards := cards||jsonb_build_array(deck->-1);
      deck := deck - (jsonb_array_length(deck)-1);
    end loop;
    hands := jsonb_set(hands,array[seat::text],cards);
    loop
      seat := (seat+1)%num_players;
      exit when jsonb_array_length(hands->seat)>0;
    end loop;
    turn := turn+1;
    placed := 0;
    s := s||jsonb_build_object('deadline',case when seconds>0 then at_ms+seconds*1000 end);
  else raise exception '지원하지 않는 동작입니다.';
  end if;
  if jsonb_array_length(history)=72 then outcome := 'cleared';
  elsif placed=0 and not exists (select 1 from arcade_private.link_legal(tops,charge,hands->seat)) then outcome := 'blocked';
  end if;
  if outcome is not null then s := s||jsonb_build_object('result',outcome,'ended',at_ms,'deadline',null); end if;
  return s||jsonb_build_object('seat',seat,'turn',turn,'tops',tops,'charge',charge,'placed',placed,
    'deck',deck,'hands',hands,'history',history,'version',version+1);
end $$;

create function arcade_private.link_npc(tops jsonb, charge integer, hand jsonb, signals jsonb, difficulty text)
returns jsonb language sql immutable set search_path='' as $$
  with candidates as (
    select m.*, abs(m.card-(tops->>m.lane)::integer) gap,
      jsonb_set(tops,array[m.lane::text],to_jsonb(m.card)) next_tops,
      least(3,charge+case m.kind when 'relay' then 1 when 'return' then -1 else 0 end) next_charge
    from arcade_private.link_legal(tops,charge,hand) m
  ), scored as (
    select c.*, case when difficulty='easy' then -gap-case when kind='return' then 2 else 0 end
      else (case kind when 'relay' then 12-gap*.35+(3-charge)*2 when 'return' then 4+gap else 8-gap end)
      + coalesce((select sum(case s->>'key' when 'hold' then -13 when 'use' then 6 else 0 end)
        from jsonb_array_elements(signals) s where (s->>'lane')::integer=c.lane),0)
      + case when difficulty='hard' then coalesce((select max(case n.kind
          when 'relay' then 3 when 'return' then 2 else -abs(n.card-(c.next_tops->>n.lane)::integer)*.2 end)
        from arcade_private.link_legal(c.next_tops,c.next_charge,hand) n where n.card<>c.card),-3) else 0 end
      end score from candidates c
  )
  select jsonb_build_object('card',card,'lane',lane)
  from scored order by score desc,card,lane limit 1;
$$;

create function arcade_private.link_view(s jsonb, viewer uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  own integer;
  players jsonb;
begin
  select coalesce(jsonb_agg(p||jsonb_build_object('count',jsonb_array_length(s->'hands'->(i::integer-1)),
    'substitute',coalesce((s->'leases'->>(p->>'id'))::bigint<=arcade_private.now_ms(),false)) order by i),'[]'),
    coalesce(max(i::integer-1) filter (where p->>'id'=viewer::text),-1)
  into players,own from jsonb_array_elements(s->'players') with ordinality as seats(p,i);
  return (s - 'deck' - 'hands' - 'leases')||jsonb_build_object('players',players,
    'remaining',jsonb_array_length(s->'deck'),'own',own,'serverNow',arcade_private.now_ms(),
    'hand',case when own>=0 and (s->'leases'->>viewer::text)::bigint>arcade_private.now_ms() then s->'hands'->own else '[]' end);
end $$;

create function arcade_private.link_drive(s jsonb, at_ms bigint) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
  seat integer;
  level text;
  mine jsonb;
  move jsonb;
  placed integer;
  timed_out boolean;
begin
  -- The bounded deck and per-turn minimum bound all automatic actions.
  for step in 1..150 loop
    exit when s->>'result' is not null;
    seat := (s->>'seat')::integer;
    mine := s->'players'->seat;
    level := mine->>'level';
    placed := (s->>'placed')::integer;
    timed_out := coalesce((s->>'deadline')::bigint<=at_ms,false);
    if level='human' and coalesce((s->'leases'->>(mine->>'id'))::bigint>at_ms,false) and not timed_out then exit; end if;
    if level='human' then level := 'normal'; end if;
    move := null;
    if placed<3 and (not timed_out or placed=0) then
      move := arcade_private.link_npc(s->'tops',(s->>'charge')::integer,s->'hands'->seat,
        (select coalesce(jsonb_agg(q),'[]') from jsonb_array_elements(s->'signals') q
          where (q->>'seat')::integer<>seat and (q->>'turn')::integer >= (s->>'turn')::integer-1),level);
    end if;
    s := arcade_private.link_apply(s,seat,case when move is null then 'end' else 'place' end,
      coalesce(move,'{}')||jsonb_build_object('version',s->'version'),at_ms);
  end loop;
  return s;
end $$;

create function arcade_private.link_snapshot(r public.arcade_rooms,p_match boolean) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  uid uuid := auth.uid();
  s jsonb;
begin
  if uid is null or not public.arcade_is_member(r.id) then raise exception '이 방에 참가하세요.' using errcode='42501'; end if;
  if r.closed_at is not null then raise exception '방이 폐쇄되었습니다.' using errcode='PT410'; end if;
  if r.updated_at<=now()-interval '24 hours' then raise exception '방이 만료되었습니다.' using errcode='PT410'; end if;
  if p_match and r.active_match is not null then
    select state into s from public.arcade_matches where id=r.active_match and room_id=r.id and game_id='the-game';
  end if;
  return arcade_private.room_view(r,uid)||jsonb_build_object('match',case when s is not null then arcade_private.link_view(s,uid) end);
end $$;

create function arcade_private.link_command(action text, code text, p jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  uid uuid := auth.uid();
  r public.arcade_rooms;
  member public.arcade_members;
  nickname text;
  room_name text;
  seat_count integer;
  at_ms bigint := arcade_private.now_ms();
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
    settings := arcade_private.link_settings(p);
    for attempt in 1..5 loop
      insert into public.arcade_rooms(code,game_id,host_id,settings,room_name,listed)
        values(arcade_private.invite_code(),'the-game',uid,settings,room_name,coalesce((p->>'listed')::boolean,false))
        on conflict on constraint arcade_rooms_code_key do nothing
        returning * into r;
      exit when found;
    end loop;
    if r.id is null then raise exception '초대 코드를 만들 수 없습니다.'; end if;
    insert into public.arcade_members(room_id,user_id,name) values(r.id,uid,nickname);
    return arcade_private.room_view(r,uid);
  end if;

  select * into r from public.arcade_rooms ar where ar.code=upper(link_command.code) and game_id='the-game' for update;
  if not found then raise exception '연결선 방을 찾을 수 없습니다.'; end if;
  select * into member from public.arcade_members where room_id=r.id and user_id=uid;
  if r.closed_at is not null or r.updated_at<=now()-interval '24 hours' then
    if member.user_id is not null then raise exception '방이 폐쇄되었거나 만료되었습니다.' using errcode='PT410'; end if;
    raise exception '연결선 방을 찾을 수 없습니다.';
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
      settings := arcade_private.link_settings(p);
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
      s := arcade_private.link_deal(current_id,players,r.settings,at_ms,(select array_agg(n order by random()) from generate_series(1,72) g(n)));
      s := s||jsonb_build_object('leases',(select jsonb_object_agg(user_id::text,at_ms+60000) from public.arcade_members where room_id=r.id));
      insert into public.arcade_matches(id,room_id,game_id,state) values(current_id,r.id,'the-game',s);
      r.active_match := current_id;
      r.status := 'playing';
      perform arcade_private.usage_add('the-game',r.id,jsonb_build_object('started',1,'participants',seat_count));
    elsif action='rematch' then
      if r.status<>'finished' then raise exception '종료된 경기만 다시 플레이할 수 있습니다.'; end if;
      select state into s from public.arcade_matches where id=r.active_match and room_id=r.id and game_id='the-game';
      with left_room as (
        delete from public.arcade_members m where m.room_id=r.id and m.user_id<>uid
          and (s->'leases'->>m.user_id::text)::bigint<=at_ms returning name
      )
      select count(*),coalesce(jsonb_agg(jsonb_build_object('name',name,'level','normal')),'[]')
        into seat_count,players from left_room;
      r.settings := r.settings||jsonb_build_object('humans',(r.settings->>'humans')::integer-seat_count,'npcs',r.settings->'npcs'||players);
      r.status := 'waiting';
      r.active_match := null;
      update public.arcade_members set ready=false where room_id=r.id;
    else
      if r.status<>'playing' or p->>'matchId' is distinct from r.active_match::text then
        raise exception '진행 중인 경기를 확인하세요.' using errcode='PT409';
      end if;
      select state into strict s from public.arcade_matches where id=r.active_match and room_id=r.id and game_id='the-game';
      previous := s;
      taking_over := coalesce((s->'leases'->>uid::text)::bigint<=at_ms,false);
      s := jsonb_set(s,array['leases',uid::text],to_jsonb(case when action='withdraw' then 0 else at_ms+60000 end));
      if action not in ('pulse','withdraw') then
        if (s->>'deadline')::bigint<=at_ms then raise exception '턴 제한시간이 지났습니다.' using errcode='PT409'; end if;
        select i::integer-1 into seat from jsonb_array_elements(s->'players') with ordinality seats(v,i) where v->>'id'=uid::text;
        s := arcade_private.link_apply(s,seat,action,p,at_ms);
      end if;
      if (s->'leases'->>r.host_id::text)::bigint<=at_ms then
        select user_id into new_host from public.arcade_members
          where room_id=r.id and (s->'leases'->>user_id::text)::bigint>at_ms order by joined_order limit 1;
        if new_host is not null then r.host_id := new_host; end if;
      end if;
      s := arcade_private.link_drive(s,at_ms);
      update public.arcade_matches set state=s where id=r.active_match and room_id=r.id and game_id='the-game';
      if s->'version' is distinct from previous->'version' then
        perform arcade_private.usage_add('the-game',r.id,jsonb_build_object('turns',(s->>'turn')::integer-(previous->>'turn')::integer));
      end if;
      if s->>'result' is not null then
        r.status := 'finished';
        insert into public.arcade_results(match_id,rankings) values(r.active_match,
          jsonb_build_object('result',s->'result','remaining',72-jsonb_array_length(s->'history')));
      elsif action='pulse' and not taking_over and s->'version' = previous->'version' and new_host is null then
        return arcade_private.link_snapshot(r,true);
      end if;
    end if;
  end if;
  update public.arcade_rooms set status=r.status,settings=r.settings,active_match=r.active_match,
    host_id=r.host_id,revision=r.revision+1,updated_at=now() where id=r.id returning * into r;
  if action='pulse' then return arcade_private.link_snapshot(r,true); end if;
  return arcade_private.room_view(r,uid);
end $$;

-- The old RPCs remain the handlers for existing clients and games.
alter function public.arcade_command(text,text,jsonb) rename to arcade_command_before_linkline;
alter function public.arcade_snapshot(text,boolean) rename to arcade_snapshot_before_linkline;
revoke all on function public.arcade_command_before_linkline(text,text,jsonb),public.arcade_snapshot_before_linkline(text,boolean)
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
    if p_action='join' and p_payload->>'game' is not null and (game='the-game' or p_payload->>'game'='the-game')
      and game is distinct from p_payload->>'game' then raise exception '방이 없거나 만료되었습니다.'; end if;
  end if;
  if game is distinct from 'the-game' then return public.arcade_command_before_linkline(p_action,p_code,p_payload); end if;
  response := arcade_private.link_command(p_action,p_code,coalesce(p_payload,'{}')-'_usage');
  perform arcade_private.usage_rpc(response,false,p_action in ('start','place','end','signal','pulse','withdraw'));
  if p_payload?'_usage' then perform arcade_private.usage_sample('the-game',(response->>'id')::uuid,p_payload->'_usage'); end if;
  return response;
end $$;

create function public.arcade_snapshot(p_code text,p_match boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  r public.arcade_rooms;
  response jsonb;
begin
  select * into r from public.arcade_rooms where code=upper(p_code) and game_id='the-game';
  if not found then return public.arcade_snapshot_before_linkline(p_code,p_match); end if;
  response := arcade_private.link_snapshot(r,p_match);
  perform arcade_private.usage_rpc(response,true,coalesce(p_match,false));
  return response;
end $$;

revoke execute on all functions in schema arcade_private from public,anon,authenticated;
revoke all on function public.arcade_command(text,text,jsonb),public.arcade_snapshot(text,boolean) from public,anon,authenticated;
grant execute on function public.arcade_command(text,text,jsonb),public.arcade_snapshot(text,boolean) to authenticated;

commit;
