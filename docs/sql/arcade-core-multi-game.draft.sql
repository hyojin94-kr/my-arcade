-- Review draft. Keep outside supabase/migrations until deployment is authorized.
-- Before promotion, query existing rows for a room/game or active-match mismatch.
-- Do not rewrite previous migrations or silently repair existing rows.
begin;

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

commit;
