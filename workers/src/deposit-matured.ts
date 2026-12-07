/* eslint-disable no-console */
/**
 * One-off, by hand: fixed deposits that matured, recorded the way the app records your own answers, for when the site is down.
 *  - With where the money went (PAID_ON and PAID_AMOUNT, one deposit only): Reconcile → where a matured deposit's proceeds went
 *    (apps/web/app/(app)/reconcile/actions.ts confirmProceeds): one confirmed movement of kind fd_proceeds from the deposit into
 *    the account it is linked to, keyed "proceeds:<deposit>" so it can never be recorded twice, then the deposit marked matured.
 *  - Without it: Confirm matured (apps/web/app/(app)/accounts/actions.ts confirmMatured): the deposit marked matured only.
 * Either way a matured deposit leaves the totals.
 *
 * The deposits are found by their booking and maturity dates and principal, and, when given, their rate and the four digits in
 * their line (or their linked account's). Exactly FD_COUNT must match (default 1), else nothing changes. MATURED_APPLY=1 writes;
 * without it the run only says what it found. The values come from the run's inputs; the log carries no amount and no name.
 */
import { connectDb, householdId } from './shared';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^\d+(\.\d+)?$/;
const read = (k: string, re: RegExp, required: boolean): string => {
  const v = (process.env[k] ?? '').trim();
  if (v === '' && !required) return '';
  if (!re.test(v)) throw new Error(`${k} is missing or not in the expected form`);
  return v;
};
const lineDigits = read('FD_LINE_DIGITS', /^\d{4}$/, false);
const bookedOn = read('FD_BOOKED', DATE, true);
const maturesOn = read('FD_MATURES', DATE, true);
const principal = Number(read('FD_PRINCIPAL', NUMBER, true));
const ratePct = read('FD_RATE', NUMBER, false);
const expected = Number(read('FD_COUNT', /^[1-9]\d?$/, false) || '1');
const paidOn = read('PAID_ON', DATE, false);
const paidAmountText = read('PAID_AMOUNT', NUMBER, false);
const withPayout = paidOn !== '' && paidAmountText !== '';
const paidAmount = Number(paidAmountText);
const apply = process.env.MATURED_APPLY === '1';

interface Fd {
  asset_id: string;
  principal: number | string;
  rate: number | string;
  bank_maturity_amount: number | string | null;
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
  if (withPayout && expected !== 1)
    throw new Error('Where the money went can be recorded for one deposit at a time.');
  const db = connectDb();
  const hh = await householdId(db);
  const fds = await db
    .from('fixed_deposits')
    .select('asset_id, principal, rate, bank_maturity_amount, fd_ref_last4')
    .eq('household_id', hh)
    .eq('booked_on', bookedOn)
    .eq('maturity_on', maturesOn);
  if (fds.error) throw new Error(`deposits: ${fds.error.message}`);
  const all = await db
    .from('assets')
    .select(
      'id, type, status, owner_id, institution_id, label, nickname, identifier_last4, linked_last4',
    )
    .eq('household_id', hh);
  if (all.error) throw new Error(`accounts: ${all.error.message}`);
  const assets = (all.data ?? []) as Asset[];
  const byId = new Map(assets.map((a) => [a.id, a]));
  const sameTerms = ((fds.data ?? []) as Fd[]).filter(
    (f) =>
      byId.get(f.asset_id)?.type === 'fixed_deposit' &&
      Math.abs(Number(f.principal) - principal) < 0.5 &&
      (ratePct === '' || Math.abs(Number(f.rate) * 100 - Number(ratePct)) < 0.001),
  );
  const mentions = (f: Fd) => {
    if (lineDigits === '') return true;
    const a = byId.get(f.asset_id)!;
    return (
      `${a.label ?? ''} ${a.nickname ?? ''}`.includes(lineDigits) ||
      a.identifier_last4 === lineDigits ||
      a.linked_last4 === lineDigits ||
      f.fd_ref_last4 === lineDigits
    );
  };
  const found = sameTerms.filter(mentions);
  console.log(
    `Deposits booked ${bookedOn}, maturing ${maturesOn}, with this principal${ratePct ? ' and rate' : ''}: ${sameTerms.length}` +
      (lineDigits ? `; of them with ${lineDigits} in the line or on record: ${found.length}` : '') +
      `. Expected: ${expected}.`,
  );
  if (found.length !== expected) {
    console.error(`Not exactly ${expected} matching: nothing was changed.`);
    return 1;
  }
  const open = (s: string) => s === 'active' || s === 'matured_unconfirmed';
  found.forEach((f, i) => {
    const d = byId.get(f.asset_id)!;
    const mv =
      f.bank_maturity_amount === null
        ? 'not recorded'
        : withPayout
          ? Math.abs(Number(f.bank_maturity_amount) - paidAmount) < 0.5
            ? 'the amount given'
            : 'different from the amount given'
          : 'recorded';
    console.log(
      ` #${i + 1}: status ${d.status}; number on record ends ${f.fd_ref_last4 ?? '(none)'}; maturity value ${mv}.`,
    );
  });
  const bad = found.filter((f) => {
    const s = byId.get(f.asset_id)!.status;
    return !open(s) && s !== 'matured';
  });
  if (bad.length > 0) {
    console.error(
      `${bad.length} of them is neither running nor waiting nor matured: nothing was changed.`,
    );
    return 1;
  }

  // where the money went (one deposit): the account it is linked to, same owner and bank, those last four digits
  let accountId: string | null = null;
  if (withPayout) {
    const d = byId.get(found[0]!.asset_id)!;
    const want = d.linked_last4 ?? lineDigits;
    const accounts = assets.filter(
      (a) =>
        a.type === 'bank_account' &&
        a.owner_id === d.owner_id &&
        a.institution_id === d.institution_id &&
        a.identifier_last4 === want,
    );
    console.log(
      `Accounts of the same owner at the same bank ending ${want || '(none)'}: ${accounts.length}.`,
    );
    if (!want || accounts.length !== 1) {
      console.error('Not exactly one account to pay into: nothing was changed.');
      return 1;
    }
    accountId = accounts[0]!.id;
  }

  const toClose = found.filter((f) => open(byId.get(f.asset_id)!.status));
  if (!apply) {
    console.log(
      `Preview only: would mark ${toClose.length} as matured${withPayout ? ` and record the payout on ${paidOn} into that account` : ' (no payout recorded: where the money went is not given)'}. Run again with apply.`,
    );
    return 0;
  }
  if (withPayout) {
    const f = found[0]!;
    const ins = await db.from('money_moves').insert({
      household_id: hh,
      moved_on: paidOn,
      amount: Math.round(paidAmount * 100) / 100,
      from_asset_id: f.asset_id,
      to_asset_id: accountId,
      kind: 'fd_proceeds',
      status: 'confirmed',
      source: 'manual',
      idem_key: `proceeds:${f.asset_id}`,
    });
    if (ins.error && ins.error.code !== '23505')
      throw new Error(`payout movement: ${ins.error.message}`);
  }
  const up = toClose.length
    ? await db
        .from('assets')
        .update({ status: 'matured' })
        .eq('household_id', hh)
        .in(
          'id',
          toClose.map((f) => f.asset_id),
        )
        .in('status', ['active', 'matured_unconfirmed'])
        .select('id')
    : { data: [], error: null };
  if (up.error) throw new Error(`deposit status: ${up.error.message}`);
  const now = await db
    .from('assets')
    .select('id, status')
    .eq('household_id', hh)
    .in(
      'id',
      found.map((f) => f.asset_id),
    );
  const matured = ((now.data ?? []) as { status: string }[]).filter(
    (a) => a.status === 'matured',
  ).length;
  console.log(
    `Done: ${(up.data ?? []).length} marked matured now; ${matured} of ${found.length} matured.${withPayout ? ' Payout recorded.' : ''}`,
  );
  return matured === found.length ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e: Error) => {
    console.error(`Recording the matured deposit failed: ${e.message}`);
    process.exit(1);
  },
);
