alter table public.arcade_rooms add column closed_at timestamptz;
alter table public.arcade_rooms add column last_activity_before_close timestamptz;

create table arcade_private.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table arcade_private.creation_blocks (
  scope text primary key
);

create function arcade_private.require_admin()
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from arcade_private.admin_users a join auth.users u on u.id = a.user_id
    where a.user_id = auth.uid() and u.is_anonymous is false and u.email is not null
  ) then
    raise exception '등록된 관리자 계정이 필요합니다.' using errcode = '42501';
  end if;
end;
$$;

create function arcade_private.check_room_creation()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if exists (select 1 from arcade_private.creation_blocks where scope in ('*',new.game_id)) then
    raise exception '현재 신규 온라인 방을 만들 수 없습니다.';
  end if;
  return new;
end;
$$;
create trigger check_room_creation before insert on public.arcade_rooms
for each row execute function arcade_private.check_room_creation();

create or replace function arcade_private.cleanup_rooms()
returns integer language plpgsql security definer set search_path = ''
as $$
declare removed integer;
declare today date := arcade_private.usage_day();
begin
  if not pg_try_advisory_xact_lock(754879,2601) then return 0; end if;
  with expired as materialized (
    select id from public.arcade_rooms
    where updated_at <= now()-interval '24 hours' order by updated_at
    limit 200 for update skip locked
  )
  delete from public.arcade_rooms r using expired where r.id = expired.id;
  get diagnostics removed = row_count;
  delete from arcade_private.usage_daily where day < today-364;
  delete from arcade_private.usage_traffic where day < today-364;
  delete from arcade_private.usage_error_daily where day < today-29;
  delete from arcade_private.usage_batches where day < today-2;
  return removed;
end;
$$;

create function public.arcade_admin_report(p_from date,p_to date,p_game text default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare today date := arcade_private.usage_day();
begin
  perform arcade_private.require_admin();
  if p_from is null or p_to is null or p_from > p_to or p_to > today or p_from < today-364 then
    raise exception '오늘부터 최근 365일 이내의 조회 기간을 선택하세요.' using errcode = '22023';
  end if;
  if p_game is not null and not exists (select 1 from public.arcade_games where id=p_game) then
    raise exception '지원하지 않는 게임입니다.' using errcode = '22023';
  end if;
  return (
    with lifecycle as (
      select d.game_id, e.key, sum(e.value::bigint) as total
      from arcade_private.usage_daily d cross join lateral jsonb_each_text(d.totals) e
      where d.day between p_from and p_to group by d.game_id,e.key
    ), totals as (
      select game_id,jsonb_object_agg(key,total) as totals from lifecycle group by game_id
    ), traffic as (
      select game_id,sum(commands+snapshots) as rpc,sum(snapshots) as snapshots,sum(rejections) as rejected,
        sum(commands+snapshots) filter (where is_match) as match_rpc,
        count(distinct scope) filter (where is_match) as active_matches
      from arcade_private.usage_traffic where day between p_from and p_to group by game_id
    ), unfinished as (
      select m.game_id,count(*) as total
      from public.arcade_matches m join public.arcade_rooms r on r.id=m.room_id and r.active_match=m.id
      where r.status='playing' and r.closed_at is null and (m.created_at at time zone 'Asia/Seoul')::date between p_from and p_to
      group by m.game_id
    ), error_totals as (
      select game_id,kind,sum(total) as total from arcade_private.usage_error_daily
      where day between greatest(p_from,today-29) and p_to group by game_id,kind
    ), errors as (
      select game_id,jsonb_object_agg(kind,total) as counts from error_totals group by game_id
    )
    select jsonb_build_object(
      'today',today,'from',p_from,'to',p_to,
      'globalBlocked',exists(select 1 from arcade_private.creation_blocks where scope='*'),
      'games',(select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'blocked',b.scope is not null) order by g.id),'[]')
        from public.arcade_games g left join arcade_private.creation_blocks b on b.scope=g.id),
      'usage',coalesce(jsonb_agg(jsonb_build_object(
        'game',g.id,'totals',coalesce(t.totals,'{}'),'rpc',coalesce(q.rpc,0),
        'snapshots',coalesce(q.snapshots,0),'rejected',coalesce(q.rejected,0),
        'matchRpc',coalesce(q.match_rpc,0),'measuredMatches',coalesce(q.active_matches,0),
        'unfinished',coalesce(u.total,0),'errors',coalesce(e.counts,'{}')
      ) order by g.id),'[]')
    )
    from public.arcade_games g
    left join totals t on t.game_id=g.id
    left join traffic q on q.game_id=g.id
    left join unfinished u on u.game_id=g.id
    left join errors e on e.game_id=g.id
    where p_game is null or g.id=p_game
  );
end;
$$;

create function public.arcade_admin_rooms(p_game text default null,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform arcade_private.require_admin();
  if p_offset is null or p_offset not between 0 and 10000 then
    raise exception '유효하지 않은 페이지입니다.' using errcode = '22023';
  end if;
  return (
    with rooms as (
      select r.id,r.game_id,r.code,r.status,r.created_at,coalesce(r.last_activity_before_close,r.updated_at) as updated_at,
        r.closed_at is not null as closed,
        r.updated_at <= now()-interval '24 hours' as expired,
        (select count(*) from public.arcade_members m where m.room_id=r.id) as participants
      from public.arcade_rooms r where p_game is null or r.game_id=p_game
      order by coalesce(r.last_activity_before_close,r.updated_at) desc,r.id limit 51 offset p_offset
    ), page as (select * from rooms order by updated_at desc,id limit 50)
    select jsonb_build_object(
      'rows',coalesce(jsonb_agg(to_jsonb(page) order by updated_at desc,id),'[]'),
      'more',(select count(*) > 50 from rooms)
    ) from page
  );
end;
$$;

create function public.arcade_admin_set_creation(p_game text,p_blocked boolean)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare target text := coalesce(p_game,'*');
begin
  perform arcade_private.require_admin();
  if p_blocked is null or (p_game is not null and not exists (select 1 from public.arcade_games where id=p_game)) then
    raise exception '게임과 잠금 상태를 확인하세요.' using errcode = '22023';
  end if;
  if p_blocked then
    insert into arcade_private.creation_blocks(scope) values (target) on conflict do nothing;
  else
    delete from arcade_private.creation_blocks where scope=target;
  end if;
  return p_blocked;
end;
$$;

create function public.arcade_admin_cleanup(p_confirmation text)
returns integer language plpgsql security definer set search_path = ''
as $$
begin
  perform arcade_private.require_admin();
  if p_confirmation is distinct from 'CLEANUP' then
    raise exception '정리 확인 값이 필요합니다.' using errcode = '22023';
  end if;
  return arcade_private.cleanup_rooms();
end;
$$;

create function public.arcade_admin_close_room(p_room uuid,p_confirmation text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform arcade_private.require_admin();
  if p_confirmation is null or p_confirmation !~ '^[A-Z0-9]{6}$' then
    raise exception '방 코드를 입력해 폐쇄를 확인하세요.' using errcode = '22023';
  end if;
  -- Publish a normal room revision so existing subscribers recheck access immediately.
  -- Keep the room available to RLS until expiry cleanup removes the row and its matches.
  update public.arcade_rooms
  set closed_at=now(),last_activity_before_close=updated_at,
      updated_at=least(updated_at,now()-interval '24 hours'),revision=revision+1
  where id=p_room and code=p_confirmation and closed_at is null;
  return found;
end;
$$;

revoke execute on all functions in schema arcade_private from public, anon, authenticated;
revoke all on function public.arcade_admin_report(date,date,text),public.arcade_admin_rooms(text,integer),
  public.arcade_admin_set_creation(text,boolean),public.arcade_admin_cleanup(text),public.arcade_admin_close_room(uuid,text)
  from public, anon, authenticated;
grant execute on function public.arcade_admin_report(date,date,text),public.arcade_admin_rooms(text,integer),
  public.arcade_admin_set_creation(text,boolean),public.arcade_admin_cleanup(text),public.arcade_admin_close_room(uuid,text)
  to authenticated;
