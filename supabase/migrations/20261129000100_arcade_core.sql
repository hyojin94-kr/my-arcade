create schema if not exists arcade_private;
revoke all on schema arcade_private from public, anon, authenticated;

create table public.arcade_games (
  id text primary key,
  default_settings jsonb not null
);

insert into public.arcade_games (id, default_settings) values
  ('6nimmt', '{"humans":2,"npcs":[{"name":"NPC 1","level":"normal"},{"name":"NPC 2","level":"normal"},{"name":"NPC 3","level":"normal"},{"name":"NPC 4","level":"normal"}]}');

create table public.arcade_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null default '' check (char_length(nickname) <= 16)
);

create table public.arcade_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  game_id text not null references public.arcade_games(id),
  host_id uuid not null references public.arcade_profiles(user_id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished')),
  settings jsonb not null,
  active_match uuid,
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);

create index arcade_rooms_activity on public.arcade_rooms(updated_at);
create index arcade_rooms_host on public.arcade_rooms(host_id);

create table public.arcade_members (
  room_id uuid not null references public.arcade_rooms(id) on delete cascade,
  user_id uuid not null references public.arcade_profiles(user_id) on delete cascade,
  joined_order bigint generated always as identity,
  name text not null check (char_length(name) between 1 and 16),
  ready boolean not null default false,
  primary key (room_id, user_id)
);

create index arcade_members_user on public.arcade_members(user_id);

create table public.arcade_matches (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.arcade_rooms(id) on delete cascade,
  game_id text not null references public.arcade_games(id),
  state jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index arcade_matches_room on public.arcade_matches(room_id);

create table public.arcade_player_states (
  match_id uuid not null references public.arcade_matches(id) on delete cascade,
  seat smallint not null check (seat >= 0),
  user_id uuid references public.arcade_profiles(user_id) on delete set null,
  state jsonb not null,
  primary key (match_id, seat)
);

create index arcade_player_states_user on public.arcade_player_states(user_id);

create table public.arcade_turn_actions (
  match_id uuid not null references public.arcade_matches(id) on delete cascade,
  round integer not null check (round > 0),
  seat smallint not null,
  action text not null,
  ordinal integer not null,
  payload jsonb not null,
  occurred_at timestamptz not null default now(),
  primary key (match_id, round, seat, action, ordinal)
);

create table public.arcade_results (
  match_id uuid primary key references public.arcade_matches(id) on delete cascade,
  rankings jsonb not null,
  finished_at timestamptz not null default now()
);

alter table public.arcade_games enable row level security;
alter table public.arcade_profiles enable row level security;
alter table public.arcade_rooms enable row level security;
alter table public.arcade_members enable row level security;
alter table public.arcade_matches enable row level security;
alter table public.arcade_player_states enable row level security;
alter table public.arcade_turn_actions enable row level security;
alter table public.arcade_results enable row level security;

revoke all on public.arcade_games, public.arcade_profiles, public.arcade_rooms, public.arcade_members,
  public.arcade_matches, public.arcade_player_states, public.arcade_turn_actions, public.arcade_results
  from public, anon, authenticated;

create function public.arcade_is_member(p_room uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.arcade_members m where m.room_id = p_room and m.user_id = auth.uid())
$$;

revoke all on function public.arcade_is_member(uuid) from public, anon, authenticated;
grant execute on function public.arcade_is_member(uuid) to authenticated;

grant select on public.arcade_profiles, public.arcade_rooms, public.arcade_player_states to authenticated;

create policy arcade_profile_owner on public.arcade_profiles
  for select to authenticated using (user_id = (select auth.uid()));
create policy arcade_room_member on public.arcade_rooms
  for select to authenticated using (public.arcade_is_member(id));
create policy arcade_own_state on public.arcade_player_states
  for select to authenticated using (user_id = (select auth.uid()));

alter publication supabase_realtime add table public.arcade_rooms;

create policy arcade_room_presence_read on realtime.messages
  for select to authenticated using (
    extension = 'presence' and exists (
      select 1 from public.arcade_rooms r
      where ('arcade:' || r.id::text) = (select realtime.topic())
    )
  );
create policy arcade_room_presence_write on realtime.messages
  for insert to authenticated with check (
    extension = 'presence' and exists (
      select 1 from public.arcade_rooms r
      where ('arcade:' || r.id::text) = (select realtime.topic())
    )
  );

create function public.arcade_profile(p_nickname text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  name text;
begin
  if uid is null then raise exception '로그인이 필요합니다.'; end if;
  if p_nickname is null then
    insert into public.arcade_profiles(user_id) values (uid) on conflict do nothing;
  else
    name := regexp_replace(p_nickname, '^\s+|\s+$', '', 'g');
    if char_length(name) not between 1 and 16 then raise exception '닉네임은 1~16자로 입력하세요.'; end if;
    insert into public.arcade_profiles(user_id, nickname) values (uid, name)
      on conflict (user_id) do update set nickname = excluded.nickname;
  end if;
  select p.nickname into name from public.arcade_profiles p where p.user_id = uid;
  return jsonb_build_object('id', uid, 'nickname', name);
end;
$$;

create function arcade_private.room_view(p_room public.arcade_rooms, p_viewer uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_room.id, 'code', p_room.code, 'game', p_room.game_id, 'host', p_room.host_id,
    'status', p_room.status, 'settings', p_room.settings, 'revision', p_room.revision,
    'viewer', p_viewer, 'matchId', p_room.active_match,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', m.name, 'ready', m.ready) order by m.joined_order)
      from public.arcade_members m where m.room_id = p_room.id
    ), '[]'::jsonb)
  )
$$;

create function arcade_private.clean_settings(p jsonb)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  humans integer;
  npc jsonb;
  npcs jsonb := '[]';
  name text;
begin
  if jsonb_typeof(p->'humans') is distinct from 'number' or coalesce(p->>'humans', '') !~ '^[2-6]$'
    or jsonb_typeof(p->'npcs') is distinct from 'array' then
    raise exception '실제 플레이어는 2~6명, 전체 좌석은 최대 6명입니다.';
  end if;
  humans := (p->>'humans')::integer;
  if humans + jsonb_array_length(p->'npcs') > 6 then raise exception '전체 좌석은 최대 6명입니다.'; end if;
  for npc in select value from jsonb_array_elements(p->'npcs') loop
    name := regexp_replace(npc->>'name', '^\s+|\s+$', '', 'g');
    if jsonb_typeof(npc->'name') is distinct from 'string' or char_length(name) not between 1 and 16
      or coalesce(npc->>'level', '') not in ('easy', 'normal', 'hard') then
      raise exception 'NPC 이름과 난이도를 확인하세요.';
    end if;
    npcs := npcs || jsonb_build_array(jsonb_build_object('name', name, 'level', npc->>'level'));
  end loop;
  return jsonb_build_object('humans', humans, 'npcs', npcs);
end;
$$;

create function arcade_private.cleanup_rooms()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare removed integer;
begin
  delete from public.arcade_rooms where updated_at <= now() - interval '24 hours';
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke execute on all functions in schema arcade_private from public, anon, authenticated;
revoke all on function public.arcade_profile(text) from public, anon, authenticated;
grant execute on function public.arcade_profile(text) to authenticated;
