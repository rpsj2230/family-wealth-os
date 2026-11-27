/* eslint-disable no-console */
/**
 * Marks a deposit record that repeats others as merged: kept as history, counted nowhere (the loader leaves merged records out of
 * every figure and the trail). MERGE is a JSON list of { owner, bank, bookedOn, principal, status?, note }: each must match exactly one
 * deposit record (owner's name, bank's name, booking day, principal to the rupee, and the status when given), or nothing is changed.
 * MODE=plan lists what each finds; MODE=apply marks them. Prints banks, dates and counts only.
 */
import { connectDb, householdId, must, need } from './shared';

interface MergeInput {
  owner: string;
  bank: string;
  bookedOn: string;
  principal: number;
  status?: string;
  note: string;
}

async function main() {
  const write = process.env.MODE === 'apply';
  const inputs = JSON.parse(need('MERGE')) as MergeInput[];
  const db = connectDb();
  const hh = await householdId(db);
  const [owners, insts, assets, fds] = await Promise.all([
    db.from('owners').select('id, display_name').eq('household_id', hh),
    db.from('institutions').select('id, name').eq('household_id', hh),
    db
      .from('assets')
      .select('id, owner_id, institution_id, status, notes')
      .eq('household_id', hh)
      .eq('type', 'fixed_deposit'),
    db.from('fixed_deposits').select('asset_id, booked_on, principal').eq('household_id', hh),
  ]);
  const ownerRows = must(owners, 'owners') as { id: string; display_name: string }[];
  const instRows = must(insts, 'institutions') as { id: string; name: string }[];
  const assetRows = must(assets, 'deposits') as {
    id: string;
    owner_id: string;
    institution_id: string | null;
    status: string;
    notes: string | null;
  }[];
  const fdRows = must(fds, 'deposit terms') as {
    asset_id: string;
    booked_on: string;
    principal: number;
  }[];
  const plan: { id: string; notes: string | null; note: string }[] = [];
  for (const m of inputs) {
    const owner = ownerRows.find((o) => o.display_name.toLowerCase() === m.owner.toLowerCase())?.id;
    const banks = new Set(
      instRows.filter((i) => i.name.toLowerCase().includes(m.bank.toLowerCase())).map((i) => i.id),
    );
    const hits = assetRows.filter((a) => {
      const f = fdRows.find((x) => x.asset_id === a.id);
      return (
        a.owner_id === owner &&
        !!a.institution_id &&
        banks.has(a.institution_id) &&
        a.status !== 'merged' &&
        (!m.status || a.status === m.status) &&
        f?.booked_on === m.bookedOn &&
        Math.abs(Number(f.principal) - m.principal) < 1
      );
    });
    console.log(
      `- ${m.bank} deposit of ${m.owner.slice(0, 2)}., booked ${m.bookedOn}${m.status ? `, ${m.status}` : ''}: ${hits.length} found${hits.length === 1 ? '' : ' (must be exactly one; left as it is)'}`,
    );
    if (hits.length === 1) plan.push({ id: hits[0]!.id, notes: hits[0]!.notes, note: m.note });
  }
  if (!write) {
    console.log(`Plan only: ${plan.length} would be marked merged. Run again with mode "apply".`);
    return;
  }
  for (const p of plan)
    must(
      await db
        .from('assets')
        .update({ status: 'merged', notes: p.notes ? `${p.notes}\n${p.note}` : p.note })
        .eq('id', p.id)
        .eq('household_id', hh)
        .select('id'),
      'merge',
    );
  console.log(`Marked merged: ${plan.length}.`);
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exit(1);
});
