/* eslint-disable no-console */
/**
 * By hand, once: undoes what the statements e-mailed on one day (STATEMENT_DAY, default 2026-11-03) wrote before the bank formats
 * existed, so they can be read again correctly. Read by the standard rules alone, Yes Bank's statement took its table of deposits for
 * transactions (wrong lines, and month-end balances back to 2021 that replaced the right ones), Equitas's one PDF of three accounts went
 * onto one account, AU's deposit row became its 30 September balance, and IndusInd's statement went onto a Jana account (a masked
 * mobile number read as the account's). For every statement record from those e-mails:
 *   - its lines are removed (none was answered: checked first, and an answered line stops the run);
 *   - each balance it recorded is withdrawn (marked replaced), and each recorded balance it had replaced is put back as it was;
 *   - the record goes.
 * Then the statement e-mails are asked to be read again (the next mailbox run reads them with the formats). Balances stay append-only:
 * nothing is deleted from them. "plan" writes nothing. Prints bank names, last four digits, dates and counts only.
 */
import { createClient } from '@supabase/supabase-js';

const need = (n: string) => {
  const v = process.env[n];
  if (!v) throw new Error(`missing ${n}`);
  return v;
};
const db = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false },
});
const apply = process.env.MODE === 'apply';
const day = process.env.STATEMENT_DAY || '2026-11-03';
const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};

interface Obs {
  id: string;
  asset_id: string;
  as_of: string;
  superseded_by: string | null;
  source_ref: string | null;
}

async function main() {
  const stmts = must(
    await db
      .from('bank_statements')
      .select('id, asset_id, from_on, to_on, assets(identifier_last4, institutions(name))')
      .like('file_label', `E-mailed ${day}%`)
      .order('uploaded_at'),
    'statements',
  ) as unknown as {
    id: string;
    asset_id: string;
    from_on: string;
    to_on: string;
    assets: { identifier_last4: string | null; institutions: { name: string } | null };
  }[];
  console.log(`Statement records from the e-mails of ${day}: ${stmts.length}`);
  let totLines = 0;
  let totRetire = 0;
  let totRestore = 0;
  for (const s of stmts) {
    const who = `${s.assets.institutions?.name} …${s.assets.identifier_last4 ?? '?'}`;
    const lines = must(
      await db.from('statement_lines').select('id, answer').eq('statement_id', s.id),
      'lines',
    ) as { id: string; answer: string | null }[];
    if (lines.some((l) => l.answer))
      throw new Error(`${who}: a line of this statement was answered; stopping, nothing changed.`);
    const mine = must(
      await db
        .from('observations')
        .select('id, asset_id, as_of, superseded_by, source_ref')
        .like('source_ref', `stmt:${s.id}:%`),
      'its balances',
    ) as Obs[];
    const replaced = mine.length
      ? (must(
          await db
            .from('observations')
            .select('id, asset_id, as_of, superseded_by, source_ref')
            .in(
              'superseded_by',
              mine.map((o) => o.id),
            ),
          'balances it replaced',
        ) as Obs[])
      : [];
    const live = mine.filter((o) => !o.superseded_by);
    totLines += lines.length;
    totRetire += live.length;
    totRestore += replaced.length;
    console.log(
      `- ${who}, ${s.from_on} to ${s.to_on}: ${lines.length} lines to remove; ${live.length} balances to withdraw; ${replaced.length} balances to put back`,
    );
    if (!apply) continue;

    // put back what it replaced, then withdraw its own: each points to the balance put back on its day, else to the account's
    // nearest other current balance (a pointer only: "replaced", nothing new is recorded)
    for (const o of replaced)
      must(
        await db.from('observations').update({ superseded_by: null }).eq('id', o.id).select('id'),
        'put back',
      );
    for (const j of live) {
      const sameDay = replaced.filter((o) => o.as_of === j.as_of);
      let target = sameDay[sameDay.length - 1]?.id ?? null;
      if (!target) {
        const near = must(
          await db
            .from('observations')
            .select('id, as_of')
            .eq('asset_id', j.asset_id)
            .is('superseded_by', null)
            .neq('id', j.id)
            .not('source_ref', 'like', `stmt:${s.id}:%`)
            .lte('as_of', j.as_of)
            .order('as_of', { ascending: false })
            .limit(1),
          'nearest balance',
        ) as { id: string }[];
        const after = near.length
          ? near
          : (must(
              await db
                .from('observations')
                .select('id, as_of')
                .eq('asset_id', j.asset_id)
                .is('superseded_by', null)
                .neq('id', j.id)
                .not('source_ref', 'like', `stmt:${s.id}:%`)
                .gt('as_of', j.as_of)
                .order('as_of', { ascending: true })
                .limit(1),
              'next balance',
            ) as { id: string }[]);
        target = after[0]?.id ?? null;
      }
      if (!target) {
        console.log(
          `  ${who}: the balance of ${j.as_of} has no other balance to give way to; kept.`,
        );
        continue;
      }
      must(
        await db.from('observations').update({ superseded_by: target }).eq('id', j.id).select('id'),
        'withdraw',
      );
    }
    for (let i = 0; i < lines.length; i += 200)
      must(
        await db
          .from('statement_lines')
          .delete()
          .in(
            'id',
            lines.slice(i, i + 200).map((l) => l.id),
          )
          .select('id'),
        'remove lines',
      );
    must(await db.from('bank_statements').delete().eq('id', s.id).select('id'), 'remove record');
  }
  console.log(
    `${apply ? 'Done' : 'Plan'}: ${totLines} lines ${apply ? 'removed' : 'to remove'}, ${totRetire} balances ${apply ? 'withdrawn' : 'to withdraw'}, ${totRestore} ${apply ? 'put back' : 'to put back'}.`,
  );
  if (!apply) return;
  // the e-mails are read again by the next mailbox run, with the formats
  const msgs = must(
    await db
      .from('inbox_messages')
      .select('id')
      .ilike('reason', 'Bank statement%')
      .eq('received_on', day),
    'statement e-mails',
  ) as { id: string }[];
  if (msgs.length)
    must(
      await db
        .from('inbox_messages')
        .update({ rescan_requested_at: new Date().toISOString() })
        .in(
          'id',
          msgs.map((m) => m.id),
        )
        .select('id'),
      'read again',
    );
  console.log(`Statement e-mails to be read again: ${msgs.length}. Run the mailbox job next.`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
