-- A fund sale seen in the bank before the fund statement (20261103000500_fund_bank_sale.sql).
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a9', 'bs-a@example.test'),
  ('00000000-0000-0000-0000-0000000000b9', 'bs-b@example.test');
select t.as_user('00000000-0000-0000-0000-0000000000a9');
create temp table bctx as select public.create_household('Bank sale household') as h;
grant all on bctx to authenticated;
insert into public.owners (household_id, display_name) select h, 'Parent' from bctx;
insert into public.assets (household_id, type, owner_id, nickname)
  select h, 'mutual_fund', (select id from public.owners where display_name = 'Parent'), 'Sample Mid Cap' from bctx;
create temp table ba as select id as a from public.assets where nickname = 'Sample Mid Cap';
grant all on ba to authenticated;
insert into public.mf_positions (asset_id, household_id, fund_name, invested, units, units_as_of)
  select (select a from ba), h, 'HDFC Mid Cap Opportunities Fund', 100000, 1000, date '2026-10-31' from bctx;
-- a SIP instalment assumed after the last count
insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, description, source, source_ref)
  select h, (select a from ba), date '2026-11-05', 'sip', 5000, 50, 100, 'Estimated SIP instalment, not yet on a statement', 'estimate', 'est:2026-11-05' from bctx;

-- 1. a partial sale: the units held include the assumed instalment, which is kept with the sale
select public.record_fund_bank_sale((select h from bctx), (select a from ba), date '2026-11-10', 25000, 100, 250, false, 'bank:L1', 'Estimated from a bank credit, awaiting the fund statement');
select t.assert((select units = 800 and units_as_of = date '2026-11-10' and provenance = 'bank' and invested = 76190.48 from public.mf_positions),
  'units held on the day (1,000 counted + 50 assumed) less the 250 sold; cost down in proportion; dated the sale day');
select t.assert((select count(*) = 1 from public.mf_transactions where source = 'bank' and source_ref = 'est:2026-11-05' and superseded_on is null),
  'the assumed instalment up to the sale is kept with it, not dropped');
select t.assert((select units = -250 and amount = -25000 and kind = 'redeem' and cost_out = 23809.52 and balance_units is null from public.mf_transactions where source_ref = 'bank:L1'),
  'the sale line: units and money out, and the cost it took');
select t.assert((select (public.record_fund_bank_sale((select h from bctx), (select a from ba), date '2026-11-10', 25000, 100, 250, false, 'bank:L1', 'x')->>'recorded')::boolean = false),
  'a bank line is recorded once');
select t.assert((select count(*) = 1 from public.mf_transactions where source_ref = 'bank:L1'), 'still one sale');
select t.assert(t.throws($q$select public.record_fund_bank_sale((select h from bctx), (select a from ba), date '2026-11-10', 1, 100, 1, false, 'manual:1', 'x')$q$),
  'only a bank line reference is accepted');
select t.assert(t.throws($q$select public.record_fund_bank_sale((select h from bctx), (select a from ba), date '2026-11-10', 1, 0, 1, false, 'bank:L9', 'x')$q$),
  'a price is needed');
select t.assert((select (public.record_fund_bank_sale((select h from bctx), (select a from ba), date '2026-11-01', 1000, 100, 10, false, 'bank:OLD', 'x')->>'reason') = 'a later unit count is on file'),
  'a sale before the units were last counted is not recorded');

-- 2. writing an estimated line keeps the assumed instalments; a real line still drops them
select t.as_root();
insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, description, source, source_ref)
  select h, (select a from ba), date '2026-11-15', 'sip', 5000, 50, 100, 'Estimated SIP instalment, not yet on a statement', 'estimate', 'est:2026-11-15' from bctx;
insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, description, source, source_ref)
  select h, (select a from ba), date '2026-11-16', 'redeem', -1, -0.01, 100, 'x', 'bank', 'bank:RAW' from bctx;
select t.assert((select count(*) = 1 from public.mf_transactions where source_ref = 'est:2026-11-15'), 'an estimated line does not drop the instalments before it');
insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, description, source, source_ref)
  select h, (select a from ba), date '2026-11-16', 'purchase', 1, 0.01, 100, 'x', 'cas', 'cas-real' from bctx;
select t.assert((select count(*) = 0 from public.mf_transactions where source_ref = 'est:2026-11-15'), 'a real line still does');
delete from public.mf_transactions where source_ref in ('bank:RAW', 'cas-real');

-- 3. the bank line is gone: the sale is set aside and its units and cost come back
select t.as_user('00000000-0000-0000-0000-0000000000a9');
select t.assert((select (public.undo_fund_bank_sale((select h from bctx), (select a from ba), 'bank:L1', 'The bank line it was estimated from is no longer on file')->>'unitsBack')::boolean),
  'undone, units given back');
select t.assert((select units = 1050 and invested = 100000 from public.mf_positions), 'units and amount invested as before the sale');
select t.assert((select superseded_on is not null and superseded_reason like 'The bank line%' from public.mf_transactions where source_ref = 'bank:L1'),
  'the sale is kept, set aside, never deleted');
select t.assert((select (public.undo_fund_bank_sale((select h from bctx), (select a from ba), 'bank:L1', 'again')->>'undone')::boolean = false), 'undoing twice changes nothing');
select t.assert((select (public.record_fund_bank_sale((select h from bctx), (select a from ba), date '2026-11-10', 25000, 100, 250, false, 'bank:L1', 'x')->>'recorded')::boolean = false),
  'a sale set aside is not made again from the same line');

-- 4. every unit sold
select public.record_fund_bank_sale((select h from bctx), (select a from ba), date '2026-11-11', 95000, 100, null, true, 'bank:L2', 'every unit');
select t.assert((select units = 0 and invested = 0 from public.mf_positions), 'every unit held on the day is sold and the cost goes with them');
select t.assert((select units = -1050 and cost_out = 100000 from public.mf_transactions where source_ref = 'bank:L2'), 'the sale is the whole holding');

-- 5. a fund statement now covers the day: the estimates are set aside by the usual route (a statement line is never touched)
select public.supersede_fund_lines((select h from bctx), (select a from ba), array['bank:L2', 'est:2026-11-05'], 'statement-to:2026-11-30', date '2026-11-30', 'A fund statement to 2026-11-30 covers this day');
select t.assert((select count(*) = 0 from public.mf_transactions where source = 'bank' and superseded_on is null), 'nothing estimated is left counted');

-- 6. another household cannot record or undo
select t.as_user('00000000-0000-0000-0000-0000000000b9');
select t.assert(t.throws($q$select public.record_fund_bank_sale((select h from bctx), (select a from ba), date '2026-11-12', 100, 100, 1, false, 'bank:X', 'x')$q$),
  'an outsider cannot record a sale');
select t.assert(t.throws($q$select public.undo_fund_bank_sale((select h from bctx), (select a from ba), 'bank:L2', 'x')$q$),
  'nor undo one');
select t.as_root();
rollback;
\echo 'ALL FUND BANK SALE TESTS PASSED'
