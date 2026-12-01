-- Read-only psql script. Run on the source and the isolated recovery database.
-- Outputs counts, schema fingerprints and permissions without printing application rows.
set timezone = 'UTC';

select format('select %L as table_name, count(*) as row_count from %I.%I;',
  schemaname||'.'||tablename,schemaname,tablename)
from pg_tables
where (schemaname in ('public','arcade_private') or
       schemaname='auth' and tablename in ('users','identities') or
       schemaname='supabase_migrations' and tablename='schema_migrations')
order by schemaname,tablename
\gexec

select version,md5(to_jsonb(m)::text) as record_fingerprint
from supabase_migrations.schema_migrations m order by version;

select count(*) as inconsistent_room_game
from public.arcade_matches m left join public.arcade_rooms r on r.id=m.room_id
where r.id is null or r.game_id<>m.game_id;

select count(*) as inconsistent_active_match
from public.arcade_rooms r left join public.arcade_matches m on m.id=r.active_match
where r.active_match is not null and (m.id is null or m.room_id<>r.id or m.game_id<>r.game_id);

select (select count(*) from public.arcade_profiles p left join auth.users u on u.id=p.user_id where u.id is null) as orphan_profiles,
       (select count(*) from arcade_private.admin_users a left join auth.users u on u.id=a.user_id where u.id is null) as orphan_admins,
       (select count(*) from auth.identities i left join auth.users u on u.id=i.user_id where u.id is null) as orphan_identities;

select n.nspname as schema_name,p.oid::regprocedure::text as routine,
       md5(pg_get_functiondef(p.oid)) as definition_fingerprint,p.prosecdef as security_definer,p.proacl as grants
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','arcade_private') and p.prokind in ('f','p')
  and (n.nspname='arcade_private' or p.proname like 'arcade\_%')
order by 1,2;

select n.nspname as schema_name,c.relname as table_name,c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as rls_forced,c.relacl as grants
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind in ('r','p') and (n.nspname='arcade_private' or
  n.nspname='public' and c.relname like 'arcade\_%')
order by 1,2;

select schemaname,tablename,policyname,permissive,roles,cmd,md5(coalesce(qual,'')||'|'||coalesce(with_check,'')) as policy_fingerprint
from pg_policies where policyname like 'arcade\_%' order by 1,2,3;

select has_function_privilege('authenticated','public.arcade_command(text,text,jsonb)','EXECUTE') as member_command_ok,
       has_function_privilege('authenticated','public.arcade_snapshot(text,boolean)','EXECUTE') as member_snapshot_ok,
       has_function_privilege('authenticated','public.arcade_reaction_access(text,boolean)','EXECUTE') as member_reactions_ok,
       not has_function_privilege('anon','public.arcade_command(text,text,jsonb)','EXECUTE') as anonymous_command_denied,
       not has_table_privilege('authenticated','public.arcade_matches','SELECT') as private_match_denied;

select exists(select 1 from pg_publication_tables
  where pubname='supabase_realtime' and schemaname='public' and tablename='arcade_rooms') as realtime_ok;
