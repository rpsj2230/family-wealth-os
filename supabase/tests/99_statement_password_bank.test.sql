begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a9', 'pw-a@example.test'),
  ('00000000-0000-0000-0000-0000000000b9', 'pw-b@example.test');
select t.as_user('00000000-0000-0000-0000-0000000000a9');
create temp table pctx as select public.create_household('Password household') as h;
grant all on pctx to authenticated;
insert into public.owners (household_id, display_name) select h, 'Asha' from pctx;
insert into public.owners (household_id, display_name) select h, 'Ravi' from pctx;
insert into public.institutions (household_id, name) select h, 'Sample Bank' from pctx;
insert into public.institutions (household_id, name) select h, 'Other Bank' from pctx;
create temp view pw_ids as select
  (select id from public.owners where display_name = 'Asha') as asha,
  (select id from public.owners where display_name = 'Ravi') as ravi,
  (select id from public.institutions where name = 'Sample Bank') as b1,
  (select id from public.institutions where name = 'Other Bank') as b2;
grant select on pw_ids to authenticated;
-- one password per bank per person, each kept apart
select public.set_bank_statement_password((select h from pctx), (select asha from pw_ids), (select b1 from pw_ids), 'ASHA0101');
select public.set_bank_statement_password((select h from pctx), (select asha from pw_ids), (select b2 from pw_ids), 'cust12345');
select public.set_bank_statement_password((select h from pctx), (select ravi from pw_ids), (select b1 from pw_ids), 'RAVI0202');
select t.assert((select count(*) = 3 from public.bank_statement_passwords((select h from pctx))), 'each bank and person keeps its own password');
-- saving again for the same bank and person replaces it
select public.set_bank_statement_password((select h from pctx), (select asha from pw_ids), (select b1 from pw_ids), 'ASHA0102');
select t.assert((select count(*) = 3 from public.bank_statement_passwords((select h from pctx))), 'saving again replaces, it does not add');
-- the same password may serve two banks of one person
select public.set_bank_statement_password((select h from pctx), (select asha from pw_ids), (select b2 from pw_ids), 'ASHA0102');
select t.assert((select count(*) = 2 from public.bank_statement_passwords((select h from pctx)) where owner_id = (select asha from pw_ids)), 'two banks may use the same password');
-- the list never carries a password
select t.assert(t.throws($q$select * from public.statement_passwords$q$), 'a member cannot read the passwords back');
select t.assert(t.throws($q$select public.set_bank_statement_password((select h from pctx), (select asha from pw_ids), (select b1 from pw_ids), '')$q$), 'an empty password is refused');
-- passwords not tied to a bank still work, and are counted apart
select public.add_statement_password((select h from pctx), (select asha from pw_ids), 'Fund#1');
select t.assert((select saved = 1 from public.statement_password_counts((select h from pctx)) where owner_id = (select asha from pw_ids)), 'a password with no bank is counted on its own');
select public.clear_statement_passwords((select h from pctx), (select asha from pw_ids));
select t.assert((select count(*) = 3 from public.bank_statement_passwords((select h from pctx))), 'clearing the general ones leaves the bank ones');
-- remove one bank's password
select public.remove_bank_statement_password((select h from pctx), (select ravi from pw_ids), (select b1 from pw_ids));
select t.assert((select count(*) = 2 from public.bank_statement_passwords((select h from pctx))), 'one bank password is removed on its own');
select t.assert(not exists (select 1 from public.audit_events where after::text like '%ASHA01%' or before::text like '%ASHA01%'), 'the audit log never copies a password');
-- another household cannot touch them
select t.as_user('00000000-0000-0000-0000-0000000000b9');
select t.assert(t.throws($q$select * from public.bank_statement_passwords((select h from pctx))$q$), 'outsiders cannot list them');
select t.assert(t.throws($q$select public.set_bank_statement_password((select h from pctx), (select asha from pw_ids), (select b1 from pw_ids), 'x')$q$), 'outsiders cannot save one');
select t.assert(t.throws($q$select public.remove_bank_statement_password((select h from pctx), (select asha from pw_ids), (select b1 from pw_ids))$q$), 'outsiders cannot remove one');
-- a bank of another household is refused
select t.as_root();
insert into public.households (name) values ('Elsewhere');
insert into public.institutions (household_id, name) select id, 'Far Bank' from public.households where name = 'Elsewhere';
select t.as_user('00000000-0000-0000-0000-0000000000a9');
select t.assert(t.throws($q$select public.set_bank_statement_password((select h from pctx), (select asha from pw_ids), (select id from public.institutions where name = 'Far Bank'), 'x')$q$), 'a bank of another household is refused');
-- the job (service role) reads them with their bank
select t.as_root();
grant all on public.statement_passwords to service_role;
set local role service_role;
create temp table svc_seen as select count(*) as n from public.statement_passwords where institution_id is not null;
reset role;
select t.assert((select n = 2 from svc_seen), 'the scan reads each password with its bank');
rollback;
\echo 'ALL STATEMENT PASSWORD PER BANK TESTS PASSED'
