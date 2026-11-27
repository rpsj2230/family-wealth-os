/* eslint-disable no-console */
/**
 * Read-only: for each balance e-mail waiting for review, what was read (bank, last four digits, currency; never an amount) and the
 * accounts on record that end with those digits (bank, type, status, currency), with what the account matcher says now. Writes nothing.
 */
import { createClient } from '@supabase/supabase-js';
import { matchAccount, type BalanceReading, type KnownAccount } from '@fwos/ingest';

const need = (n: string) => {
  const v = process.env[n];
  if (!v) throw new Error(`missing ${n}`);
  return v;
};
const db = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false },
});

async function main() {
  const { data: msgs, error } = await db
    .from('inbox_messages')
    .select('household_id, received_on, from_domain, reason, reading, asset_id')
    .eq('outcome', 'needs_review')
    .is('resolved_at', null)
    .not('reading', 'is', null)
    .order('received_on', { ascending: false })
    .limit(30);
  if (error) throw new Error(error.message);
  console.log(`Balance e-mails waiting for review: ${msgs?.length ?? 0}`);
  for (const m of msgs ?? []) {
    const r = m.reading as BalanceReading;
    const [{ data: assets }, { data: insts }] = await Promise.all([
      db
        .from('assets')
        .select('id, type, currency, identifier_last4, institution_id, owner_id, status')
        .eq('household_id', m.household_id)
        .in('type', ['bank_account', 'third_party_held']),
      db.from('institutions').select('id, name').eq('household_id', m.household_id),
    ]);
    const inst = new Map((insts ?? []).map((i) => [i.id as string, i.name as string]));
    const known: KnownAccount[] = (assets ?? []).map((a) => ({
      assetId: a.id as string,
      institution: inst.get(a.institution_id as string) ?? '',
      last4: (a.identifier_last4 as string | null) ?? null,
      currency: a.currency as string,
      type: a.type as string,
      ownerId: a.owner_id as string,
    }));
    const same = (assets ?? []).filter((a) => a.identifier_last4 === r.last4);
    console.log(
      `- ${String(m.received_on).slice(0, 10)} from ${m.from_domain}: read bank "${r.bank}", last4 ${r.last4 ?? '(none)'}, ${r.currency}, sender verified ${r.senderVerified}; reason "${m.reason}"`,
    );
    for (const a of same)
      console.log(
        `    on record: ${inst.get(a.institution_id as string)} ${a.type} …${a.identifier_last4} ${a.status} ${a.currency}`,
      );
    console.log(`    matcher now: ${JSON.stringify(matchAccount(r, known).status)}`);
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
