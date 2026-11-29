-- Give each active match participant a topic that only that participant can publish to.
create function public.arcade_reaction_access(p_topic text,p_write boolean)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case
    when auth.uid() is null or p_topic is null or
      p_topic !~ '^arcade-reaction:[0-9a-f-]{36}:[0-9a-f-]{36}:[0-9a-f-]{36}$' then false
    else exists (
      select 1 from public.arcade_rooms r
      join public.arcade_members m on m.room_id=r.id and m.user_id::text=split_part(p_topic,':',4)
      where r.id::text=split_part(p_topic,':',2) and r.active_match::text=split_part(p_topic,':',3)
        and r.status='playing' and public.arcade_is_member(r.id)
        and (not p_write or m.user_id=auth.uid())
    )
  end
$$;

revoke all on function public.arcade_reaction_access(text,boolean) from public, anon, authenticated;
grant execute on function public.arcade_reaction_access(text,boolean) to authenticated;

create policy arcade_reaction_read on realtime.messages
  for select to authenticated using (extension='broadcast' and public.arcade_reaction_access((select realtime.topic()),false));
create policy arcade_reaction_write on realtime.messages
  for insert to authenticated with check (extension='broadcast' and public.arcade_reaction_access((select realtime.topic()),true));
