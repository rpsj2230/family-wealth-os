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
