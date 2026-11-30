alter table public.arcade_rooms add column room_name text check (char_length(room_name) between 1 and 30);
alter table public.arcade_rooms add column listed boolean not null default false;

create or replace function arcade_private.room_view(p_room public.arcade_rooms, p_viewer uuid)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id',p_room.id,'code',p_room.code,'game',p_room.game_id,'host',p_room.host_id,
    'status',p_room.status,'settings',p_room.settings,'revision',p_room.revision,
    'viewer',p_viewer,'matchId',p_room.active_match,'roomName',p_room.room_name,'listed',p_room.listed,
    'members',coalesce((
      select jsonb_agg(jsonb_build_object('id',m.user_id,'name',m.name,'ready',m.ready) order by m.joined_order)
      from public.arcade_members m where m.room_id=p_room.id
    ),'[]')
  )
$$;

create function arcade_private.create_directory_room(p_payload jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare title text;
declare show_in_directory boolean := false;
declare response jsonb;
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
  update public.arcade_rooms set room_name=title,listed=show_in_directory where id=(response->>'id')::uuid;
  return response || jsonb_build_object('roomName',title,'listed',show_in_directory);
end;
$$;

create function arcade_private.room_command(p_action text,p_code text,p_payload jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
begin
  if p_action='create' then return arcade_private.create_directory_room(p_payload); end if;
  return arcade_private.arcade_command_game(p_action,p_code,p_payload);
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
  perform arcade_private.usage_rpc(response,false,p_action in ('start','pick','take','pulse','withdraw','round-ready','close'));
  if p_payload ? '_usage' then
    perform arcade_private.usage_sample(response->>'game',(response->>'id')::uuid,p_payload->'_usage');
  end if;
  return response;
end;
$$;

create function public.arcade_list_rooms(p_game text default null,p_include_private boolean default false)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_include_private then perform arcade_private.require_admin(); end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',r.id,'code',r.code,'game',r.game_id,'roomName',r.room_name,'listed',r.listed,
      'status',r.status,'humans',r.settings->'humans','participants',m.total,'npcs',jsonb_array_length(r.settings->'npcs'),
      'clockMode',coalesce(r.settings->>'clockMode',case when coalesce((r.settings->>'selectionSeconds')::integer,0)>0 then 'timer' else 'normal' end),
      'roundCount',coalesce(r.settings->'roundCount','1'),
      'houseRules',coalesce((r.settings->>'houseRulesEnabled')::boolean,false),
      'joinable',r.status='waiting' and m.total < (r.settings->>'humans')::integer
    ) order by r.updated_at desc,r.id),'[]')
    from (
      select * from public.arcade_rooms
      where (listed or p_include_private) and (p_game is null or game_id=p_game)
        and status in ('waiting','playing') and closed_at is null
        and updated_at>now()-interval '24 hours'
      order by updated_at desc,id limit 50
    ) r cross join lateral (select count(*) as total from public.arcade_members where room_id=r.id) m
  );
end;
$$;

revoke execute on all functions in schema arcade_private from public,anon,authenticated;
revoke all on function public.arcade_list_rooms(text,boolean) from public,anon,authenticated;
grant execute on function public.arcade_list_rooms(text,boolean) to anon,authenticated;
