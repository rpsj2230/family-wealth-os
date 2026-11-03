/* eslint-disable no-console */
/**
 * Read-only: the layouts of the statements that could not be read (kept by the inbox job, digits masked), to write a format for each
 * bank. Words other than a statement's common ones (Date, Balance, Withdrawal, Page...) are masked too, so no name, address or
 * narration is printed: only the shape of each line and the words a format needs. Writes nothing. Run by hand (Actions > Statement
 * layouts).
 */
import { createClient } from '@supabase/supabase-js';
import { bankFitsSender, bankForDomain, senderBankWord } from '@fwos/ingest';

const need = (n: string) => {
  const v = process.env[n];
  if (!v) throw new Error(`missing ${n}`);
  return v;
};
const db = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false },
});

/** The words a statement's headings, totals and page furniture are made of: printed as they are. */
const SAFE = new Set(
  `account accounts statement statements of for the period from to date dates txn tran trans transaction transactions value
  posting post book booking particulars narration description details remarks chq cheque ref reference no number instrument
  withdrawal withdrawals withdrawl debit debits dr deposit deposits credit credits cr amount amt balance balances closing opening
  brought carried forward b/f c/f total totals page of summary generated computer this is a an and on at by in as per does not
  require signature end savings current nre nro fcnr branch ifsc micr customer id type currency inr rs ₹ sgd usd mode upi neft
  imps rtgs ach nach atm pos ecs int interest tds charges charge gst fee fees sweep fd deposit term mob ib net banking bank ltd
  limited first small finance co-operative cooperative`
    .split(/\s+/)
    .filter(Boolean),
);
const MONTHS = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*$/i;

/** A line with every word that is not a common statement word masked as "x" of the same length (digits are already 9s). */
function safeLine(line: string): string {
  return line.replace(/[A-Za-z][A-Za-z'&./-]*/g, (w) => {
    const bare = w.toLowerCase().replace(/[.:]+$/, '');
    return SAFE.has(bare) || MONTHS.test(bare) ? w : 'x'.repeat(Math.min(w.length, 12));
  });
}

async function main() {
  const { data, error } = await db
    .from('inbox_messages')
    .select('received_on, from_domain, layout_text')
    .not('layout_text', 'is', null)
    .order('received_on', { ascending: false })
    .limit(40);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as {
    received_on: string;
    from_domain: string | null;
    layout_text: string;
  }[];
  console.log(`Statements kept with their layout (not read): ${rows.length}`);
  // the accounts on record at each bank, by their last four digits only (and a letter per person, never a name)
  const [{ data: assets }, { data: insts }] = await Promise.all([
    db
      .from('assets')
      .select('owner_id, institution_id, identifier_last4, status')
      .eq('type', 'bank_account'),
    db.from('institutions').select('id, name'),
  ]);
  const instName = new Map(
    ((insts ?? []) as { id: string; name: string }[]).map((i) => [i.id, i.name]),
  );
  const people = [...new Set(((assets ?? []) as { owner_id: string }[]).map((a) => a.owner_id))];
  const letter = (id: string) => String.fromCharCode(65 + Math.max(0, people.indexOf(id)));
  const onRecord = (fromDomain: string) => {
    const word = senderBankWord(`x@${fromDomain}`);
    return (
      (assets ?? []) as {
        owner_id: string;
        institution_id: string | null;
        identifier_last4: string | null;
        status: string;
      }[]
    )
      .filter(
        (a) =>
          a.status !== 'merged' &&
          word &&
          bankFitsSender(instName.get(a.institution_id ?? '') ?? '', word),
      )
      .map(
        (a) =>
          `…${a.identifier_last4 ?? '(no number)'} (person ${letter(a.owner_id)}${a.status === 'active' ? '' : `, ${a.status}`})`,
      )
      .join(', ');
  };
  // where each statement e-mailed in the last 3 days went: bank, the account's last four digits and status, period, lines
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const { data: stmts } = await db
    .from('bank_statements')
    .select('asset_id, from_on, to_on, line_count, file_label, uploaded_at')
    .like('file_label', 'E-mailed %')
    .gte('uploaded_at', since)
    .order('uploaded_at');
  const { data: accts } = await db
    .from('assets')
    .select('id, institution_id, identifier_last4, status');
  const acc = new Map(
    (
      (accts ?? []) as {
        id: string;
        institution_id: string | null;
        identifier_last4: string | null;
        status: string;
      }[]
    ).map((a) => [a.id, a]),
  );
  console.log('\nStatements e-mailed in the last 3 days, and the account each went to:');
  for (const st of (stmts ?? []) as {
    asset_id: string;
    from_on: string;
    to_on: string;
    line_count: number;
  }[]) {
    const a = acc.get(st.asset_id);
    console.log(
      `  ${instName.get(a?.institution_id ?? '') ?? '?'} …${a?.identifier_last4 ?? '(no number)'} (${a?.status ?? '?'}): ${st.from_on} to ${st.to_on}, ${st.line_count} lines`,
    );
  }
  const seen = new Set<string>();
  for (const r of rows) {
    const bank = bankForDomain(r.from_domain ?? '') ?? r.from_domain ?? 'unknown sender';
    // one layout per bank is enough to write its format
    if (seen.has(bank)) continue;
    seen.add(bank);
    console.log(`\n===== ${bank}, received ${r.received_on} =====`);
    console.log(`accounts on record at this bank: ${onRecord(r.from_domain ?? '') || 'none'}`);
    for (const l of r.layout_text.split('\n').slice(0, 70)) console.log(safeLine(l));
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
