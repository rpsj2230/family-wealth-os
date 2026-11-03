/* eslint-disable no-console */
/**
 * By hand: asks the mailbox job to read every bank statement e-mail under the label once more, as "Read again" does on Bank emails
 * (sets rescan_requested_at; the job clears it). Used after the statement reader learns something new (a bank's format, keeping each
 * statement's layout), so the statements already read go through it too. Lines already on file are never added twice. "plan" only
 * counts. Prints counts only.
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

async function main() {
  const { data, error } = await db
    .from('inbox_messages')
    .select('id')
    .ilike('reason', 'Bank statement%')
    .is('rescan_requested_at', null);
  if (error) throw new Error(error.message);
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  console.log(
    `Bank statement e-mails to read again: ${ids.length}${apply ? '' : ' (plan: nothing written)'}`,
  );
  if (!apply || ids.length === 0) return;
  const now = new Date().toISOString();
  for (let i = 0; i < ids.length; i += 200) {
    const { error: e } = await db
      .from('inbox_messages')
      .update({ rescan_requested_at: now })
      .in('id', ids.slice(i, i + 200));
    if (e) throw new Error(e.message);
  }
  console.log('Asked; the next mailbox run reads them.');
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
