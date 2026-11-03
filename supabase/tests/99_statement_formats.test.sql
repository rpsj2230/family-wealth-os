begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000aa', 'sf-a@example.test'),
  ('00000000-0000-0000-0000-0000000000bb', 'sf-b@example.test');
select t.as_user('00000000-0000-0000-0000-0000000000aa');
create temp table fctx as select public.create_household('Format household') as h;
grant all on fctx to authenticated;
insert into public.statement_formats (household_id, bank, name, identify, table_start, skip)
  select h, 'Sample Bank', 'Sample Bank savings', array['Sample Bank Ltd'], 'Date Particulars', array['Page'] from fctx;
select t.assert((select count(*) = 1 from public.statement_formats), 'a member saves a format');
update public.statement_formats set enabled = false;
select t.assert((select not enabled from public.statement_formats), 'a member switches it off');
select t.assert(t.throws($q$insert into public.statement_formats (household_id, bank, name, date_order) select h, 'X Bank', 'X format', 'ymd' from fctx$q$), 'an unknown date order is refused');
select t.as_user('00000000-0000-0000-0000-0000000000bb');
select t.assert((select count(*) = 0 from public.statement_formats), 'outsiders see no formats');
select t.assert(t.throws($q$insert into public.statement_formats (household_id, bank, name) select h, 'Y Bank', 'Y format' from fctx$q$), 'outsiders cannot add one');
select t.as_root();
rollback;
\echo 'ALL STATEMENT FORMAT TESTS PASSED'
