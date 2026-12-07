begin;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e7', 'entry@example.test');
select t.as_user('00000000-0000-0000-0000-0000000000e7');
create temp table nctx as select public.create_household('Entry household') as h;
grant all on nctx to authenticated;
select t.as_root();
insert into public.owners (household_id, display_name) select h, 'Owner' from nctx;
insert into public.assets (household_id, owner_id, type, nickname, currency)
  select h, (select id from public.owners where display_name = 'Owner'), 'mutual_fund', n, 'INR'
  from nctx, (values ('Statement Fund'), ('Counted Fund'), ('Plan Fund')) v(n);
create temp table nf as select
  (select id from public.assets where nickname = 'Statement Fund') as s,
  (select id from public.assets where nickname = 'Counted Fund') as c,
  (select id from public.assets where nickname = 'Plan Fund') as p;
grant all on nf to authenticated;
insert into public.mf_positions (asset_id, household_id, fund_name, invested, started_on, sip_monthly)
  select a, h, 'Fund', 10000, current_date - 400, 1000 from nctx, (select unnest(array[s, c, p]) as a from nf) x;

-- 1. a fund with a statement: the count on file, then instalments assumed since ----------------------------------------------
insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, balance_units, source, source_ref)
  select h, (select s from nf), current_date - 60, 'purchase', 10000, 100, 100, 100, 'cas', 'cas:1' from nctx;
update public.mf_positions set units = 100, units_as_of = current_date - 60 where asset_id = (select s from nf);
insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, source, source_ref, description)
  select h, (select s from nf), current_date - d, 'sip', 1000, 10, 100, 'estimate', 'est:' || d, 'Estimated SIP instalment, not yet on a statement'
  from nctx, (values (40), (10), (2)) v(d);

select t.as_user('00000000-0000-0000-0000-0000000000e7');
create temp table r1 as select public.add_fund_transaction((select h from nctx), (select s from nf),
  jsonb_build_object('date', current_date - 5, 'kind', 'purchase', 'amount', 5000, 'units', 50, 'price_on', current_date - 4)) as r;
select t.assert((select (r->>'held')::numeric = 120 and (r->>'kept')::int = 2 and (r->>'unitsKnown')::boolean from r1), 'the units held are the count plus the instalments assumed since, which are kept');
select t.assert((select units = 170 and units_as_of = current_date - 5 and invested = 15000 from public.mf_positions where asset_id = (select s from nf)), 'the count moves to the purchase day with everything held then');
select t.assert((select count(*) from public.mf_transactions where asset_id = (select s from nf) and source = 'bank' and txn_on <= current_date - 5) = 2, 'the instalments up to the purchase stay in the list');
select t.assert((select count(*) from public.mf_transactions where asset_id = (select s from nf) and source = 'estimate') = 1, 'an instalment after it is still an estimate');
select t.assert((select sum(units) from public.mf_transactions where asset_id = (select s from nf) and superseded_on is null) = 180, 'no unit is lost from the list');
select t.assert((select description = 'Entered by hand; units estimated until the price of ' || to_char(current_date - 4, 'YYYY-MM-DD') || ' is out' and balance_units is null
  from public.mf_transactions where id = (select (r->>'lineId')::uuid from r1)), 'a purchase waiting for its day''s price says which day');
select t.assert((select (r->>'pendingPriceOn')::date = current_date - 4 from r1), 'and the answer says so too');
select t.assert(t.throws($q$select public.add_fund_transaction((select h from nctx), (select s from nf), jsonb_build_object('date', current_date - 5, 'kind', 'purchase', 'amount', 1, 'units', 1, 'price_on', current_date - 6))$q$), 'a price day before the payment day is refused');
select t.assert(t.throws($q$select public.add_fund_transaction((select h from nctx), (select s from nf), jsonb_build_object('date', current_date - 5, 'kind', 'redeem', 'amount', 1, 'units', 1, 'price_on', current_date - 4))$q$), 'only a purchase waits for a price');

-- a sale is checked against the units held on its day, and takes the same share of the cost
select t.assert(t.throws($q$select public.add_fund_transaction((select h from nctx), (select s from nf), jsonb_build_object('date', current_date - 3, 'kind', 'redeem', 'amount', 1, 'units', 171))$q$), 'selling more than is held on the day is refused');
select public.add_fund_transaction((select h from nctx), (select s from nf), jsonb_build_object('date', current_date - 3, 'kind', 'redeem', 'amount', 9000, 'units', 85));
select t.assert((select units = 85 and units_as_of = current_date - 3 and invested = 7500 from public.mf_positions where asset_id = (select s from nf)), 'a sale of half the units takes half the cost');

-- a line dated before the count: the count keeps its date and moves by the line
select public.add_fund_transaction((select h from nctx), (select s from nf), jsonb_build_object('date', current_date - 30, 'kind', 'purchase', 'amount', 1500, 'units', 15));
select t.assert((select units = 100 and units_as_of = current_date - 3 and invested = 9000 from public.mf_positions where asset_id = (select s from nf)), 'a line before the count moves the count, not its date');
select t.assert(t.throws($q$select public.add_fund_transaction((select h from nctx), (select s from nf), jsonb_build_object('date', current_date - 90, 'kind', 'purchase', 'amount', 1, 'units', 1))$q$), 'a line before the statement''s first line is refused: its opening units count it');

-- a line dated after the count is counted on top of it: deleting it leaves the count alone, and gives a sale's cost back
select t.as_root();
insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, source, source_ref, description)
  select h, (select s from nf), current_date - 1, 'redeem', -2000, -20, 100, 'bank', 'bank:x', 'Estimated from a bank credit' from nctx;
-- the sale took 20 of the 110 units held then (the count and the instalment on top of it), and the same share of the cost
update public.mf_positions set invested = 7363.64 where asset_id = (select s from nf);
select t.as_user('00000000-0000-0000-0000-0000000000e7');
select public.delete_fund_transaction((select h from nctx), (select id from public.mf_transactions where source_ref = 'bank:x'));
select t.assert((select units = 100 and invested = 9000 from public.mf_positions where asset_id = (select s from nf)), 'deleting a line the count does not include leaves the count as it was');
-- a correction dated after the count takes the count to its date, once
select public.edit_fund_transaction((select h from nctx), (select (r->>'lineId')::uuid from r1), jsonb_build_object('date', current_date - 1, 'kind', 'purchase', 'amount', 5000, 'units', 40));
select t.assert((select units = 100 and units_as_of = current_date - 1 and invested = 9000 from public.mf_positions where asset_id = (select s from nf)), 'a correction moves the count to its date: 100 + the instalment since + 40 in place of 50');
select t.assert((select count(*) from public.mf_transactions where asset_id = (select s from nf) and source = 'estimate') = 0
  and (select count(*) from public.mf_transactions where asset_id = (select s from nf) and source = 'bank') = 3, 'and the instalment up to it is kept');

-- 2. a fund with a count and no line yet: the first line carries what was held before it ---------------------------------------
select t.as_root();
update public.mf_positions set units = 1000, units_as_of = current_date - 20 where asset_id = (select c from nf);
insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, source, source_ref, description)
  select h, (select c from nf), current_date - 10, 'sip', 1000, 5, 200, 'estimate', 'est:c', 'Estimated SIP instalment, not yet on a statement' from nctx;
select t.as_user('00000000-0000-0000-0000-0000000000e7');
create temp table r2 as select public.add_fund_transaction((select h from nctx), (select c from nf),
  jsonb_build_object('date', current_date - 1, 'kind', 'purchase', 'amount', 20000, 'units', 100)) as r;
select t.assert((select balance_units = 1105 from public.mf_transactions where id = (select (r->>'lineId')::uuid from r2)), 'the first line carries the units held before it as its opening balance');
select t.assert((select units = 1105 and units_as_of = current_date - 1 from public.mf_positions where asset_id = (select c from nf)), 'and the count has them all');
select t.assert((select count(*) from public.mf_transactions where asset_id = (select c from nf)) = 1, 'the instalment assumed before it is inside the opening balance');
select public.edit_fund_transaction((select h from nctx), (select (r->>'lineId')::uuid from r2), jsonb_build_object('date', current_date - 1, 'kind', 'purchase', 'amount', 20000, 'units', 120));
select t.assert((select balance_units = 1125 and units = 120 from public.mf_transactions where id = (select (r->>'lineId')::uuid from r2)), 'a correction keeps the opening balance');
select public.add_fund_transaction((select h from nctx), (select c from nf), jsonb_build_object('date', current_date - 1, 'kind', 'purchase', 'amount', 2000, 'units', 10));
select t.assert((select balance_units is null from public.mf_transactions where asset_id = (select c from nf) and units = 10), 'a later line needs no opening balance');
select public.delete_fund_transaction((select h from nctx), (select (r->>'lineId')::uuid from r2));
select t.assert((select balance_units = 1015 from public.mf_transactions where asset_id = (select c from nf) and units = 10), 'deleting the first line hands its opening balance to the next');
select t.assert((select units = 1015 from public.mf_positions where asset_id = (select c from nf)), 'and the count loses only the deleted line');

-- 3. a fund with no count and no line: the units rebuilt from its plan come from the app -----------------------------------------
create temp table r3 as select public.add_fund_transaction((select h from nctx), (select p from nf),
  jsonb_build_object('date', current_date - 2, 'kind', 'purchase', 'amount', 5000, 'units', 25, 'held', 500)) as r;
select t.assert((select balance_units = 525 from public.mf_transactions where id = (select (r->>'lineId')::uuid from r3)), 'the plan''s units are the opening balance of the first line');
select t.assert((select units = 525 and units_as_of = current_date and invested = 15000 from public.mf_positions where asset_id = (select p from nf)), 'and are counted from today');
select t.as_root();
delete from public.mf_transactions where asset_id = (select p from nf);
update public.mf_positions set units = null, units_as_of = null where asset_id = (select p from nf);
select t.as_user('00000000-0000-0000-0000-0000000000e7');
create temp table r4 as select public.add_fund_transaction((select h from nctx), (select p from nf),
  jsonb_build_object('date', current_date - 2, 'kind', 'purchase', 'amount', 5000, 'units', 25)) as r;
select t.assert((select not (r->>'unitsKnown')::boolean from r4) and (select units is null from public.mf_positions where asset_id = (select p from nf)), 'with nothing known about the units held, the count stays unknown');
select t.as_root();
rollback;
\echo 'ALL FUND ENTRY TESTS PASSED'
