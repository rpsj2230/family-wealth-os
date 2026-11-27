/* eslint-disable no-console */
/**
 * Loan records that repeat one another (Actions > Loan records that repeat). MODE=plan lists every loan record grouped by the person
 * (names compared by their consonants, as the statements are), with what was lent, when, what came back, its status and where it came
 * from; the detail goes to the file OUT (kept one day as the run's artifact), the log shows counts only. MODE=apply marks the records
 * named in IDS (the first 8 characters of their id are enough) as merged: they leave every list and figure, their history is kept, and
 * it can be undone. EXPECT must equal the number of records it would change, or nothing is written.
 */
import { writeFileSync } from 'node:fs';
import { nameKey } from '@fwos/core';
import { connectDb, householdId, must } from './shared';

async function main() {
  const db = connectDb();
  const hh = await householdId(db);
  const write = process.env.MODE === 'apply';
  const [assets, recv, pays, owners] = await Promise.all([
    db
      .from('assets')
      .select('id, owner_id, nickname, label, status, notes, created_at')
      .eq('household_id', hh)
      .eq('type', 'receivable'),
    db
      .from('receivables')
      .select('asset_id, counterparty, lent, lent_on, expected_on')
      .eq('household_id', hh),
    db.from('receivable_payments').select('asset_id, amount, paid_on').eq('household_id', hh),
    db.from('owners').select('id, display_name').eq('household_id', hh),
  ]);
  const ownerName = new Map(
    (must(owners, 'owners') as { id: string; display_name: string }[]).map((o) => [
      o.id,
      o.display_name,
    ]),
  );
  const r = new Map(
    (must(recv, 'receivables') as Record<string, unknown>[]).map((x) => [x.asset_id as string, x]),
  );
  const paid = new Map<string, { total: number; n: number; last: string | null }>();
  for (const p of must(pays, 'payments') as {
    asset_id: string;
    amount: number;
    paid_on: string;
  }[]) {
    const g = paid.get(p.asset_id) ?? { total: 0, n: 0, last: null };
    g.total += Number(p.amount);
    g.n++;
    if (!g.last || p.paid_on > g.last) g.last = p.paid_on;
    paid.set(p.asset_id, g);
  }
  const rows = (must(assets, 'assets') as Record<string, unknown>[]).map((a) => {
    const x = r.get(a.id as string);
    const who = String(x?.counterparty ?? a.label ?? a.nickname);
    const key = who
      .split(/[\s/,&]+/)
      .map(nameKey)
      .filter((k) => k.length > 1)
      .slice(0, 2)
      .join(' ');
    return {
      id: String(a.id).slice(0, 8),
      fullId: a.id as string,
      key,
      name: (a.label as string | null) || (a.nickname as string),
      counterparty: x?.counterparty ?? null,
      lender: ownerName.get(a.owner_id as string) ?? null,
      status: a.status,
      lent: x ? Number(x.lent) : null,
      lentOn: x?.lent_on ?? null,
      repaid: paid.get(a.id as string) ?? { total: 0, n: 0, last: null },
      created: String(a.created_at).slice(0, 10),
      notes: (a.notes as string | null) ?? null,
    };
  });
  const byKey = new Map<string, typeof rows>();
  for (const x of rows) byKey.set(x.key, [...(byKey.get(x.key) ?? []), x]);
  const groups = [...byKey.values()].filter((g) => g.length > 1);
  console.log(
    `Loan records: ${rows.length}; people with more than one: ${groups.length} (${groups.reduce((s, g) => s + g.length, 0)} records)`,
  );
  writeFileSync(
    process.env.OUT || 'loan-dupes.json',
    JSON.stringify(
      { repeated: groups, all: rows.sort((a, b) => a.key.localeCompare(b.key)) },
      null,
      1,
    ),
  );
  if (process.env.MODE === 'edit') {
    // one record: the amount lent (LENT), the day (LENT_ON, "none" to clear), your note on its card (NOTE), its status (STATUS)
    const id = (process.env.IDS ?? '').trim();
    const one = rows.filter((x) => id.length >= 8 && x.fullId.startsWith(id));
    if (one.length !== 1 || process.env.EXPECT !== '1')
      throw new Error(`IDS must name one record (found ${one.length}); EXPECT 1.`);
    const x = one[0]!;
    const lent = process.env.LENT ? Number(process.env.LENT) : null;
    if (lent !== null && !(lent > 0)) throw new Error('LENT must be a positive amount');
    const status = process.env.STATUS || null;
    if (status && !['active', 'closed', 'gifted'].includes(status))
      throw new Error('STATUS must be active, closed or gifted');
    const lentOn = process.env.LENT_ON === 'none' ? null : process.env.LENT_ON || undefined;
    if (lent !== null || lentOn !== undefined) {
      const { error } = await db
        .from('receivables')
        .update({
          ...(lent !== null ? { lent } : {}),
          ...(lentOn !== undefined ? { lent_on: lentOn } : {}),
        })
        .eq('asset_id', x.fullId)
        .eq('household_id', hh);
      if (error) throw new Error(error.message);
    }
    // the note is the household's own (receivables.note, shown on the loan's card); the same line an earlier version of this tool
    // left in the holding's notes is taken out of them
    const note = process.env.NOTE?.trim();
    if (note) {
      const { error } = await db
        .from('receivables')
        .update({ note })
        .eq('asset_id', x.fullId)
        .eq('household_id', hh);
      if (error) throw new Error(error.message);
    }
    const cleaned =
      note && x.notes?.includes(note)
        ? x.notes
            .split('\n')
            .filter((line) => line.trim() !== note)
            .join('\n')
        : null;
    if (status || cleaned !== null) {
      const { error } = await db
        .from('assets')
        .update({
          ...(cleaned !== null ? { notes: cleaned || null } : {}),
          ...(status ? { status } : {}),
        })
        .eq('id', x.fullId)
        .eq('household_id', hh);
      if (error) throw new Error(error.message);
    }
    console.log(
      `Edited 1 loan record: ${[lent !== null && 'amount lent', lentOn !== undefined && 'day', note && 'note', status && `status ${status}`].filter(Boolean).join(', ')}.`,
    );
    return;
  }
  if (!write) {
    console.log('Plan only: nothing was written.');
    return;
  }
  const ids = (process.env.IDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const pick = rows.filter((x) => ids.some((i) => i.length >= 8 && x.fullId.startsWith(i)));
  const expect = Number(process.env.EXPECT ?? NaN);
  if (!ids.length || pick.length !== ids.length || pick.length !== expect)
    throw new Error(
      `IDS name ${ids.length}, found ${pick.length}, EXPECT ${process.env.EXPECT ?? '(none)'}: nothing written.`,
    );
  for (const x of pick) {
    const note = `${x.notes ? `${x.notes}\n` : ''}The same loan as another record of this person (household confirmed, ${new Date().toISOString().slice(0, 10)}).`;
    const { error } = await db
      .from('assets')
      .update({ status: 'merged', notes: note })
      .eq('id', x.fullId)
      .eq('household_id', hh);
    if (error) throw new Error(error.message);
  }
  console.log(`Marked ${pick.length} loan records merged.`);
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exit(1);
});
