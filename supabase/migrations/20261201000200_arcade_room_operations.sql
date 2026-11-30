alter table public.arcade_matches add column ended_early_counted boolean not null default false;

create or replace function arcade_private.usage_match_removed()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if not old.ended_early_counted and old.state <> '{}' and old.state->>'phase' is distinct from 'end'
    and not exists (select 1 from public.arcade_results where match_id=old.id) then
    perform arcade_private.usage_add(old.game_id,old.room_id,'{"endedEarly":1}');
  end if;
  return old;
end;
$$;

create function arcade_private.mark_room_closed(p_room uuid)
returns boolean language plpgsql set search_path = ''
as $$
declare closed public.arcade_rooms;
begin
  update public.arcade_rooms set closed_at=now(),last_activity_before_close=updated_at,
    updated_at=least(updated_at,now()-interval '24 hours'),revision=revision+1
  where id=p_room and closed_at is null returning * into closed;
  if not found then return false; end if;
  if closed.status='playing' and closed.active_match is not null then
    update public.arcade_matches m set ended_early_counted=true
    where m.id=closed.active_match and not m.ended_early_counted
      and m.state <> '{}' and m.state->>'phase' is distinct from 'end'
      and not exists (select 1 from public.arcade_results where match_id=m.id);
    if found then perform arcade_private.usage_add(closed.game_id,closed.id,'{"endedEarly":1}'); end if;
  end if;
  return true;
end;
$$;

create or replace function arcade_private.room_command(p_action text,p_code text,p_payload jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare r public.arcade_rooms;
declare uid uuid := auth.uid();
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
  return arcade_private.arcade_command_game(p_action,p_code,p_payload);
end;
$$;

create or replace function public.arcade_snapshot(p_code text, p_match boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare response jsonb;
begin
  if exists (select 1 from public.arcade_rooms r where r.code=upper(p_code)
    and r.closed_at is not null and public.arcade_is_member(r.id)) then
    raise exception '이 방이 폐쇄되었습니다.' using errcode='PT410';
  end if;
  response := arcade_private.arcade_snapshot_game(p_code,p_match);
  if current_setting('arcade.in_command',true) is distinct from 'yes' then
    perform arcade_private.usage_rpc(response,true,coalesce(p_match,false));
  end if;
  return response;
end;
$$;

create or replace function public.arcade_admin_close_room(p_room uuid,p_confirmation text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform arcade_private.require_admin();
  if p_confirmation is null or p_confirmation !~ '^[A-Z0-9]{6}$' then
    raise exception '방 코드를 입력해 폐쇄를 확인하세요.' using errcode='22023';
  end if;
  if not exists (select 1 from public.arcade_rooms where id=p_room and code=p_confirmation) then return false; end if;
  return arcade_private.mark_room_closed(p_room);
end;
$$;

create function public.arcade_admin_room_page(p_game text default null,p_offset integer default 0,p_state text default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform arcade_private.require_admin();
  if p_offset is null or p_offset not between 0 and 10000
    or p_state not in ('waiting','playing','finished','expired','closed') then
    raise exception '유효하지 않은 필터입니다.' using errcode='22023';
  end if;
  return (
    with rooms as (
      select r.id,r.game_id,r.code,r.room_name,r.status,r.created_at,coalesce(r.last_activity_before_close,r.updated_at) as updated_at,
        r.closed_at is not null as closed,r.updated_at<=now()-interval '24 hours' as expired,
        (select count(*) from public.arcade_members m where m.room_id=r.id) as participants
      from public.arcade_rooms r where (p_game is null or r.game_id=p_game)
        and (p_state is null or case p_state
          when 'expired' then r.updated_at<=now()-interval '24 hours'
          when 'closed' then r.closed_at is not null
          else r.status=p_state and r.closed_at is null and r.updated_at>now()-interval '24 hours'
        end)
      order by coalesce(r.last_activity_before_close,r.updated_at) desc,r.id limit 51 offset p_offset
    ), page as (select * from rooms order by updated_at desc,id limit 50)
    select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(page) order by updated_at desc,id),'[]'),
      'more',(select count(*)>50 from rooms)) from page
  );
end;
$$;

create function public.arcade_admin_manage_rooms(p_action text,p_selected uuid[],p_confirmation text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare locked uuid[];
declare room_id uuid;
declare succeeded integer := 0;
declare requested integer;
begin
  perform arcade_private.require_admin();
  if p_selected is null or array_position(p_selected,null) is not null or cardinality(p_selected) not between 1 and 50
    or p_action is null or p_action not in ('close','cleanup')
    or p_confirmation is distinct from (case when p_action='close' then 'CLOSE' else 'CLEANUP' end) then
    raise exception '1~50개 방을 선택하고 확인 값을 입력하세요.' using errcode='22023';
  end if;
  if not pg_try_advisory_xact_lock(754879,2601) then
    raise exception '다른 정리 작업이 실행 중입니다. 잠시 후 다시 시도하세요.';
  end if;
  select count(distinct id) into requested from unnest(p_selected) ids(id);
  select array_agg(id) into locked from (
    select id from public.arcade_rooms where id=any(p_selected) order by id for update skip locked
  ) candidates;
  if locked is not null then
    if p_action='close' then
      foreach room_id in array locked loop
        if arcade_private.mark_room_closed(room_id) then succeeded:=succeeded+1; end if;
      end loop;
    else
      delete from public.arcade_rooms where id=any(locked) and updated_at<=now()-interval '24 hours';
      get diagnostics succeeded=row_count;
    end if;
  end if;
  return jsonb_build_object('succeeded',succeeded,'failed',requested-succeeded);
end;
$$;

revoke execute on all functions in schema arcade_private from public,anon,authenticated;
revoke all on function public.arcade_admin_room_page(text,integer,text),public.arcade_admin_manage_rooms(text,uuid[],text)
from public,anon,authenticated;
grant execute on function public.arcade_admin_room_page(text,integer,text),public.arcade_admin_manage_rooms(text,uuid[],text)
to authenticated;
