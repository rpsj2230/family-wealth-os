'use server';

import { revalidatePath } from 'next/cache';
import {
  FORMAT_LIMITS,
  formatProblems,
  formatWords,
  testFormat,
  type FormatTest,
  type StatementFormat,
} from '@fwos/ingest';
import { loadContext } from '@/lib/data';
import type { FormResult } from '../actions';

const UUID = /^[0-9a-f-]{36}$/;
const PATH = '/settings/statement-passwords';
/** the form's choice for a fund statement (CAS) rather than a bank */
const FUND = 'fund';

/**
 * Saves the password one bank uses for one person's e-mailed statements; saving again replaces it. Write-only: it is never shown or
 * returned, and the box is cleared after saving. The mailbox scan tries it first on mail from that bank.
 */
export async function saveBankPassword(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const owner = String(f.get('owner') ?? '');
  const bank = String(f.get('bank') ?? '');
  const password = String(f.get('password') ?? '');
  if (!UUID.test(owner)) return { ok: false, message: 'Choose whose statement this is.' };
  if (bank !== FUND && !UUID.test(bank)) return { ok: false, message: 'Choose the bank.' };
  if (password.length < 1 || password.length > 64)
    return { ok: false, message: 'The password must be 1 to 64 characters.' };
  if (bank === FUND) {
    // a fund statement (CAS) whose password is not the PAN: not tied to a bank, up to five per person
    const { error } = await supabase.rpc('add_statement_password', {
      p_household: householdId,
      p_owner: owner,
      p_password: password,
    });
    if (error) return { ok: false, message: 'That could not be saved.' };
    revalidatePath(PATH);
    return {
      ok: true,
      message:
        'Saved for fund statements. It is never shown again; the next statement scan uses it.',
    };
  }
  const { error } = await supabase.rpc('set_bank_statement_password', {
    p_household: householdId,
    p_owner: owner,
    p_institution: bank,
    p_password: password,
  });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath(PATH);
  return {
    ok: true,
    message:
      'Saved. It is never shown again. The next mailbox scan uses it; press Scan now on Import > Fund statement to try at once.',
  };
}

/** Removes the password one bank uses for one person. */
export async function removeBankPassword(f: FormData): Promise<void> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return;
  const owner = String(f.get('owner') ?? '');
  const bank = String(f.get('bank') ?? '');
  if (!UUID.test(owner) || !UUID.test(bank)) return;
  await supabase.rpc('remove_bank_statement_password', {
    p_household: householdId,
    p_owner: owner,
    p_institution: bank,
  });
  revalidatePath(PATH);
}

/** Removes a person's fund-statement passwords (all of them: none can be shown to pick one). */
export async function clearFundPasswords(f: FormData): Promise<void> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return;
  const owner = String(f.get('owner') ?? '');
  if (!UUID.test(owner)) return;
  await supabase.rpc('clear_statement_passwords', { p_household: householdId, p_owner: owner });
  revalidatePath(PATH);
}

/** What the form sends for a statement format, read and checked. */
function formatFromForm(f: FormData): StatementFormat {
  const text = (k: string, max: number) =>
    String(f.get(k) ?? '')
      .replace(/\r\n/g, '\n')
      .trim()
      .slice(0, max);
  return {
    id: text('id', 40),
    bank: text('bank', 60),
    name: text('name', 120),
    identify: formatWords(text('identify', 1000)),
    tableStart: text('tableStart', 200) || null,
    tableEnd: text('tableEnd', 200) || null,
    skip: formatWords(text('skip', 1000)),
    accountStart: text('accountStart', 200) || null,
    dateOrder: text('dateOrder', 3) === 'mdy' ? 'mdy' : 'dmy',
    wrap: (['before', 'around'] as const).find((w) => w === text('wrap', 6)) ?? 'after',
    // your copy of a built-in format takes its place
    replaces: /^[a-z0-9-]{2,60}$/.test(text('replaces', 60)) ? text('replaces', 60) : null,
    enabled: f.get('enabled') === 'on',
    sample: String(f.get('sample') ?? '').slice(0, FORMAT_LIMITS.sample + 1),
  };
}

export interface FormatTestResult {
  ok: boolean;
  message: string;
  test?: FormatTest;
}

/** Tries a format on its sample: what it reads (nothing is saved). */
export async function testStatementFormat(
  _p: FormatTestResult | null,
  f: FormData,
): Promise<FormatTestResult> {
  const fmt = formatFromForm(f);
  if (fmt.sample.trim().length === 0)
    return { ok: false, message: 'Paste a statement (its text) in Sample to test the format on.' };
  const test = testFormat(fmt, fmt.sample);
  const n = (k: number) => `${k} transaction line${k === 1 ? '' : 's'}`;
  if (test.lines > 0)
    return {
      ok: true,
      message: `Read ${n(test.lines)}${test.breaks ? `, ${test.breaks} where the balance does not follow` : ''}.`,
      test,
    };
  if (test.rows > 0)
    return {
      ok: true,
      message: test.masked
        ? `Found ${n(test.rows)} in the table. The sample's amounts are masked, so what moved is checked on the bank's next real statement.`
        : `Found ${n(test.rows)} in the table, but their balances do not move from one line to the next: check where the table starts and ends.`,
      test,
    };
  return {
    ok: false,
    message: 'No transaction line was found in the sample with this format.',
    test,
  };
}

/**
 * Saves a statement format: a new one, a change to one of yours, or your copy of a built-in one (it then reads that bank's statements
 * in place of the built-in one; removing it puts the built-in one back).
 */
export async function saveStatementFormat(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const fmt = formatFromForm(f);
  const problems = formatProblems(fmt);
  if (problems.length) return { ok: false, message: problems.join(' ') };
  const row = {
    bank: fmt.bank,
    name: fmt.name,
    identify: fmt.identify,
    table_start: fmt.tableStart,
    table_end: fmt.tableEnd,
    skip: fmt.skip,
    account_start: fmt.accountStart ?? null,
    replaces: fmt.replaces ?? null,
    date_order: fmt.dateOrder,
    wrap: fmt.wrap,
    sample: fmt.sample || null,
    enabled: fmt.enabled,
    updated_at: new Date().toISOString(),
  };
  // a built-in format changed a second time: your copy of it is updated, not made again
  let id = fmt.id && UUID.test(fmt.id) ? fmt.id : null;
  if (!id && fmt.replaces) {
    const { data } = await supabase
      .from('statement_formats')
      .select('id')
      .eq('household_id', householdId)
      .eq('replaces', fmt.replaces)
      .maybeSingle();
    id = (data as { id: string } | null)?.id ?? null;
  }
  const { error } = id
    ? await supabase
        .from('statement_formats')
        .update(row)
        .eq('id', id)
        .eq('household_id', householdId)
    : await supabase.from('statement_formats').insert({ ...row, household_id: householdId });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath(PATH);
  return {
    ok: true,
    message:
      'Saved. The next statement from this bank is read with it; a statement it could not read before is tried again on the next run.',
  };
}

/**
 * Removes one of your statement formats: that bank's statements are read by its built-in format again (your copy of one), else by the
 * standard rules.
 */
export async function deleteStatementFormat(f: FormData): Promise<void> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return;
  const id = String(f.get('id') ?? '');
  if (!UUID.test(id)) return;
  await supabase.from('statement_formats').delete().eq('id', id).eq('household_id', householdId);
  revalidatePath(PATH);
}
