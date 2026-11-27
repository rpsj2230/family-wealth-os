-- A fund sale seen in the bank before the fund statement (packages/core/src/fund-bank-sale.ts). A credit from a fund house that no
-- statement has yet is recorded at once as an estimated sale of the one fund it fits, so the fund's units, value, profit and the
-- net-worth history move on the day the money arrives, not a month later. The estimate is provisional (source 'bank'):
--  1. record_fund_bank_sale: in one step, the units held on the sale day (the count on file plus the lines after it), the SIP
--     instalments assumed up to that day kept with the sale (source 'bank', so they are not dropped while their units are in the
--     count), the sale line, and the fund's units, their date and the amount invested taken down in proportion. A line is recorded
--     once (its reference is the bank line's); a second call for it changes nothing.
--  2. undo_fund_bank_sale: the bank line an estimate came from is gone (a duplicate removed, a misread corrected): the sale is set
--     aside, never deleted, and the units and cost it took are given back while the fund's count is still the estimate's own.
--  3. A fund statement that covers the day replaces the estimate (it is provisional in the statement comparison) and sets the units
--     itself; the job then sets aside any estimate a statement covers (supersede_fund_lines), so nothing is counted twice.
--  4. Writing an estimated line no longer drops the assumed SIP instalments up to it: only a real line does.
--  5. mf_transactions.cost_out: the amount invested an estimated sale took off the fund, so undoing it gives exactly that back.

alter table public.mf_transactions add column if not exists cost_out numeric(18,2);

create or replace function public.drop_estimates_on_real() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source not in ('estimate', 'bank') then
    delete from public.mf_transactions
      where asset_id = new.asset_id and source = 'estimate' and txn_on <= new.txn_on and superseded_on is null;
  end if;
  return new;
end $$;

create or replace function public.record_fund_bank_sale(
  p_household uuid, p_asset uuid, p_date date, p_amount numeric, p_nav numeric, p_units numeric, p_all boolean,
  p_ref text, p_note text
) returns jsonb language plpgsql set search_path = public as $$
declare
  pos public.mf_positions%rowtype;
  v_held numeric; v_units numeric; v_inv numeric; v_left numeric; v_counted boolean;
begin
  -- a signed-in person only for their own household; the daily job (service role) has no user
  if auth.uid() is not null and not public.is_member(p_household) then
    raise exception 'not a member of this household' using errcode = '42501';
  end if;
  if p_ref is null or p_ref !~ '^bank:' or length(p_ref) > 200 then raise exception 'a bank line reference is needed'; end if;
  if p_date is null or p_amount is null or p_amount <= 0 then raise exception 'a date and an amount are needed'; end if;
  if p_nav is null or p_nav <= 0 then raise exception 'a price is needed'; end if;
  perform 1 from public.assets where id = p_asset and household_id = p_household and type = 'mutual_fund';
  if not found then raise exception 'unknown fund'; end if;
  select * into pos from public.mf_positions where asset_id = p_asset and household_id = p_household for update;
  if not found then raise exception 'the fund has no position'; end if;
  -- made once: live or set aside, a sale from this bank line is never made again
  if exists (select 1 from public.mf_transactions where asset_id = p_asset and source_ref = p_ref) then
    return jsonb_build_object('recorded', false, 'reason', 'already recorded');
  end if;

  v_counted := pos.units is not null and pos.units_as_of is not null and pos.units_as_of <= p_date;
  select coalesce(case when v_counted then pos.units else 0 end, 0) + coalesce(sum(t.units), 0) into v_held
    from public.mf_transactions t
    where t.asset_id = p_asset and t.superseded_on is null and t.txn_on <= p_date
      and (not v_counted or t.txn_on > pos.units_as_of);
  v_held := round(v_held, 4);
  if pos.units_as_of is not null and pos.units_as_of > p_date then
    return jsonb_build_object('recorded', false, 'reason', 'a later unit count is on file');
  end if;
  if v_held <= 0 then return jsonb_build_object('recorded', false, 'reason', 'no units held on that day'); end if;
  v_units := case when coalesce(p_all, false) then v_held else least(round(abs(coalesce(p_units, p_amount / p_nav)), 4), v_held) end;
  if v_units <= 0 then return jsonb_build_object('recorded', false, 'reason', 'no units to sell'); end if;

  -- the instalments assumed up to the sale are in the count now: kept with the sale, and replaced with it by the statement
  update public.mf_transactions set source = 'bank'
    where asset_id = p_asset and source = 'estimate' and superseded_on is null and txn_on <= p_date;

  v_left := greatest(0, round(v_held - v_units, 4));
  v_inv := case when v_left = 0 then 0 else greatest(0, coalesce(pos.invested, 0) * (v_left / v_held)) end;
  insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, balance_units, description, source,
                                      source_ref, cost_out)
    values (p_household, p_asset, p_date, 'redeem', -round(p_amount, 2), -v_units, p_nav, null,
            left(coalesce(nullif(p_note, ''), 'Estimated from a bank credit, awaiting the fund statement'), 200), 'bank', p_ref,
            round(coalesce(pos.invested, 0) - v_inv, 2));
  update public.mf_positions set units = v_left, units_as_of = p_date, invested = round(v_inv, 2), provenance = 'bank'
    where asset_id = p_asset and household_id = p_household;
  return jsonb_build_object('recorded', true, 'held', v_held, 'units', v_units, 'left', v_left,
                            'invested', round(v_inv, 2), 'investedBefore', pos.invested);
end $$;
revoke all on function public.record_fund_bank_sale(uuid, uuid, date, numeric, numeric, numeric, boolean, text, text) from public, anon;
grant execute on function public.record_fund_bank_sale(uuid, uuid, date, numeric, numeric, numeric, boolean, text, text)
  to authenticated, service_role;

create or replace function public.undo_fund_bank_sale(p_household uuid, p_asset uuid, p_ref text, p_reason text)
returns jsonb language plpgsql set search_path = public as $$
declare
  pos public.mf_positions%rowtype; t public.mf_transactions%rowtype; v_units numeric; v_inv numeric; v_back boolean := false;
begin
  if auth.uid() is not null and not public.is_member(p_household) then
    raise exception 'not a member of this household' using errcode = '42501';
  end if;
  select * into t from public.mf_transactions
    where asset_id = p_asset and household_id = p_household and source_ref = p_ref and source = 'bank' and superseded_on is null;
  if not found then return jsonb_build_object('undone', false); end if;
  select * into pos from public.mf_positions where asset_id = p_asset and household_id = p_household for update;
  -- the units and cost go back only while the count is still the one this sale wrote (a statement since has set its own)
  if t.kind = 'redeem' and pos.provenance = 'bank' and pos.units_as_of = t.txn_on and pos.units is not null then
    v_units := pos.units + abs(t.units);
    v_inv := coalesce(pos.invested, 0) + coalesce(t.cost_out, 0);
    update public.mf_positions set units = round(v_units, 4), invested = round(v_inv, 2)
      where asset_id = p_asset and household_id = p_household;
    v_back := true;
  end if;
  update public.mf_transactions set
    superseded_on = now(), superseded_by_ref = 'bank-line-gone',
    superseded_statement_on = null, superseded_reason = left(coalesce(nullif(p_reason, ''), 'The bank line is gone'), 200)
  where id = t.id;
  return jsonb_build_object('undone', true, 'unitsBack', v_back);
end $$;
revoke all on function public.undo_fund_bank_sale(uuid, uuid, text, text) from public, anon;
grant execute on function public.undo_fund_bank_sale(uuid, uuid, text, text) to authenticated, service_role;
