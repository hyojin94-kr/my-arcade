alter function arcade_private.clean_settings(jsonb) rename to clean_settings_v1;

create function arcade_private.clean_settings(p jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare mode text := p->>'clockMode';
declare valid jsonb;
begin
  -- Rooms and cached clients without a mode keep the original clock protocol.
  if not (p ? 'clockMode') then return arcade_private.clean_settings_v1(p); end if;
  if jsonb_typeof(p->'clockMode') is distinct from 'string' or mode not in ('normal','timer','hardcore') then
    raise exception '게임 모드를 확인하세요.';
  end if;
  if mode='normal' then p:=p || '{"selectionSeconds":0}';
  elsif mode='hardcore' then p:=p || '{"selectionSeconds":10}';
  end if;
  valid:=arcade_private.clean_settings_v1(p);
  if mode='timer' and (valid->>'selectionSeconds')::integer=0 then raise exception '타이머 제한시간을 선택하세요.'; end if;
  return valid || jsonb_build_object('clockMode',mode);
end;
$$;

create or replace function arcade_private.nimmt_clock(s jsonb, prior jsonb, settings jsonb, at_ms bigint)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  seconds integer := coalesce((settings->>'selectionSeconds')::integer, 0);
  placements integer := jsonb_array_length(s->'events') - coalesce(jsonb_array_length(prior->'events'), 0);
  opened bigint;
begin
  if s->>'phase' = 'round-end' then seconds := 30; end if;
  if seconds = 0 or s->>'phase' = 'end' then return s - 'opensAt' - 'deadline'; end if;
  if prior is not null and (s->>'round', s->>'phase', jsonb_array_length(s->'events')) =
    (prior->>'round', prior->>'phase', jsonb_array_length(prior->'events')) then return s; end if;
  opened := at_ms + case when prior is null or settings->>'clockMode' in ('timer','hardcore') then 0
    else 400 + placements * 3300 + case when prior->>'phase' = 'pick' then 3200 else 0 end end;
  return s || jsonb_build_object('opensAt', opened, 'deadline', opened + seconds * 1000);
end;
$$;

revoke execute on all functions in schema arcade_private from public,anon,authenticated;
