-- Anonymized lifecycle totals and one traffic counter per game scope and Korean calendar day.
alter table public.arcade_rooms add column created_at timestamptz;
alter table public.arcade_rooms alter column created_at set default now();

create table arcade_private.usage_daily (
  day date not null,
  game_id text not null,
  shard smallint not null,
  totals jsonb not null,
  primary key (day, game_id, shard)
);

create table arcade_private.usage_traffic (
  day date not null,
  game_id text not null,
  scope uuid not null,
  is_match boolean not null,
  commands bigint not null,
  snapshots bigint not null,
  rejections bigint not null,
  primary key (day, game_id, scope, is_match)
);

create table arcade_private.usage_batches (
  id uuid primary key,
  day date not null
);
create index usage_batches_day on arcade_private.usage_batches(day);

create table arcade_private.usage_error_daily (
  day date not null,
  game_id text not null,
  kind text not null,
  total bigint not null,
  primary key (day, game_id, kind)
);

create function arcade_private.usage_day()
returns date language sql stable set search_path = ''
as $$ select (statement_timestamp() at time zone 'Asia/Seoul')::date $$;

-- Separate game/date shards limit contention across simultaneous rooms.
create function arcade_private.merge_usage(a jsonb, b jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_object_agg(key, total),'{}')
  from (
    select key, sum(value::bigint) as total
    from (select * from jsonb_each_text(a) union all select * from jsonb_each_text(b)) as entries
    group by key
  ) as sums
$$;

create function arcade_private.usage_add(p_game text, p_scope uuid, p_delta jsonb)
returns void language sql set search_path = ''
as $$
  insert into arcade_private.usage_daily(day,game_id,shard,totals)
  values (arcade_private.usage_day(),p_game,(hashtext(p_scope::text) & 15)::smallint,p_delta)
  on conflict (day,game_id,shard) do update
  set totals = arcade_private.merge_usage(usage_daily.totals,excluded.totals)
$$;

create function arcade_private.usage_room_created()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform arcade_private.usage_add(new.game_id,new.id,'{"rooms":1}');
  return new;
end;
$$;
create trigger usage_room_created after insert on public.arcade_rooms
for each row execute function arcade_private.usage_room_created();

-- This adapter reads only public match progress. New games can feed usage_add from their own state transitions.
create function arcade_private.usage_match_progress()
returns trigger language plpgsql set search_path = ''
as $$
declare
  before_turns integer;
  after_turns integer;
  substituted integer;
  human_seats integer;
  delta jsonb := '{}';
begin
  if new.state = '{}' or new.game_id <> '6nimmt' then return new; end if;
  if old.state = '{}' then
    select count(*) into human_seats from jsonb_array_elements(new.state->'players') player
    where player->>'level' = 'human';
    delta := jsonb_build_object('started',1,'participants',human_seats);
  end if;
  before_turns := coalesce((old.state->>'round')::integer,1)
    - case when old.state->>'phase' in ('round-end','end') then 0 else 1 end;
  after_turns := (new.state->>'round')::integer
    - case when new.state->>'phase' in ('round-end','end') then 0 else 1 end;
  if after_turns > before_turns then
    delta := delta || jsonb_build_object('turns',after_turns-before_turns,'rounds',after_turns/10-before_turns/10);
  end if;
  select count(*) into substituted
  from jsonb_array_elements(coalesce(nullif(new.state->'substitutes','null'),'[]')) with ordinality as seat(value,position)
  where value = 'true' and old.state->'substitutes'->((position-1)::integer) is distinct from 'true'::jsonb;
  if substituted > 0 then
    delta := delta || jsonb_build_object('departures',substituted,'replacements',substituted);
  end if;
  if delta <> '{}' then perform arcade_private.usage_add(new.game_id,new.room_id,delta); end if;
  return new;
end;
$$;
create trigger usage_match_progress after update of state on public.arcade_matches
for each row when (old.state is distinct from new.state) execute function arcade_private.usage_match_progress();

create function arcade_private.usage_match_result()
returns trigger language plpgsql set search_path = ''
as $$
declare m public.arcade_matches;
begin
  select * into m from public.arcade_matches where id = new.match_id;
  perform arcade_private.usage_add(m.game_id,m.room_id,jsonb_build_object(
    'completed',1,'seconds',greatest(0,round(extract(epoch from new.finished_at-m.created_at))::bigint)
  ));
  return new;
end;
$$;
create trigger usage_match_result after insert on public.arcade_results
for each row execute function arcade_private.usage_match_result();

create function arcade_private.usage_match_removed()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if old.state <> '{}' and old.state->>'phase' is distinct from 'end'
    and not exists (select 1 from public.arcade_results where match_id = old.id) then
    perform arcade_private.usage_add(old.game_id,old.room_id,'{"endedEarly":1}');
  end if;
  return old;
end;
$$;
create trigger usage_match_removed before delete on public.arcade_matches
for each row execute function arcade_private.usage_match_removed();

create function arcade_private.usage_rpc(p_response jsonb, p_snapshot boolean, p_match boolean)
returns void language sql set search_path = ''
as $$
  insert into arcade_private.usage_traffic(day,game_id,scope,is_match,commands,snapshots,rejections)
  values (
    arcade_private.usage_day(),p_response->>'game',
    coalesce(case when p_match then (p_response->>'matchId')::uuid end,(p_response->>'id')::uuid),
    p_match and p_response->>'matchId' is not null,
    case when p_snapshot then 0 else 1 end,case when p_snapshot then 1 else 0 end,
    case when p_response->>'rejected' is not null then 1 else 0 end
  )
  on conflict (day,game_id,scope,is_match) do update set
    commands = usage_traffic.commands + excluded.commands,
    snapshots = usage_traffic.snapshots + excluded.snapshots,
    rejections = usage_traffic.rejections + excluded.rejections
$$;

create function arcade_private.usage_sample(p_game text,p_scope uuid,p_sample jsonb)
returns void language plpgsql set search_path = ''
as $$
declare sample_id text := p_sample->>'id';
declare created text := p_sample->>'created';
declare now_ms bigint := floor(extract(epoch from statement_timestamp())*1000);
declare counters jsonb;
declare error_counts jsonb;
begin
  if sample_id is null or sample_id !~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    or jsonb_typeof(p_sample->'counts') is distinct from 'object' then return; end if;
  if created is null or created !~ '^[0-9]{13}$' then return; end if;
  if created::bigint not between now_ms-129600000 and now_ms+3600000 then return; end if;
  select jsonb_object_agg(key,value::bigint) filter (where key not like 'error%'),
         jsonb_object_agg(key,value::bigint) filter (where key like 'error%')
  into counters,error_counts
  from jsonb_each_text(p_sample->'counts')
  where key in ('realtimeSent','realtimeReceived','emojiSent','emojiReceived','bytesSent','bytesReceived',
                'errorNetwork','errorDenied','errorValidation','errorServer')
    and value ~ '^[0-9]{1,9}$'
    and case when key in ('bytesSent','bytesReceived') then length(value) <= 8 else length(value) <= 5 end;
  if counters is null and error_counts is null then return; end if;
  insert into arcade_private.usage_batches(id,day) values (sample_id::uuid,arcade_private.usage_day())
  on conflict do nothing;
  if not found then return; end if;
  perform arcade_private.usage_add(p_game,p_scope,coalesce(counters,'{}') || jsonb_build_object(
    'clientErrors',coalesce((select sum(value::bigint) from jsonb_each_text(error_counts)),0)));
  if error_counts is not null then
    insert into arcade_private.usage_error_daily(day,game_id,kind,total)
    select arcade_private.usage_day(),p_game,key,value::bigint from jsonb_each_text(error_counts)
    order by key
    on conflict (day,game_id,kind) do update set total = usage_error_daily.total + excluded.total;
  end if;
end;
$$;

alter function public.arcade_command(text,text,jsonb) set schema arcade_private;
alter function arcade_private.arcade_command(text,text,jsonb) rename to arcade_command_game;
alter function public.arcade_snapshot(text,boolean) set schema arcade_private;
alter function arcade_private.arcade_snapshot(text,boolean) rename to arcade_snapshot_game;

create function public.arcade_command(p_action text, p_code text default null, p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare response jsonb;
declare old_context text := current_setting('arcade.in_command',true);
begin
  perform set_config('arcade.in_command','yes',true);
  response := arcade_private.arcade_command_game(p_action,p_code,p_payload - '_usage');
  perform set_config('arcade.in_command',coalesce(old_context,''),true);
  perform arcade_private.usage_rpc(response,false,p_action in ('start','pick','take','pulse','withdraw','round-ready'));
  if p_payload ? '_usage' then
    perform arcade_private.usage_sample(response->>'game',(response->>'id')::uuid,p_payload->'_usage');
  end if;
  return response;
end;
$$;

create function public.arcade_snapshot(p_code text, p_match boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare response jsonb;
begin
  response := arcade_private.arcade_snapshot_game(p_code,p_match);
  if current_setting('arcade.in_command',true) is distinct from 'yes' then
    perform arcade_private.usage_rpc(response,true,coalesce(p_match,false));
  end if;
  return response;
end;
$$;

revoke execute on all functions in schema arcade_private from public, anon, authenticated;
revoke all on function public.arcade_command(text,text,jsonb), public.arcade_snapshot(text,boolean) from public, anon, authenticated;
grant execute on function public.arcade_command(text,text,jsonb), public.arcade_snapshot(text,boolean) to authenticated;
