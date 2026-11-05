'use server';

import { revalidatePath } from 'next/cache';
import { loadContext } from '@/lib/data';
import { saveMonthly } from '../monthly/actions';
import { POLICY_KIND, parseAmount } from '@/lib/others-summary';

export interface Result {
  ok: boolean;
  message: string;
}

const uuid = /^[0-9a-f-]{36}$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const todayIso = () => new Date().toISOString().slice(0, 10);
const text = (f: FormData, k: string, max = 500) =>
  String(f.get(k) ?? '')
    .trim()
    .slice(0, max);
const date = (f: FormData, k: string) => (isoDate.test(text(f, k, 10)) ? text(f, k, 10) : null);

const refresh = () => {
  revalidatePath('/others');
  revalidatePath('/');
};

export async function recordRepayment(_prev: Result | null, f: FormData): Promise<Result> {
  const asset = text(f, 'asset', 40);
  const amount = parseAmount(text(f, 'amount', 30));
  const on = text(f, 'on', 10);
  if (!uuid.test(asset)) return { ok: false, message: 'Choose the loan.' };
  if (amount === null)
    return { ok: false, message: 'Enter the amount received, for example 50,000.' };
  if (!isoDate.test(on) || on > todayIso())
    return { ok: false, message: 'Choose the date it was received (today or earlier).' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { error } = await supabase
    .from('receivable_payments')
    .insert({ household_id: householdId, asset_id: asset, amount, paid_on: on });
  if (error) return { ok: false, message: 'That could not be saved. Nothing was recorded.' };
  await syncOwed(supabase, householdId, asset);
  refresh();
  return { ok: true, message: 'Repayment recorded. The amount owed is updated.' };
}

export async function setExpectedDate(_prev: Result | null, f: FormData): Promise<Result> {
  const asset = text(f, 'asset', 40);
  const on = text(f, 'on', 10);
  if (!uuid.test(asset)) return { ok: false, message: 'Choose the loan.' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { error } = await supabase
    .from('receivables')
    .update({ expected_on: isoDate.test(on) ? on : null })
    .eq('asset_id', asset)
    .eq('household_id', householdId);
  if (error) return { ok: false, message: 'That could not be saved.' };
  refresh();
  return { ok: true, message: on ? 'Expected date saved.' : 'Expected date removed.' };
}

export async function addLoan(_prev: Result | null, f: FormData): Promise<Result> {
  const owner = text(f, 'owner', 40);
  const who = text(f, 'who', 120);
  const lent = parseAmount(text(f, 'lent', 30));
  const lentOn = text(f, 'lent_on', 10);
  const expected = text(f, 'expected', 10);
  const gift = text(f, 'kind', 10) === 'gift';
  if (!uuid.test(owner)) return { ok: false, message: 'Choose who lent the money.' };
  if (!who) return { ok: false, message: 'Enter the name of the person or firm it was lent to.' };
  if (lent === null) return { ok: false, message: 'Enter the amount lent, for example 2,00,000.' };
  if (lentOn && (!isoDate.test(lentOn) || lentOn > todayIso()))
    return { ok: false, message: 'The date it was lent cannot be in the future.' };
  if (expected && !isoDate.test(expected))
    return { ok: false, message: 'The expected date is not a valid date.' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { data: asset, error } = await supabase
    .from('assets')
    .insert({
      household_id: householdId,
      type: 'receivable',
      owner_id: owner,
      nickname: `${gift ? 'Gift to' : 'Loan to'} ${who}`,
      // a gift is kept for the record but is not wealth: the status keeps it out of every total
      status: gift ? 'gifted' : 'active',
    })
    .select('id')
    .single();
  if (error || !asset)
    return {
      ok: false,
      message: 'That could not be added. A loan to the same name may already be listed.',
    };
  const { error: e2 } = await supabase.from('receivables').insert({
    asset_id: asset.id,
    household_id: householdId,
    counterparty: who,
    lent,
    lent_on: lentOn || null,
    expected_on: gift ? null : expected || null,
  });
  // do not leave an orphan asset behind if the second insert is refused
  if (e2) {
    await supabase.from('assets').delete().eq('id', asset.id);
    return { ok: false, message: 'That could not be added; nothing was saved.' };
  }
  refresh();
  return {
    ok: true,
    message: gift
      ? `Gift to ${who} recorded. It is not counted anywhere.`
      : `Loan to ${who} added.`,
  };
}

/** Your own note on a loan or gift: added, changed or (left empty) removed. */
export async function setLoanNote(_prev: Result | null, f: FormData): Promise<Result> {
  const asset = text(f, 'asset', 40);
  const note = text(f, 'note', 2000);
  if (!uuid.test(asset)) return { ok: false, message: 'Choose the loan.' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { data, error } = await supabase
    .from('receivables')
    .update({ note: note || null })
    .eq('asset_id', asset)
    .eq('household_id', householdId)
    .select('asset_id');
  if (error || !data?.length) return { ok: false, message: 'That could not be saved.' };
  refresh();
  return { ok: true, message: note ? 'Note saved.' : 'Note removed.' };
}

/** Turns a recorded loan into a gift (not counted, never chased) or back into a loan that counts again. */
export async function setLoanKind(_prev: Result | null, f: FormData): Promise<Result> {
  const asset = text(f, 'asset', 40);
  const gift = text(f, 'kind', 10) === 'gift';
  if (!uuid.test(asset)) return { ok: false, message: 'Choose the loan.' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { data, error } = await supabase
    .from('assets')
    .update({ status: gift ? 'gifted' : 'active' })
    .eq('id', asset)
    .eq('household_id', householdId)
    .eq('type', 'receivable')
    .select('id');
  if (error || !data?.length) return { ok: false, message: 'That could not be saved.' };
  refresh();
  return {
    ok: true,
    message: gift
      ? 'Marked as a gift: it is no longer counted or chased.'
      : 'Counted as a loan again.',
  };
}

/** Quick update of the dates, nominee and documents of a policy. */
export async function updatePolicy(_prev: Result | null, f: FormData): Promise<Result> {
  const id = text(f, 'id', 40);
  if (!uuid.test(id)) return { ok: false, message: 'Choose the policy.' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { error } = await supabase
    .from('policies')
    .update({
      renewal_on: date(f, 'renewal'),
      expires_on: date(f, 'expires'),
      nominee_note: text(f, 'nominee') || null,
      documents_note: text(f, 'documents') || null,
    })
    .eq('id', id)
    .eq('household_id', householdId);
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/others');
  revalidatePath(`/policy/${id}`);
  revalidatePath('/emergency');
  return { ok: true, message: 'Saved. Reminders follow the new dates.' };
}

function readPolicy(
  f: FormData,
): { error: string } | { row: Record<string, unknown>; insured: string[] } {
  const kind = text(f, 'kind', 20);
  const insurer = text(f, 'insurer', 120);
  const last4 = text(f, 'ref', 4);
  if (!(kind in POLICY_KIND)) return { error: 'Choose the kind of policy.' };
  if (!insurer) return { error: 'Enter the name of the insurer.' };
  if (last4 && !/^[A-Za-z0-9]{1,4}$/.test(last4))
    return { error: 'The policy number: only the last four letters or digits.' };
  const insured = f
    .getAll('insured')
    .map(String)
    .filter((x) => uuid.test(x));
  return {
    row: {
      kind,
      insurer,
      coverage_text: text(f, 'coverage', 300) || null,
      policy_ref_last4: last4 || null,
      paid_by: text(f, 'paid_by', 120) || null,
      renewal_on: date(f, 'renewal'),
      expires_on: date(f, 'expires'),
      nominee_note: text(f, 'nominee') || null,
      documents_note: text(f, 'documents') || null,
    },
    insured,
  };
}

export async function addPolicy(_prev: Result | null, f: FormData): Promise<Result> {
  const read = readPolicy(f);
  if ('error' in read) return { ok: false, message: read.error };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { data, error } = await supabase
    .from('policies')
    .insert({ household_id: householdId, ...read.row })
    .select('id')
    .single();
  if (error || !data) return { ok: false, message: 'That could not be added; nothing was saved.' };
  if (read.insured.length > 0) {
    const { error: e2 } = await supabase
      .from('policy_insured')
      .insert(
        read.insured.map((o) => ({ policy_id: data.id, owner_id: o, household_id: householdId })),
      );
    if (e2) {
      await supabase.from('policies').delete().eq('id', data.id);
      return { ok: false, message: 'That could not be added; nothing was saved.' };
    }
  }
  revalidatePath('/others');
  revalidatePath('/emergency');
  return { ok: true, message: 'Policy added. Its renewal and end dates feed the reminders.' };
}

/** The whole policy, from its own page: every field and who is insured. */
export async function savePolicy(_prev: Result | null, f: FormData): Promise<Result> {
  const id = text(f, 'id', 40);
  if (!uuid.test(id)) return { ok: false, message: 'Choose the policy.' };
  const read = readPolicy(f);
  if ('error' in read) return { ok: false, message: read.error };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { error } = await supabase
    .from('policies')
    .update({ ...read.row, notes: text(f, 'notes') || null })
    .eq('id', id)
    .eq('household_id', householdId);
  if (error) return { ok: false, message: 'That could not be saved.' };
  const del = await supabase
    .from('policy_insured')
    .delete()
    .eq('policy_id', id)
    .eq('household_id', householdId);
  if (del.error) return { ok: false, message: 'The policy was saved but who is insured was not.' };
  if (read.insured.length > 0) {
    const ins = await supabase
      .from('policy_insured')
      .insert(read.insured.map((o) => ({ policy_id: id, owner_id: o, household_id: householdId })));
    if (ins.error)
      return { ok: false, message: 'The policy was saved but who is insured was not.' };
  }
  revalidatePath('/others');
  revalidatePath(`/policy/${id}`);
  revalidatePath('/emergency');
  return { ok: true, message: 'Saved.' };
}

const HOLDING_TYPES = new Set(['property', 'nps', 'ulip', 'other']);

/** A property, NPS, ULIP or other holding with its first value. */
export async function addHolding(_prev: Result | null, f: FormData): Promise<Result> {
  const owner = text(f, 'owner', 40);
  const type = text(f, 'type', 20);
  const name = text(f, 'name', 120);
  const amount = parseAmount(text(f, 'amount', 30));
  const asOf = text(f, 'as_of', 10);
  if (!uuid.test(owner)) return { ok: false, message: 'Choose whose it is.' };
  if (!HOLDING_TYPES.has(type)) return { ok: false, message: 'Choose what kind of holding it is.' };
  if (!name) return { ok: false, message: 'Give it a name, for example "Flat in Kochi".' };
  if (amount === null)
    return { ok: false, message: 'Enter its value in rupees, for example 85,00,000.' };
  if (!isoDate.test(asOf) || asOf > todayIso())
    return { ok: false, message: 'Choose the date of this value (today or earlier).' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { data: asset, error } = await supabase
    .from('assets')
    .insert({ household_id: householdId, type, owner_id: owner, nickname: name })
    .select('id')
    .single();
  if (error || !asset)
    return { ok: false, message: 'That could not be added. The same name may already be listed.' };
  const saved = await saveMonthly([{ assetId: asset.id as string, amount, asOf }]);
  if (!saved.ok) {
    await supabase.from('assets').delete().eq('id', asset.id);
    return { ok: false, message: 'The value could not be saved, so nothing was added.' };
  }
  refresh();
  return { ok: true, message: `${name} added with its value.` };
}

/** A new dated value for a property or other holding. Earlier values stay as history. */
export async function recordHoldingValue(_prev: Result | null, f: FormData): Promise<Result> {
  const asset = text(f, 'asset', 40);
  const amount = parseAmount(text(f, 'amount', 30));
  const asOf = text(f, 'as_of', 10);
  if (!uuid.test(asset)) return { ok: false, message: 'Choose the holding.' };
  if (amount === null) return { ok: false, message: 'Enter the new value in rupees.' };
  if (!isoDate.test(asOf) || asOf > todayIso())
    return { ok: false, message: 'Choose the date of this value (today or earlier).' };
  const saved = await saveMonthly([{ assetId: asset, amount, asOf }]);
  if (!saved.ok) return { ok: false, message: saved.message };
  refresh();
  return { ok: true, message: 'New value recorded. The earlier value stays in the history.' };
}

/** Built from the bank statements: the amount and day lent follow the statement lines (rewritten on every rebuild). */
const FROM_STATEMENTS = /^From the bank statements/;

/**
 * Corrects a loan or gift: who it is to, whose money it was, the amount and day lent, and when it is expected back. For a loan built
 * from the bank statements the amount and day follow the statement lines, so they are kept unless it is a gift (which the statements
 * never rewrite).
 */
export async function editLoan(_prev: Result | null, f: FormData): Promise<Result> {
  const asset = text(f, 'asset', 40);
  const who = text(f, 'who', 120);
  const owner = text(f, 'owner', 40);
  const lent = parseAmount(text(f, 'lent', 30));
  const lentOn = text(f, 'lent_on', 10);
  const expected = text(f, 'expected', 10);
  if (!uuid.test(asset)) return { ok: false, message: 'Choose the loan.' };
  if (!who) return { ok: false, message: 'Enter the name of the person or firm.' };
  if (!uuid.test(owner)) return { ok: false, message: 'Choose whose money it was.' };
  if (lentOn && (!isoDate.test(lentOn) || lentOn > todayIso()))
    return { ok: false, message: 'The day it was lent cannot be in the future.' };
  if (expected && !isoDate.test(expected))
    return { ok: false, message: 'The expected date is not a valid date.' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { data: a } = await supabase
    .from('assets')
    .select('status, notes')
    .eq('id', asset)
    .eq('household_id', householdId)
    .eq('type', 'receivable')
    .maybeSingle();
  if (!a) return { ok: false, message: 'That loan was not found.' };
  const gift = a.status === 'gifted';
  const follows = !gift && FROM_STATEMENTS.test((a.notes as string | null) ?? '');
  // "Correct it by hand": the loan stops following the bank statements (their sync leaves it alone from now on)
  const byHand = follows && text(f, 'by_hand', 5) === 'yes';
  const locked = follows && !byHand;
  if (!locked && lent === null)
    return { ok: false, message: 'Enter the amount, for example 2,00,000.' };
  const { error: e1 } = await supabase
    .from('receivables')
    .update({
      counterparty: who,
      expected_on: gift ? null : expected || null,
      ...(locked ? {} : { lent, lent_on: lentOn || null }),
    })
    .eq('asset_id', asset)
    .eq('household_id', householdId);
  if (e1) return { ok: false, message: 'That could not be saved.' };
  const notes = byHand
    ? String(a.notes).replace(
        FROM_STATEMENTS,
        `Was built from the bank statements; corrected by hand on ${todayIso()}`,
      )
    : undefined;
  const { error: e2 } = await supabase
    .from('assets')
    .update({
      owner_id: owner,
      nickname: `${gift ? 'Gift to' : 'Loan to'} ${who}`,
      ...(notes !== undefined ? { notes } : {}),
    })
    .eq('id', asset)
    .eq('household_id', householdId);
  if (e2)
    return {
      ok: false,
      message: 'The amounts were saved, but the name could not be: another record may have it.',
    };
  await syncOwed(supabase, householdId, asset);
  refresh();
  return {
    ok: true,
    message: locked
      ? 'Saved. The amount and day lent follow the bank statements, so they were kept.'
      : byHand
        ? 'Saved. This loan is now kept by hand: its amounts and repayments are yours to correct.'
        : 'Saved.',
  };
}

/**
 * The amount still owed (what was lent less every repayment, never below nothing) recorded as the loan's latest value, so net worth,
 * Home and the daily e-mail follow the loan card. Earlier readings stay as history. Nothing is written when the latest reading
 * already says the same, or for a loan the bank statements keep up to date (their sync records it), or for a gift.
 */
async function syncOwed(
  supabase: Awaited<ReturnType<typeof loadContext>>['supabase'],
  householdId: string,
  asset: string,
): Promise<void> {
  const [{ data: a }, { data: r }, { data: pays }, { data: last }] = await Promise.all([
    supabase
      .from('assets')
      .select('status, notes')
      .eq('id', asset)
      .eq('household_id', householdId)
      .maybeSingle(),
    supabase
      .from('receivables')
      .select('lent')
      .eq('asset_id', asset)
      .eq('household_id', householdId)
      .maybeSingle(),
    supabase
      .from('receivable_payments')
      .select('amount')
      .eq('asset_id', asset)
      .eq('household_id', householdId),
    supabase
      .from('observations')
      .select('amount')
      .eq('asset_id', asset)
      .is('superseded_by', null)
      .order('as_of', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1),
  ]);
  if (!a || !r || a.status === 'gifted' || FROM_STATEMENTS.test((a.notes as string | null) ?? ''))
    return;
  const repaid = (pays ?? []).reduce((t, p) => t + Number(p.amount), 0);
  const owed = Math.max(0, Math.round((Number(r.lent) - repaid) * 100) / 100);
  if (last?.[0] && Math.abs(Number(last[0].amount) - owed) < 0.5) return;
  await supabase.from('observations').insert({
    household_id: householdId,
    asset_id: asset,
    kind: 'valuation',
    amount: owed,
    currency: 'INR',
    as_of: todayIso(),
    source: 'manual',
    source_ref: `loan-card:${asset}:${Date.now()}`,
    confidence: 'verified',
    note: 'Still owed: lent less the repayments on the loan card',
  });
}

/** The loan a repayment belongs to, and whether it can be changed: a repayment read from the bank statements is kept in step
 * with the statements while the loan follows them. */
async function repaymentOf(
  supabase: Awaited<ReturnType<typeof loadContext>>['supabase'],
  householdId: string,
  id: string,
): Promise<{ asset: string; editable: boolean } | null> {
  const { data: p } = await supabase
    .from('receivable_payments')
    .select('asset_id, note')
    .eq('id', id)
    .eq('household_id', householdId)
    .maybeSingle();
  if (!p) return null;
  const { data: a } = await supabase
    .from('assets')
    .select('status, notes')
    .eq('id', p.asset_id as string)
    .eq('household_id', householdId)
    .maybeSingle();
  const follows =
    !!a && a.status !== 'gifted' && FROM_STATEMENTS.test((a.notes as string | null) ?? '');
  const fromStatement = /^From the bank statement/.test((p.note as string | null) ?? '');
  return { asset: p.asset_id as string, editable: !(follows && fromStatement) };
}

/** Corrects one repayment: its amount and the day it came back. */
export async function updateRepayment(_prev: Result | null, f: FormData): Promise<Result> {
  const id = text(f, 'id', 40);
  const amount = parseAmount(text(f, 'amount', 30));
  const on = text(f, 'on', 10);
  if (!uuid.test(id)) return { ok: false, message: 'Choose the repayment.' };
  if (amount === null)
    return { ok: false, message: 'Enter the amount received, for example 50,000.' };
  if (!isoDate.test(on) || on > todayIso())
    return { ok: false, message: 'Choose the date it was received (today or earlier).' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const p = await repaymentOf(supabase, householdId, id);
  if (!p) return { ok: false, message: 'That repayment was not found.' };
  if (!p.editable)
    return {
      ok: false,
      message:
        'This repayment comes from the bank statements. Choose "Correct it by hand" in Edit first.',
    };
  const { error } = await supabase
    .from('receivable_payments')
    .update({ amount, paid_on: on })
    .eq('id', id)
    .eq('household_id', householdId);
  if (error) return { ok: false, message: 'That could not be saved.' };
  await syncOwed(supabase, householdId, p.asset);
  refresh();
  return { ok: true, message: 'Repayment corrected. The amount owed is updated.' };
}

/** Removes a repayment (a wrong amount or one entered twice). */
export async function deleteRepayment(_prev: Result | null, f: FormData): Promise<Result> {
  const id = text(f, 'id', 40);
  if (!uuid.test(id)) return { ok: false, message: 'Choose the repayment.' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const p = await repaymentOf(supabase, householdId, id);
  if (!p) return { ok: false, message: 'That repayment was not found.' };
  if (!p.editable)
    return {
      ok: false,
      message:
        'This repayment comes from the bank statements. Choose "Correct it by hand" in Edit first.',
    };
  const { data, error } = await supabase
    .from('receivable_payments')
    .delete()
    .eq('id', id)
    .eq('household_id', householdId)
    .select('id');
  if (error || !data?.length) return { ok: false, message: 'That repayment could not be removed.' };
  await syncOwed(supabase, householdId, p.asset);
  refresh();
  return { ok: true, message: 'Repayment removed. The amount owed is updated.' };
}

/**
 * Corrects a property or other holding: its name, whose it is, its kind and note, and (when given) its value on a day, which
 * becomes its latest value. Earlier values stay as history.
 */
export async function editHolding(_prev: Result | null, f: FormData): Promise<Result> {
  const asset = text(f, 'asset', 40);
  const name = text(f, 'name', 120);
  const owner = text(f, 'owner', 40);
  const type = text(f, 'type', 20);
  const notes = text(f, 'notes', 1000);
  const amountText = text(f, 'amount', 30);
  const amount = amountText ? parseAmount(amountText) : null;
  const asOf = text(f, 'as_of', 10);
  if (!uuid.test(asset)) return { ok: false, message: 'Choose the holding.' };
  if (!name) return { ok: false, message: 'Give it a name.' };
  if (!uuid.test(owner)) return { ok: false, message: 'Choose whose it is.' };
  if (!HOLDING_TYPES.has(type)) return { ok: false, message: 'Choose what kind of holding it is.' };
  if (amountText && amount === null)
    return { ok: false, message: 'Enter the value in rupees, for example 85,00,000.' };
  if (amount !== null && (!isoDate.test(asOf) || asOf > todayIso()))
    return { ok: false, message: 'Choose the date of the value (today or earlier).' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { data, error } = await supabase
    .from('assets')
    .update({ nickname: name, owner_id: owner, type, notes: notes || null })
    .eq('id', asset)
    .eq('household_id', householdId)
    .in('type', [...HOLDING_TYPES])
    .select('id');
  if (error || !data?.length)
    return { ok: false, message: 'That could not be saved. The same name may already be listed.' };
  if (amount !== null) {
    const saved = await saveMonthly([{ assetId: asset, amount, asOf }]);
    if (!saved.ok)
      return { ok: false, message: `The details were saved; the value was not: ${saved.message}` };
  }
  refresh();
  return { ok: true, message: amount !== null ? 'Saved, with the corrected value.' : 'Saved.' };
}

/**
 * Deletes a loan, gift or holding from every list, total and reminder. The record itself is kept, marked as removed (status
 * "merged", as a duplicate is), so its history and the statement lines that point at it stay whole; nothing counts it again.
 */
async function removeAsset(f: FormData, types: string[], what: string): Promise<Result> {
  const asset = text(f, 'asset', 40);
  if (!uuid.test(asset)) return { ok: false, message: `Choose the ${what}.` };
  if (text(f, 'sure', 5) !== 'yes') return { ok: false, message: 'Tick the box to confirm.' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { data: a } = await supabase
    .from('assets')
    .select('notes')
    .eq('id', asset)
    .eq('household_id', householdId)
    .in('type', types)
    .maybeSingle();
  if (!a) return { ok: false, message: `That ${what} was not found.` };
  const prior = (a.notes as string | null) ?? '';
  const note = `Deleted by you on ${todayIso()}.`;
  const { error } = await supabase
    .from('assets')
    .update({ status: 'merged', notes: prior ? `${prior}\n${note}` : note })
    .eq('id', asset)
    .eq('household_id', householdId);
  if (error) return { ok: false, message: 'That could not be deleted.' };
  refresh();
  return { ok: true, message: `Deleted. It no longer counts anywhere.` };
}

export async function deleteLoan(_prev: Result | null, f: FormData): Promise<Result> {
  return removeAsset(f, ['receivable'], 'loan');
}

export async function deleteHolding(_prev: Result | null, f: FormData): Promise<Result> {
  return removeAsset(f, [...HOLDING_TYPES], 'holding');
}

/** Deletes a policy (and who it insures). A policy holds no money, so nothing else changes. */
export async function deletePolicy(_prev: Result | null, f: FormData): Promise<Result> {
  const id = text(f, 'id', 40);
  if (!uuid.test(id)) return { ok: false, message: 'Choose the policy.' };
  if (text(f, 'sure', 5) !== 'yes') return { ok: false, message: 'Tick the box to confirm.' };
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const { data, error } = await supabase
    .from('policies')
    .delete()
    .eq('id', id)
    .eq('household_id', householdId)
    .select('id');
  if (error || !data?.length) return { ok: false, message: 'That policy could not be deleted.' };
  revalidatePath('/others');
  revalidatePath('/emergency');
  return { ok: true, message: 'Policy deleted.' };
}
