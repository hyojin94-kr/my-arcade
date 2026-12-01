-- Read-only. Run in the existing project as a database administrator before approving deployment.
begin read only;
select version from supabase_migrations.schema_migrations order by version;

select count(*) as inconsistent_room_game
from public.arcade_matches m left join public.arcade_rooms r on r.id=m.room_id
where r.id is null or r.game_id<>m.game_id;

select count(*) as inconsistent_active_match
from public.arcade_rooms r left join public.arcade_matches m on m.id=r.active_match
where r.active_match is not null and (m.id is null or m.room_id<>r.id or m.game_id<>r.game_id);

select to_regprocedure('public.arcade_command(text,text,jsonb)') as command,
       to_regprocedure('public.arcade_snapshot(text,boolean)') as snapshot,
       to_regprocedure('public.arcade_reaction_access(text,boolean)') as reactions;

select pubname,schemaname,tablename from pg_publication_tables
where pubname='supabase_realtime' and schemaname='public' and tablename='arcade_rooms';
rollback;
