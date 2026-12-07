/* eslint-disable no-console */
/**
 * One-off, by hand: a fixed deposit that matured and was paid into its account, recorded the way the app records your own answer
 * (Reconcile → where a matured deposit's proceeds went, then Confirm matured: apps/web/app/(app)/reconcile/actions.ts
 * confirmProceeds): one confirmed movement of kind fd_proceeds from the deposit into the account, keyed "proceeds:<deposit>" so it can
 * never be recorded twice, and the deposit's status set to matured (it leaves the totals; its money is counted in the account).
 *
 * The deposit is found by the four digits in its line (or its linked account's), its booking and maturity dates and its principal;
 * the account is the one it is linked to (same owner and bank, those last four digits). Each must be the only match, else nothing
 * changes. MATURED_APPLY=1 writes; without it the run only says what it found. The values come from the run's inputs; the log carries
 * no amount and no name.
 */
import { connectDb, householdId } from './shared';

const input = (k: string, re: RegExp): string => {
  const v = (process.env[k] ?? '').trim();
  if (!re.test(v)) throw new Error(`${k} is missing or not in the expected form`);
  return v;
};
const lineDigits = input('FD_LINE_DIGITS', /^\d{4}$/);
const bookedOn = input('FD_BOOKED', /^\d{4}-\d{2}-\d{2}$/);
const maturesOn = input('FD_MATURES', /^\d{4}-\d{2}-\d{2}$/);
const principal = Number(input('FD_PRINCIPAL', /^\d+(\.\d+)?$/));
const paidOn = input('PAID_ON', /^\d{4}-\d{2}-\d{2}$/);
const paidAmount = Number(input('PAID_AMOUNT', /^\d+(\.\d+)?$/));
const apply = process.env.MATURED_APPLY === '1';

interface Fd {
  asset_id: string;
  principal: number | string;
  bank_maturity_amount: number | string | null;
  fd_ref: string | null;
  fd_ref_last4: string | null;
}
interface Asset {
  id: string;
  type: string;
  status: string;
  owner_id: string;
  institution_id: string | null;
  label: string | null;
  nickname: string | null;
  identifier_last4: string | null;
  linked_last4: string | null;
}

async function main(): Promise<number> {
  const db = connectDb();
  const hh = await householdId(db);
  const fds = await db
    .from('fixed_deposits')
    .select('asset_id, principal, bank_maturity_amount, fd_ref, fd_ref_last4')
    .eq('household_id', hh)
    .eq('booked_on', bookedOn)
    .eq('maturity_on', maturesOn);
  if (fds.error) throw new Error(`deposits: ${fds.error.message}`);
  const sameTerms = ((fds.data ?? []) as Fd[]).filter(
    (f) => Math.abs(Number(f.principal) - principal) < 0.5,
  );
  const all = await db
    .from('assets')
    .select(
      'id, type, status, owner_id, institution_id, label, nickname, identifier_last4, linked_last4',
    )
    .eq('household_id', hh);
  if (all.error) throw new Error(`accounts: ${all.error.message}`);
  const assets = (all.data ?? []) as Asset[];
  const byId = new Map(assets.map((a) => [a.id, a]));
  const mentions = (f: Fd) => {
    const a = byId.get(f.asset_id);
    return (
      !!a &&
      a.type === 'fixed_deposit' &&
      (`${a.label ?? ''} ${a.nickname ?? ''}`.includes(lineDigits) ||
        a.identifier_last4 === lineDigits ||
        a.linked_last4 === lineDigits ||
        f.fd_ref_last4 === lineDigits)
    );
  };
  const found = sameTerms.filter(mentions);
  console.log(
    `Deposits booked ${bookedOn}, maturing ${maturesOn}, with this principal: ${sameTerms.length}; of them with ${lineDigits} in the line or on record: ${found.length}.`,
  );
  if (found.length !== 1) {
    console.error('Not exactly one deposit matches: nothing was changed.');
    return 1;
  }
  const f = found[0]!;
  const d = byId.get(f.asset_id)!;
  const onRecord = f.bank_maturity_amount === null ? null : Number(f.bank_maturity_amount);
  console.log(
    `Deposit: status ${d.status}; number on record ends ${f.fd_ref_last4 ?? '(none)'}; its maturity value on record ${onRecord === null ? 'is not recorded' : Math.abs(onRecord - paidAmount) < 0.5 ? 'is the amount given' : 'differs from the amount given'}.`,
  );

  // the account it is linked to: the same owner and bank, with the linked last four digits (else the line's digits)
  const want = d.linked_last4 ?? lineDigits;
  const accounts = assets.filter(
    (a) =>
      a.type === 'bank_account' &&
      a.owner_id === d.owner_id &&
      a.institution_id === d.institution_id &&
      a.identifier_last4 === want,
  );
  console.log(
    `Accounts of the same owner at the same bank ending ${want}: ${accounts.length}${accounts.length === 1 ? ` (${accounts[0]!.status})` : ''}.`,
  );
  if (accounts.length !== 1) {
    console.error('Not exactly one account to pay into: nothing was changed.');
    return 1;
  }
  const account = accounts[0]!;

  const moved = await db
    .from('money_moves')
    .select('id, moved_on, to_asset_id')
    .eq('household_id', hh)
    .eq('idem_key', `proceeds:${f.asset_id}`)
    .maybeSingle();
  if (moved.error) throw new Error(`movements: ${moved.error.message}`);
  const done = d.status === 'matured' && !!moved.data;
  console.log(
    `Already recorded: payout ${moved.data ? `yes (on ${(moved.data as { moved_on: string }).moved_on})` : 'no'}; matured ${d.status === 'matured' ? 'yes' : 'no'}.`,
  );
  if (done) {
    console.log('Nothing to change.');
    return 0;
  }
  if (d.status !== 'active' && d.status !== 'matured_unconfirmed' && d.status !== 'matured') {
    console.error(
      `The deposit is ${d.status}: only a running or waiting deposit is recorded as matured.`,
    );
    return 1;
  }
  if (!apply) {
    console.log(
      `Preview only: would record the payout on ${paidOn} into that account and mark the deposit matured. Run again with apply.`,
    );
    return 0;
  }

  if (!moved.data) {
    const ins = await db.from('money_moves').insert({
      household_id: hh,
      moved_on: paidOn,
      amount: Math.round(paidAmount * 100) / 100,
      from_asset_id: f.asset_id,
      to_asset_id: account.id,
      kind: 'fd_proceeds',
      status: 'confirmed',
      source: 'manual',
      idem_key: `proceeds:${f.asset_id}`,
    });
    if (ins.error && ins.error.code !== '23505')
      throw new Error(`payout movement: ${ins.error.message}`);
  }
  const up = await db
    .from('assets')
    .update({ status: 'matured' })
    .eq('household_id', hh)
    .eq('id', f.asset_id)
    .in('status', ['active', 'matured_unconfirmed'])
    .select('id, status');
  if (up.error) throw new Error(`deposit status: ${up.error.message}`);
  const check = await db
    .from('money_moves')
    .select('moved_on')
    .eq('household_id', hh)
    .eq('idem_key', `proceeds:${f.asset_id}`)
    .maybeSingle();
  const now = await db.from('assets').select('status').eq('id', f.asset_id).maybeSingle();
  console.log(
    `Done: payout recorded ${check.data ? `on ${(check.data as { moved_on: string }).moved_on}` : 'NOT FOUND'}; deposit status ${(now.data as { status: string } | null)?.status ?? 'unknown'}.`,
  );
  return check.data && (now.data as { status: string } | null)?.status === 'matured' ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e: Error) => {
    console.error(`Recording the matured deposit failed: ${e.message}`);
    process.exit(1);
  },
);
