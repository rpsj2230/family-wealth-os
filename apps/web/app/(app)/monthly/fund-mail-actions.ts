'use server';

import { revalidatePath } from 'next/cache';
import { loadSettings } from '@fwos/data';
import { loadContext } from '@/lib/data';
import { applyFundMail, checkFundMail } from '@/lib/fund-mail';
import { idsFromForm, type FundMailState } from '@/lib/fund-mail-view';
import { serviceClient } from '@/lib/members-data';

/** The site's Gmail and the service key; null with the reason when one is missing. */
function access() {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_APP_PASSWORD;
  const db = serviceClient();
  if (!user || !pass) return { error: 'The site has no Gmail settings (SMTP_USER on Vercel).' };
  if (!db) return { error: 'The site is missing its Supabase service key.' };
  return { db, gmail: { user, pass } };
}

const today = () => new Date().toISOString().slice(0, 10);

/** "Check e-mail for fund statements": what the statements not yet in the app would change. Writes nothing. */
export async function checkFundStatements(
  _p: FundMailState | null,
  f: FormData,
): Promise<FundMailState> {
  const { householdId } = await loadContext();
  if (!householdId) return { stage: 'error', message: 'Create your household first.' };
  const a = access();
  if ('error' in a) return { stage: 'error', message: a.error ?? 'Not available.' };
  try {
    const sm = (await loadSettings(a.db, householdId)).config.statementMail;
    if (!sm.enabled)
      return {
        stage: 'error',
        message:
          'Reading fund statements from Gmail is switched off (Settings > Money rules > Gmail statements).',
      };
    const days = f.get('far') === 'on' ? sm.firstDays : sm.regularDays;
    const r = await checkFundMail(a.db, householdId, a.gmail, { days, today: today() });
    return { stage: 'checked', days: r.days, statements: r.statements };
  } catch (e) {
    return {
      stage: 'error',
      message: `Gmail could not be read just now (${(e as Error).message.slice(0, 160)}). Nothing was changed.`,
    };
  }
}

/** "Apply": imports the ticked statements, read again from the mailbox. */
export async function applyFundStatements(
  _p: FundMailState | null,
  f: FormData,
): Promise<FundMailState> {
  const { householdId } = await loadContext();
  if (!householdId) return { stage: 'error', message: 'Create your household first.' };
  const ids = idsFromForm(f);
  if (ids.length === 0) return { stage: 'error', message: 'Tick at least one statement to apply.' };
  const days = Math.min(Math.max(Number(f.get('days')) || 35, 1), 800);
  const a = access();
  if ('error' in a) return { stage: 'error', message: a.error ?? 'Not available.' };
  try {
    const results = await applyFundMail(a.db, householdId, a.gmail, ids, {
      days,
      today: today(),
      keepSips: new Set(idsFromForm(f, 'keepsips')),
    });
    revalidatePath('/', 'layout');
    return { stage: 'applied', days, results };
  } catch (e) {
    return {
      stage: 'error',
      message: `The statements could not be applied (${(e as Error).message.slice(0, 160)}). Check again to see what was saved.`,
    };
  }
}
