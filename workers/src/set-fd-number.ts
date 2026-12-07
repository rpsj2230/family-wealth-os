/* eslint-disable no-console */
/**
 * One-off, by hand: sets one fixed deposit's full number the way the app's edit form does (Accounts → Edit: the whole number is
 * stored beside its last four digits; apps/web/app/(app)/accounts/edit/actions.ts), for when the site is down. The deposit is
 * found by the four digits in its line, its booking and maturity dates and its principal, and must be the only match; otherwise
 * nothing changes. FD_APPLY=1 writes; without it the run only says what it found. The values come from the run's inputs (nothing
 * real is in this file), and the log shows last four digits only.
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
const number = input('FD_NUMBER', /^[A-Za-z0-9-]{4,40}$/);
const apply = process.env.FD_APPLY === '1';

/** the last four digits the app keeps for a whole number (as the edit form takes them) */
const last4Of = (ref: string) => ref.split('-')[0]!.replace(/\D/g, '').slice(-4) || ref.slice(-4);
const tail = (s: string | null | undefined) => (s ? `…${last4Of(s)}` : 'none');

interface Fd {
  asset_id: string;
  principal: number | string;
  fd_ref: string | null;
  fd_ref_last4: string | null;
}
interface Asset {
  id: string;
  type: string;
  status: string;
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
    .select('asset_id, principal, fd_ref, fd_ref_last4')
    .eq('household_id', hh)
    .eq('booked_on', bookedOn)
    .eq('maturity_on', maturesOn);
  if (fds.error) throw new Error(`deposits: ${fds.error.message}`);
  const sameTerms = ((fds.data ?? []) as Fd[]).filter(
    (f) => Math.abs(Number(f.principal) - principal) < 0.5,
  );
  const assets = sameTerms.length
    ? await db
        .from('assets')
        .select('id, type, status, label, nickname, identifier_last4, linked_last4')
        .eq('household_id', hh)
        .in(
          'id',
          sameTerms.map((f) => f.asset_id),
        )
    : { data: [] as Asset[], error: null };
  if (assets.error) throw new Error(`accounts: ${assets.error.message}`);
  const byId = new Map(((assets.data ?? []) as Asset[]).map((a) => [a.id, a]));
  // where the four digits are: the line's own name, the account's, the linked account's or the deposit's last four on record
  const where = (f: Fd): string[] => {
    const a = byId.get(f.asset_id);
    if (!a || a.type !== 'fixed_deposit') return [];
    const out: string[] = [];
    if (`${a.label ?? ''} ${a.nickname ?? ''}`.includes(lineDigits)) out.push('the line');
    if (a.identifier_last4 === lineDigits) out.push('the account');
    if (a.linked_last4 === lineDigits) out.push('the linked account');
    if (f.fd_ref_last4 === lineDigits) out.push('the deposit’s last four');
    return out;
  };
  const found = sameTerms.filter((f) => where(f).length > 0);
  console.log(
    `Deposits booked ${bookedOn}, maturing ${maturesOn}, with this principal: ${sameTerms.length}; of them with ${lineDigits} in the line or on record: ${found.length}.`,
  );
  if (found.length !== 1) {
    console.error('Not exactly one deposit matches: nothing was changed.');
    return 1;
  }
  const f = found[0]!;
  const a = byId.get(f.asset_id)!;
  const next4 = last4Of(number);
  console.log(
    `Found one (${a.status}); ${lineDigits} is in: ${where(f).join(', ')}. Number on record: ${tail(f.fd_ref)}; last four on record: ${f.fd_ref_last4 ?? 'none'}. Asked: ${tail(number)} (last four ${next4}).`,
  );
  if (f.fd_ref === number && f.fd_ref_last4 === next4) {
    console.log('Already so: nothing to change.');
    return 0;
  }
  if (!apply) {
    console.log('Preview only: run again with apply to write it.');
    return 0;
  }
  // both in one update, so the database's own check (fd_ref_consistent) keeps the number: it ends in the last four given with it
  const up = await db
    .from('fixed_deposits')
    .update({ fd_ref: number, fd_ref_last4: next4 })
    .eq('household_id', hh)
    .eq('asset_id', f.asset_id)
    .select('fd_ref, fd_ref_last4');
  if (up.error) throw new Error(`update: ${up.error.message}`);
  const row = ((up.data ?? []) as { fd_ref: string | null; fd_ref_last4: string | null }[])[0];
  if (!row || row.fd_ref !== number || row.fd_ref_last4 !== next4) {
    console.error('The update did not keep the number as asked; check the deposit in the app.');
    return 1;
  }
  console.log(
    `Done: the deposit's number is now ${tail(row.fd_ref)} (last four ${row.fd_ref_last4}).`,
  );
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e: Error) => {
    console.error(`Setting the deposit number failed: ${e.message}`);
    process.exit(1);
  },
);
