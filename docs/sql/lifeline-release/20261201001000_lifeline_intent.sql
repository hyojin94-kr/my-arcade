-- Stage only after the ARCADE CORE and LIFELINE migrations.
begin;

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
commit;
