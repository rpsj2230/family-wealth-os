-- A transaction typed in (Investments → Update → Add a transaction) no longer loses what the fund already held, and a purchase can be
-- recorded before the price of its day is out (docs/USER-GUIDE.md, "Add a transaction"):
--  1. The SIP instalments assumed up to the line's date are kept (source 'bank', as record_fund_bank_sale keeps them): they are in the
--     unit count the line moves, and the next fund statement replaces them with its own lines. Before, writing the line dropped them, so
--     the fund lost those units while its count still had them.
--  2. The units held on the day are the count on file plus the lines after it up to the day. A sale is checked against them and takes
--     the same share of the amount invested; the count moves to the line's day. A count dated after the line keeps its date and moves
--     by the line. A fund with no count but statement lines keeps no count (unknown), as before.
--  3. A fund with no statement or hand-entered line yet (its units counted by hand, or rebuilt from its plan, p.held, by the app): the
--     line carries the units held before it as its opening balance (balance_units), so the fund is valued on everything it holds, not on
--     the line alone. Editing the line keeps that opening; deleting it hands the opening to the fund's next line.
--  4. p.price_on (a purchase only): the day whose price sets the units, when it is not out yet. The line is recorded at once with units
--     estimated at the latest price and says which day it waits for (core: fund-purchase.ts, pendingPriceNote); the morning price job
--     sets the units once that price is on file (data: fund-price.ts, pricePendingPurchases).
--  5. A line dated before a fund statement's first line is refused: the statement's opening balance already counts it.
-- "Sell everything" (p.all) is unchanged.

create or replace function public.add_fund_transaction(p_household uuid, p_asset uuid, p jsonb)
returns jsonb language plpgsql as $$
declare
  a public.assets%rowtype; pos public.mf_positions%rowtype;
  v_kind text := p->>'kind'; v_date date := (p->>'date')::date; v_amount numeric := abs((p->>'amount')::numeric);
  v_nav numeric := nullif(p->>'nav', '')::numeric; v_units numeric := abs(nullif(p->>'units', '')::numeric);
  v_all boolean := coalesce((p->>'all')::boolean, false);
  v_price_on date := nullif(p->>'price_on', '')::date;
  v_plan_held numeric := nullif(p->>'held', '')::numeric;
  v_sell boolean; v_signed numeric; v_new_units numeric; v_new_inv numeric; v_lines numeric; v_has_lines boolean;
  v_held numeric; v_count_on date; v_has_real boolean; v_real_by_day boolean; v_first record; v_kept integer := 0;
  v_balance numeric; v_note text; v_id uuid;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into a from public.assets where id = p_asset and household_id = p_household and type = 'mutual_fund';
  if not found then raise exception 'unknown fund'; end if;
  select * into pos from public.mf_positions where asset_id = p_asset for update;
  if v_kind not in ('purchase', 'sip', 'redeem', 'switch_in', 'switch_out', 'dividend_reinvest', 'bonus') then raise exception 'unknown kind'; end if;
  if v_date is null or v_date > current_date then raise exception 'the date must be today or earlier'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'an amount is needed'; end if;
  if v_nav is not null and v_nav <= 0 then raise exception 'price must be above zero'; end if;
  v_sell := v_kind in ('redeem', 'switch_out');
  if v_price_on is not null then
    if v_kind not in ('purchase', 'sip', 'switch_in') then raise exception 'only a purchase waits for the price of its day'; end if;
    if v_price_on < v_date or v_price_on > v_date + 31 then raise exception 'the price day must be the payment day or up to a month after it'; end if;
  end if;

  -- 3, 5: the fund's statement and hand-entered lines (estimates and bank estimates are not part of its record)
  select count(*) > 0, coalesce(bool_or(txn_on <= v_date), false) into v_has_real, v_real_by_day
    from public.mf_transactions where asset_id = p_asset and superseded_on is null and source not in ('estimate', 'bank');
  if v_has_real and not v_real_by_day then
    select txn_on, balance_units into v_first from public.mf_transactions
      where asset_id = p_asset and superseded_on is null and source not in ('estimate', 'bank') order by txn_on, created_at limit 1;
    if v_first.balance_units is not null then
      raise exception 'the fund''s record starts on % with the units held then: enter only lines from that day on', to_char(v_first.txn_on, 'DD Mon YYYY');
    end if;
  end if;

  if v_all then
    if not v_sell then raise exception 'only a sale can be for every unit'; end if;
    -- the real lines only: the estimates up to the sale are dropped as soon as a real line is written
    select count(*) > 0, coalesce(sum(units), 0) into v_has_lines, v_lines
      from public.mf_transactions where asset_id = p_asset and superseded_on is null and source <> 'estimate' and txn_on <= v_date;
    v_units := case when v_has_lines then round(v_lines, 4) else pos.units end;
    if v_units is null or v_units <= 0 then raise exception 'no units are held on that date to sell'; end if;
  end if;
  if v_units is null and v_nav is not null then v_units := round(v_amount / v_nav, 4); end if;
  if v_units is null or v_units <= 0 then raise exception 'units or a price are needed'; end if;
  v_signed := case when v_sell then -v_units else v_units end;

  -- 2: the units held on the day, and the day the count will be on
  if v_all then
    null;
  elsif pos.units is not null and pos.units_as_of is not null and pos.units_as_of <= v_date then
    select pos.units + coalesce(sum(units), 0) into v_held from public.mf_transactions
      where asset_id = p_asset and superseded_on is null and txn_on > pos.units_as_of and txn_on <= v_date;
    v_count_on := v_date;
  elsif pos.units is not null and pos.units_as_of is not null then
    select pos.units - coalesce(sum(units), 0) into v_held from public.mf_transactions
      where asset_id = p_asset and superseded_on is null and txn_on > v_date and txn_on <= pos.units_as_of;
    v_count_on := pos.units_as_of;
  elsif v_has_real then
    select coalesce(sum(units), 0) into v_held from public.mf_transactions
      where asset_id = p_asset and superseded_on is null and txn_on <= v_date;
  elsif v_plan_held is not null and v_plan_held > 0 then
    v_held := v_plan_held;
    v_count_on := current_date;
  end if;
  v_held := round(v_held, 4);
  if v_sell and not v_all and v_held is not null and v_units > v_held + 0.0001 then raise exception 'selling more units than are held'; end if;

  if not v_all then
    if v_has_real then
      -- 1: the instalments assumed up to the day are in the units held: kept, until a statement replaces them
      update public.mf_transactions set source = 'bank'
        where asset_id = p_asset and source = 'estimate' and superseded_on is null and txn_on <= v_date;
      get diagnostics v_kept = row_count;
    elsif v_held is not null and v_held > 0 then
      -- 3: the fund's first line carries what was held before it (the instalments assumed up to the day are inside it)
      v_balance := round(v_held + v_signed, 4);
    end if;
  end if;

  v_note := case
    when v_all then 'Entered by hand: every unit sold'
    when v_price_on is not null then 'Entered by hand; units estimated until the price of ' || to_char(v_price_on, 'YYYY-MM-DD') || ' is out'
    else 'Entered by hand' end;
  insert into public.mf_transactions (household_id, asset_id, txn_on, kind, amount, units, nav, balance_units, description, source, source_ref)
    values (p_household, p_asset, v_date, v_kind, case when v_sell then -v_amount else v_amount end, v_signed,
            coalesce(v_nav, round(v_amount / v_units, 4)), v_balance, v_note, 'manual', 'manual:' || gen_random_uuid())
    returning id into v_id;

  if v_all then
    v_new_units := 0; v_new_inv := 0; v_count_on := v_date;
  else
    v_new_units := case
      when v_count_on is null then null
      when pos.units_as_of is not null and pos.units_as_of > v_date and pos.units is not null then greatest(0, pos.units + v_signed)
      else greatest(0, v_held + v_signed) end;
    v_new_inv := case
      when v_sell then case when coalesce(v_held, 0) > 0 then greatest(0, coalesce(pos.invested, 0) * (1 - least(1, v_units / v_held)))
                            else coalesce(pos.invested, 0) end
      when v_kind in ('purchase', 'sip', 'switch_in') then coalesce(pos.invested, 0) + v_amount
      else coalesce(pos.invested, 0) end;
  end if;
  update public.mf_positions set
    units = case when v_new_units is not null then round(v_new_units, 4) else units end,
    units_as_of = case when v_new_units is not null then v_count_on else units_as_of end,
    invested = round(v_new_inv, 2)
  where asset_id = p_asset;
  if v_all then
    if public.sip_effective(pos.sip_monthly, pos.sip_stopped) > 0 or exists (select 1 from public.mf_sip_changes where asset_id = p_asset and effective_on > v_date) then
      delete from public.mf_sip_changes where asset_id = p_asset and effective_on > v_date;
      perform public.schedule_sip(p_household, p_asset, greatest(v_date, coalesce(pos.started_on, v_date)), 0, null);
    end if;
    update public.assets set status = 'closed' where id = p_asset and household_id = p_household;
  end if;
  return jsonb_build_object(
    'lineId', v_id, 'units', v_new_units, 'unitsAsOf', case when v_new_units is not null then v_count_on end,
    'invested', round(v_new_inv, 2), 'unitsKnown', v_new_units is not null, 'held', v_held, 'kept', v_kept,
    'pendingPriceOn', v_price_on, 'closed', v_all, 'unitsSold', case when v_sell then v_units end);
end $$;
revoke all on function public.add_fund_transaction(uuid, uuid, jsonb) from public, anon;
grant execute on function public.add_fund_transaction(uuid, uuid, jsonb) to authenticated;

-- 2, 3: a corrected line follows the same rule. When its new date is after the day the units were counted, the count moves to that
-- date first (the lines since are added to it, the instalments assumed up to it kept), so the line is counted once, never twice. A
-- line that carries the fund's opening balance keeps it (the units held before it do not change).
create or replace function public.edit_fund_transaction(p_household uuid, p_id uuid, p jsonb)
returns jsonb language plpgsql as $$
declare
  t public.mf_transactions%rowtype; pos public.mf_positions%rowtype; v numeric[];
  v_kind text := p->>'kind'; v_date date := (p->>'date')::date; v_amount numeric := abs((p->>'amount')::numeric);
  v_nav numeric := nullif(p->>'nav', '')::numeric; v_units numeric := abs(nullif(p->>'units', '')::numeric); v_sell boolean;
  v_signed numeric; v_to date; v_base numeric; v_in_count boolean := true;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into t from public.mf_transactions where id = p_id and household_id = p_household and superseded_on is null;
  if not found then raise exception 'unknown transaction'; end if;
  if t.source = 'cas' then raise exception 'a line from a fund statement cannot be changed: the next statement would put it back. Delete it if it is wrong'; end if;
  if t.source = 'estimate' then raise exception 'an estimated SIP instalment follows the SIP plan: change the SIP instead'; end if;
  if v_kind not in ('purchase', 'sip', 'redeem', 'switch_in', 'switch_out', 'dividend_reinvest', 'bonus') then raise exception 'unknown kind'; end if;
  if v_date is null or v_date > current_date then raise exception 'the date must be today or earlier'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'an amount is needed'; end if;
  if v_nav is not null and v_nav <= 0 then raise exception 'price must be above zero'; end if;
  if v_units is null and v_nav is not null then v_units := round(v_amount / v_nav, 4); end if;
  if v_units is null or v_units <= 0 then raise exception 'units or a price are needed'; end if;
  v_sell := v_kind in ('redeem', 'switch_out');
  v_signed := case when v_sell then -v_units else v_units end;
  select * into pos from public.mf_positions where asset_id = t.asset_id for update;
  v_base := pos.units; v_to := pos.units_as_of;
  if pos.units is not null and pos.units_as_of is not null then
    if v_date > pos.units_as_of then
      v_to := v_date;
      select pos.units + coalesce(sum(units), 0) into v_base from public.mf_transactions
        where asset_id = t.asset_id and superseded_on is null and txn_on > pos.units_as_of and txn_on <= v_to;
      update public.mf_transactions set source = 'bank'
        where asset_id = t.asset_id and source = 'estimate' and superseded_on is null and txn_on <= v_to;
    end if;
    v_in_count := t.txn_on <= v_to;
  end if;
  -- a line the count does not include (dated after it) is put on top of it first, so undoing it leaves the count as it was
  v := public.fund_line_undo(v_base + case when v_in_count then 0 else t.units end, pos.invested, t.kind, t.amount, t.units);
  v := public.fund_line_apply(v[1], v[2], v_kind, v_amount, v_signed);
  update public.mf_transactions set
    txn_on = v_date, kind = v_kind, amount = case when v_sell then -v_amount else v_amount end,
    units = v_signed, nav = v_nav,
    balance_units = case when t.source = 'manual' and t.balance_units is not null then round(t.balance_units - t.units + v_signed, 4) end,
    source = 'manual', description = 'Entered by hand (corrected)'
  where id = p_id;
  update public.mf_positions set units = round(v[1], 4), units_as_of = v_to, invested = round(v[2], 2) where asset_id = t.asset_id;
  return jsonb_build_object('units', v[1], 'invested', round(v[2], 2));
end $$;

-- 2, 3: a deleted line comes off the unit count only when the count includes it (a line dated after the count is counted on top of
-- it). Deleting the line that carries the fund's opening balance hands that balance to the fund's next line, so the units held before
-- it stay.
create or replace function public.delete_fund_transaction(p_household uuid, p_id uuid)
returns jsonb language plpgsql as $$
declare
  t public.mf_transactions%rowtype; pos public.mf_positions%rowtype; v numeric[]; n public.mf_transactions%rowtype;
  v_in_count boolean; v_top numeric;
begin
  if not public.is_member(p_household) then raise exception 'not a member of this household' using errcode = '42501'; end if;
  select * into t from public.mf_transactions where id = p_id and household_id = p_household and superseded_on is null;
  if not found then raise exception 'unknown transaction'; end if;
  if t.source = 'estimate' then raise exception 'an estimated SIP instalment follows the SIP plan: stop or change the SIP instead'; end if;
  select * into pos from public.mf_positions where asset_id = t.asset_id for update;
  v_in_count := pos.units is null or pos.units_as_of is null or t.txn_on <= pos.units_as_of;
  if v_in_count then
    v := public.fund_line_undo(pos.units, pos.invested, t.kind, t.amount, t.units);
  else
    -- the units held just after the line (the count plus the lines on top of it up to the line), so a sale gives back its share of the cost
    select pos.units + coalesce(sum(units), 0) into v_top from public.mf_transactions
      where asset_id = t.asset_id and superseded_on is null and txn_on > pos.units_as_of and txn_on <= t.txn_on;
    v := public.fund_line_undo(v_top, pos.invested, t.kind, t.amount, t.units);
    v[1] := pos.units;
  end if;
  if v[1] is not null and v[1] < -0.0001 then raise exception 'removing this line would leave fewer than no units'; end if;
  if t.source = 'manual' and t.balance_units is not null and t.balance_units - t.units > 0.0001 then
    select * into n from public.mf_transactions
      where asset_id = t.asset_id and superseded_on is null and id <> t.id and source <> 'estimate'
        and (txn_on, created_at) >= (t.txn_on, t.created_at)
      order by txn_on, created_at limit 1;
    if found and n.balance_units is null then
      update public.mf_transactions set balance_units = round(t.balance_units - t.units + n.units, 4) where id = n.id;
    end if;
  end if;
  delete from public.mf_transactions where id = p_id;
  update public.mf_positions set units = case when v[1] is null then null else greatest(0, v[1]) end, invested = round(v[2], 2)
    where asset_id = t.asset_id;
  return jsonb_build_object('units', v[1], 'invested', round(v[2], 2), 'fromStatement', t.source = 'cas');
end $$;
