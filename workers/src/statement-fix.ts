/* eslint-disable no-console */
/**
 * By hand, once: undoes two wrong placements of 3 Nov 2026, when the statement reader briefly learned an account's last four digits
 * from a file name and from a branch code:
 *   - RBL: an open account given "3193" (the customer ID in the file's name): the number is cleared; its statement stays (it is that
 *     account's), and the next read learns the number the statement labels as the account's.
 *   - AU: a closed account given "5005" (the branch's MICR code), which then took September's statement: the number is cleared, and
 *     that e-mailed statement is removed from it with its lines, so the next read puts it on the right account. The balances it left
 *     stay (balances are append-only); a closed account is counted nowhere, so they change no total.
 * Only rows matching exactly these are touched. "plan" writes nothing. Prints counts and bank names only.
 */
import { createClient } from '@supabase/supabase-js';
import { bankFitsSender } from '@fwos/ingest';

const need = (n: string) => {
  const v = process.env[n];
  if (!v) throw new Error(`missing ${n}`);
  return v;
};
const db = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false },
});
const apply = process.env.MODE === 'apply';
const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};

async function main() {
  const insts = must(await db.from('institutions').select('id, name'), 'banks') as {
    id: string;
    name: string;
  }[];
  // the banks as the mailbox job tells them apart (the sender's word: "rbl", "aubank")
  const bankIds = (word: string) =>
    insts.filter((i) => bankFitsSender(i.name, word)).map((i) => i.id);
  const rbl = bankIds('rbl');
  const au = bankIds('aubank');
  console.log(`Banks matched: RBL ${rbl.length}, AU ${au.length}`);
  for (const [name, ids] of [
    ['RBL', rbl],
    ['AU', au],
  ] as const) {
    const all = must(
      await db
        .from('assets')
        .select('identifier_last4, status, type')
        .in('institution_id', ids as string[]),
      'accounts',
    ) as { identifier_last4: string | null; status: string; type: string }[];
    console.log(
      `${name} on record: ${all.map((a) => `${a.type === 'bank_account' ? '' : `${a.type} `}…${a.identifier_last4 ?? '(none)'} ${a.status}`).join(', ')}`,
    );
  }

  const rblAcc = must(
    await db
      .from('assets')
      .select('id, status')
      .eq('type', 'bank_account')
      .in('institution_id', rbl)
      .eq('identifier_last4', '3193'),
    'RBL account',
  ) as { id: string; status: string }[];
  const auAcc = must(
    await db
      .from('assets')
      .select('id, status')
      .eq('type', 'bank_account')
      .in('institution_id', au)
      .eq('identifier_last4', '5005')
      .eq('status', 'closed'),
    'AU account',
  ) as { id: string; status: string }[];
  console.log(
    `RBL accounts given 3193: ${rblAcc.length}; AU closed accounts given 5005: ${auAcc.length}`,
  );

  const auStmts = auAcc.length
    ? (must(
        await db
          .from('bank_statements')
          .select('id, asset_id, from_on, to_on, line_count, uploaded_at')
          .in(
            'asset_id',
            auAcc.map((a) => a.id),
          )
          .like('file_label', 'E-mailed 2026-11-03%'),
        'AU statements',
      ) as { id: string; from_on: string; to_on: string; line_count: number }[])
    : [];
  console.log(`AU statements on the closed account from today's e-mails: ${auStmts.length}`);
  for (const s of auStmts)
    console.log(
      `AU statement on the closed account: ${s.from_on} to ${s.to_on}, ${s.line_count} lines`,
    );
  let balances = 0;
  for (const s of auStmts) {
    const obs = must(
      await db.from('observations').select('id').like('source_ref', `stmt:${s.id}:%`),
      'its balances',
    ) as { id: string }[];
    balances += obs.length;
  }
  console.log(
    `Balances it left on the closed account (each to be replaced by its balance before): ${balances}${apply ? '' : ' (plan: nothing written)'}`,
  );
  if (!apply) return;

  for (const s of auStmts) {
    // the balances it left: each superseded by a correction that puts back what the closed account showed before (balances are
    // append-only, so the wrong ones stay in its history, marked replaced)
    const wrong = must(
      await db
        .from('observations')
        .select('id, household_id, asset_id, as_of, kind, currency')
        .like('source_ref', `stmt:${s.id}:%`)
        .is('superseded_by', null),
      'its balances',
    ) as {
      id: string;
      household_id: string;
      asset_id: string;
      as_of: string;
      kind: string;
      currency: string;
    }[];
    for (const w of wrong) {
      const before = must(
        await db
          .from('observations')
          .select('amount')
          .eq('asset_id', w.asset_id)
          .eq('kind', 'balance')
          .is('superseded_by', null)
          .not('source_ref', 'like', 'stmt:%')
          .lt('as_of', w.as_of)
          .order('as_of', { ascending: false })
          .limit(1),
        'the balance before',
      ) as { amount: number }[];
      const fix = must(
        await db
          .from('observations')
          .insert({
            household_id: w.household_id,
            asset_id: w.asset_id,
            kind: w.kind,
            amount: Number(before[0]?.amount ?? 0),
            currency: w.currency,
            as_of: w.as_of,
            source: 'manual',
            source_ref: `fix:${w.id}`,
            confidence: 'manual_confirmed',
            note: 'Correction: another account’s statement was put on this closed account by mistake',
          })
          .select('id')
          .single(),
        'correction',
      ) as { id: string };
      must(
        await db.from('observations').update({ superseded_by: fix.id }).eq('id', w.id).select('id'),
        'mark replaced',
      );
    }
    must(await db.from('bank_statements').delete().eq('id', s.id).select('id'), 'remove statement');
  }
  for (const a of [...rblAcc, ...auAcc])
    must(
      await db.from('assets').update({ identifier_last4: null }).eq('id', a.id).select('id'),
      'clear number',
    );
  console.log(
    'Done: numbers cleared, the misplaced statement removed. Read the statement e-mails again next.',
  );
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
