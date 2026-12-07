-- The number that moves on every write (20261103000600_data_version.sql): every table has the trigger, any write moves it.
begin;
select t.assert(
  (select count(*) from pg_tables p
     where p.schemaname = 'public'
       -- the jobs' own lock (20261110000100) and the server-time guard's total (20261207000200) are not household data: taking
       -- the lock or adding time must not move the number
       and p.tablename not in ('site_job_lease', 'cpu_guard_settings', 'cpu_guard_usage')
       and not exists (select 1 from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace
                       where n.nspname = 'public' and c.relname = p.tablename and g.tgname = 'zz_data_version')) = 0,
  'every table in public moves the data version (a new table needs the zz_data_version trigger)');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000c9', 'dv@example.test');
select t.as_user('00000000-0000-0000-0000-0000000000c9');
create temp table dv as select public.data_version() as before;
grant all on dv to authenticated;
select public.create_household('Version household');
select t.assert((select public.data_version() <> before from dv), 'a write by a member moves the number');
update dv set before = public.data_version();
select count(*) from public.assets;
select t.assert((select public.data_version() = before from dv), 'a read does not');
select public.touch_member_activity((select id from public.households where name = 'Version household'));
update dv set before = public.data_version();
select public.touch_member_activity((select id from public.households where name = 'Version household'));
select t.assert((select public.data_version() = before from dv), 'the hourly "someone is around" note within the hour changes no row and does not move it');
select t.as_root();
delete from public.owners where false;
select t.assert((select public.data_version() = before from dv), 'a statement that changes no row does not move it');
insert into public.owners (household_id, display_name) select id, 'Job person' from public.households where name = 'Version household';
select t.assert((select public.data_version() <> before from dv), 'a row written by a job moves it');
rollback;
\echo 'ALL DATA VERSION TESTS PASSED'
