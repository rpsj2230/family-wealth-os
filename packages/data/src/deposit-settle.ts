/**
 * Settling a deposit the bank has paid back, without asking: the same two writes as "Confirm matured" with "where the money went"
 * (reconcile actions): a confirmed movement of kind fd_proceeds out of the deposit (into the account, when known) and the deposit's
 * status set to matured. Used by the inbox (a bank's payout e-mail) and by the statement rebuild (a bank line the rules recognise as
 * that deposit paying back). Written with the service connection, so the checks the edit screen's database function makes are made here:
 * only a deposit that is running or waiting to be confirmed is settled, and the movement's key is the one the manual answer uses
 * ("proceeds:<deposit>"), so a deposit is never settled twice and your own answer always wins.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { maturityAmountOf, type Compounding } from '@fwos/core';

export interface KnownDepositRow {
  assetId: string;
  institution: string;
  ownerId: string;
  status: string;
  principal: number;
  maturityOn: string;
  maturityAmount: number;
  refLast4: string | null;
  linkedLast4: string | null;
}

type Row = Record<string, unknown>;

/** The household's deposits that can still be paid back (running, or past their date and waiting), with their maturity amounts. */
export async function loadOpenDeposits(
  db: SupabaseClient,
  householdId: string,
): Promise<KnownDepositRow[]> {
  const [assets, fds, inst] = await Promise.all([
    db
      .from('assets')
      .select('id, owner_id, status, institution_id, linked_last4')
      .eq('household_id', householdId)
      .eq('type', 'fixed_deposit')
      .in('status', ['active', 'matured_unconfirmed']),
    db
      .from('fixed_deposits')
      .select(
        'asset_id, principal, rate, booked_on, maturity_on, compounding, payout, bank_maturity_amount, fd_ref_last4, ended_on',
      )
      .eq('household_id', householdId),
    db.from('institutions').select('id, name').eq('household_id', householdId),
  ]);
  for (const r of [assets, fds, inst])
    if (r.error) throw new Error(`open deposits: ${r.error.message}`);
  const bank = new Map(((inst.data ?? []) as Row[]).map((i) => [i.id as string, i.name as string]));
  const fd = new Map(((fds.data ?? []) as Row[]).map((f) => [f.asset_id as string, f]));
  const out: KnownDepositRow[] = [];
  for (const a of (assets.data ?? []) as Row[]) {
    const f = fd.get(a.id as string);
    if (!f) continue;
    const principal = Number(f.principal);
    let maturityAmount: number;
    try {
      maturityAmount = maturityAmountOf({
        principal,
        rate: Number(f.rate),
        booked_on: String(f.booked_on),
        maturity_on: String(f.maturity_on),
        compounding: (f.compounding as Compounding) ?? 'quarterly',
        payout: (f.payout as string | null) ?? null,
        bank_maturity_amount:
          f.bank_maturity_amount === null || f.bank_maturity_amount === undefined
            ? null
            : Number(f.bank_maturity_amount),
        ended_on: (f.ended_on as string | null) ?? null,
      });
    } catch {
      maturityAmount = Number(f.bank_maturity_amount ?? principal);
    }
    out.push({
      assetId: a.id as string,
      institution: bank.get(a.institution_id as string) ?? '',
      ownerId: a.owner_id as string,
      status: a.status as string,
      principal,
      maturityOn: String(f.maturity_on).slice(0, 10),
      maturityAmount,
      refLast4: (f.fd_ref_last4 as string | null) ?? null,
      linkedLast4: (a.linked_last4 as string | null) ?? null,
    });
  }
  return out;
}

/**
 * What a cumulative deposit really paid, from the bank's payout: the amount credited replaces the maturity amount on file when it
 * differs by more than a rupee, so the deposit's interest is what the bank paid (after any tax it kept back, the bank's rounding and
 * its day count) and the difference is not left as money nobody can explain. Only an amount the bank could have paid for it is
 * taken: at least the principal plus 60% of the interest on file (tax kept back is at most about a third of the interest), and no more
 * than 5% of the interest (or ₹100) above it; anything else (a part of the payout, another deposit's money) leaves the figure on file.
 * A deposit paying its interest out as it goes keeps its terms. Null when nothing changes. Pure.
 */
export function paidMaturityAmount(
  d: { principal: number; maturityAmount: number; payout: string | null },
  paid: number,
): number | null {
  if ((d.payout ?? 'cumulative') !== 'cumulative') return null;
  const interest = d.maturityAmount - d.principal;
  if (!(interest > 0) || Math.abs(paid - d.maturityAmount) <= 1) return null;
  if (paid < d.principal + 0.6 * interest) return null;
  if (paid > d.maturityAmount + Math.max(100, 0.05 * interest)) return null;
  return Math.round(paid * 100) / 100;
}

/** Sets a matured deposit's maturity amount to what the bank paid (paidMaturityAmount); true when it changed. */
async function takePaidAmount(
  db: SupabaseClient,
  householdId: string,
  depositId: string,
  paid: number,
): Promise<boolean> {
  const { data: f, error } = await db
    .from('fixed_deposits')
    .select(
      'principal, rate, booked_on, maturity_on, compounding, payout, bank_maturity_amount, ended_on',
    )
    .eq('household_id', householdId)
    .eq('asset_id', depositId)
    .maybeSingle();
  if (error || !f) return false;
  const r = f as Row;
  const principal = Number(r.principal);
  let maturityAmount: number;
  try {
    maturityAmount = maturityAmountOf({
      principal,
      rate: Number(r.rate),
      booked_on: String(r.booked_on),
      maturity_on: String(r.maturity_on),
      compounding: (r.compounding as Compounding) ?? 'quarterly',
      payout: (r.payout as string | null) ?? null,
      bank_maturity_amount: r.bank_maturity_amount === null ? null : Number(r.bank_maturity_amount),
      ended_on: (r.ended_on as string | null) ?? null,
    });
  } catch {
    return false;
  }
  const amount = paidMaturityAmount(
    { principal, maturityAmount, payout: (r.payout as string | null) ?? null },
    paid,
  );
  if (amount === null) return false;
  const up = await db
    .from('fixed_deposits')
    .update({ bank_maturity_amount: amount })
    .eq('household_id', householdId)
    .eq('asset_id', depositId);
  return !up.error;
}

/**
 * Every deposit settled from the bank's payout e-mail takes what the bank paid as its maturity amount (the nightly job: also the ones
 * settled before this rule). Only payouts the bank reported (movements from an e-mail) count; an answer you gave is left as it is.
 * Returns how many deposits changed; with write false nothing is written.
 */
export async function alignPaidMaturities(
  db: SupabaseClient,
  householdId: string,
  opts: { write: boolean },
): Promise<{ checked: number; changed: number }> {
  const { data, error } = await db
    .from('money_moves')
    .select('from_asset_id, amount')
    .eq('household_id', householdId)
    .eq('kind', 'fd_proceeds')
    .eq('source', 'email');
  if (error) throw new Error(`paid deposits: ${error.message}`);
  const paid = new Map<string, number>();
  for (const m of (data ?? []) as Row[])
    if (m.from_asset_id)
      paid.set(
        m.from_asset_id as string,
        (paid.get(m.from_asset_id as string) ?? 0) + Number(m.amount),
      );
  let changed = 0;
  for (const [id, amount] of paid) {
    if (!opts.write) continue;
    if (await takePaidAmount(db, householdId, id, amount)) changed++;
  }
  return { checked: paid.size, changed };
}

/**
 * Records where a paid-back deposit's money went and marks it matured. "already" when the deposit was settled before (its status is no
 * longer open, or the proceeds movement exists): nothing is written then.
 */
export async function settleDepositPayout(
  db: SupabaseClient,
  householdId: string,
  s: {
    depositId: string;
    accountId: string | null;
    on: string;
    amount: number;
    source: 'email' | 'statement';
    note: string;
  },
): Promise<'settled' | 'already'> {
  const { data: asset, error } = await db
    .from('assets')
    .select('status, type')
    .eq('household_id', householdId)
    .eq('id', s.depositId)
    .maybeSingle();
  if (error) throw new Error(`deposit: ${error.message}`);
  if (!asset || asset.type !== 'fixed_deposit') throw new Error('deposit not found');
  if (asset.status !== 'active' && asset.status !== 'matured_unconfirmed') return 'already';

  // where the money went: into the account when known (the same key as your own answer, so a second write is refused)
  if (s.accountId) {
    const ins = await db.from('money_moves').insert({
      household_id: householdId,
      moved_on: s.on,
      amount: Math.round(s.amount * 100) / 100,
      from_asset_id: s.depositId,
      to_asset_id: s.accountId,
      kind: 'fd_proceeds',
      status: 'confirmed',
      source: s.source,
      note: s.note.slice(0, 300),
      idem_key: `proceeds:${s.depositId}`,
    });
    if (ins.error && ins.error.code !== '23505')
      throw new Error(`proceeds movement: ${ins.error.message}`);
  }
  // matured: off the "confirm" lists, out of the totals (its money is now counted in the account)
  const up = await db
    .from('assets')
    .update({ status: 'matured' })
    .eq('household_id', householdId)
    .eq('id', s.depositId)
    .in('status', ['active', 'matured_unconfirmed'])
    .select('id');
  if (up.error) throw new Error(`deposit status: ${up.error.message}`);
  // what the bank paid is what the deposit paid: its interest follows the payout the bank reported
  if (s.source === 'email' && s.accountId)
    await takePaidAmount(db, householdId, s.depositId, s.amount);
  // the day it ended, when none is recorded: the day the bank paid it
  await db
    .from('fixed_deposits')
    .update({ ended_on: s.on })
    .eq('household_id', householdId)
    .eq('asset_id', s.depositId)
    .is('ended_on', null);
  return (up.data ?? []).length > 0 ? 'settled' : 'already';
}

/**
 * The deposits the bank lines show were paid back: lines the statement rules marked "From a deposit" for one of your open deposits,
 * on or after (3 days' grace) its maturity date and no later than today, for at least 97% of its principal. Several lines for one
 * deposit (principal and interest paid separately) add up, dated on the last. Pure.
 */
export function paybacksFromLines(
  classified: { id: string; cls: string; counterpart: string | null }[],
  lines: { id: string; asset_id: string; txn_on: string; amount: number }[],
  deposits: KnownDepositRow[],
  today: string,
): { depositId: string; accountId: string; on: string; amount: number }[] {
  const open = new Map(deposits.map((d) => [d.assetId, d]));
  const line = new Map(lines.map((l) => [l.id, l]));
  const back = (iso: string, n: number) =>
    new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  const by = new Map<string, { accountId: string; on: string; amount: number }>();
  for (const c of classified) {
    if (c.cls !== 'fd_proceeds' || !c.counterpart) continue;
    const d = open.get(c.counterpart);
    const l = line.get(c.id);
    if (!d || !l || !(l.amount > 0)) continue;
    if (l.txn_on < back(d.maturityOn, 3) || l.txn_on > today) continue;
    const g = by.get(d.assetId);
    if (!g) by.set(d.assetId, { accountId: l.asset_id, on: l.txn_on, amount: l.amount });
    else {
      g.amount += l.amount;
      if (l.txn_on > g.on) g.on = l.txn_on;
    }
  }
  return [...by.entries()]
    .filter(([id, g]) => g.amount >= open.get(id)!.principal * 0.97)
    .map(([depositId, g]) => ({ depositId, ...g, amount: Math.round(g.amount * 100) / 100 }));
}
