'use server';

import { revalidatePath } from 'next/cache';
import {
  isPausePeriod,
  pausedUntilFor,
  singaporeToday,
  type PausePeriod,
} from '@/lib/digest-pause';
import { siteUrl } from '@/lib/site-url';
import {
  addDaysIso,
  configFromJson,
  fyBoundsOf,
  sameBank,
  LIQUIDITY_KINDS,
  parseContactLines,
  profileFromJson,
  alertSettingsProblem,
  familyAlert,
  isEmail,
  isWhatsAppKey,
  MAX_ALERT_CONTACTS,
  normalisePhone,
  parseSlabLines,
  parseSurchargeLines,
  type StoredAlertContact,
} from '@fwos/core';
import {
  answeredBy,
  buildRatesRequest,
  callAi,
  checkRateSource,
  isAiProvider,
  isDocKind,
  parseRatesResponse,
  testAiChain,
  testAiConnection,
  type AiProvider,
  type DocKind,
  type RateCheck,
} from '@fwos/ingest';
import {
  aiChainFor,
  loadSettings,
  loadStoredAiKeys,
  productsOfKinds,
  recordAiTest,
  saveRatesRead,
  inactivityReady,
  loadAlertFacts,
  loadInactivityRow,
} from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadContext } from '@/lib/data';
import { CONFIG_GROUPS, mergeGroup, parseGroup, withConfirmed } from '@/lib/settings-fields';
import { resetMailer, sendSiteMail } from '@/lib/reset-mail';

const EMAIL = /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/;

export interface FormResult {
  ok: boolean;
  message: string;
}

/** Pauses the daily summary (e-mail and Telegram) for a day, a week, a month, a quarter or a year, or ends the pause. */
export async function setDigestPause(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const period = String(f.get('period') ?? '');
  const resume = period === 'resume';
  if (!resume && !isPausePeriod(period)) return { ok: false, message: 'Choose how long to pause.' };
  const until = resume ? null : pausedUntilFor(singaporeToday(), period as PausePeriod);
  const { error } = await supabase.from('digest_settings').upsert({
    household_id: householdId,
    paused_until: until,
    updated_at: new Date().toISOString(),
  });
  if (error)
    return {
      ok: false,
      message: /paused_until/i.test(error.message)
        ? 'Not saved yet: the database update that adds the pause has not been applied. Try again in a few minutes.'
        : 'That could not be saved.',
    };
  revalidatePath('/settings');
  return {
    ok: true,
    message: resume
      ? 'The daily summary is on again from tomorrow morning.'
      : `Paused: no daily summary through ${niceLong(until!)}. It starts again on ${niceLong(addDaysIso(until!, 1))}.`,
  };
}

const niceLong = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

export async function saveDigestSettings(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const enabled = f.get('enabled') === 'on';
  const includeRetirement = f.get('include_retirement') === 'on';
  const includeGoals = f.get('include_goals') === 'on';
  const typed = String(f.get('extra') ?? '')
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const extra = typed.filter((e) => EMAIL.test(e));
  if (extra.length < typed.length)
    return {
      ok: false,
      message: `Not saved: “${typed.find((e) => !EMAIL.test(e))}” is not an e-mail address.`,
    };
  if (extra.length > 5) return { ok: false, message: 'Not saved: at most five extra addresses.' };
  const row = {
    household_id: householdId,
    enabled,
    extra_recipients: [...new Set(extra)],
    include_retirement: includeRetirement,
    updated_at: new Date().toISOString(),
  };
  let { error } = await supabase
    .from('digest_settings')
    .upsert({ ...row, include_goals: includeGoals });
  // the goals switch is a newer column: until the database update that adds it has run, the other settings must still save
  let goalsPending = false;
  if (error && /include_goals/i.test(error.message)) {
    goalsPending = true;
    ({ error } = await supabase.from('digest_settings').upsert(row));
  }
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/settings');
  const base = enabled
    ? 'Saved. The summary e-mail goes out every morning at about 4:00 AM Singapore time.'
    : 'Saved. The summary e-mail is switched off.';
  return {
    ok: true,
    message: goalsPending
      ? `${base} The goals switch could not be kept yet: it needs a database update that has not been applied, and the goals are included until it is.`
      : base,
  };
}

/** The Gmail label the reader looks at. (The AI keys have their own actions below.) */
export async function saveInboxLabel(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const label =
    String(f.get('label') ?? '')
      .trim()
      .slice(0, 100) || 'FWOS/Inbox';
  const { error } = await supabase.rpc('save_integrations', {
    p_household: householdId,
    p_provider: null,
    p_key: null,
    p_label: label,
    p_clear: false,
  });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/settings');
  revalidatePath('/inbox');
  return { ok: true, message: 'Saved.' };
}

/**
 * The AI keys are write-only: a key is saved here and read back only by server code that asks the AI (the scheduled jobs and the
 * actions below), never shown on a page. Several can be saved, one per service; they are tried in priority order and the next one
 * answers when one fails.
 */
export async function saveAiKey(provider: string, key: string, label = ''): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  if (!isAiProvider(provider)) return { ok: false, message: 'Choose a service.' };
  const k = key.trim();
  if (k.length < 8 || k.length > 300 || /\s/.test(k))
    return { ok: false, message: 'That does not look like an API key. Paste the whole key.' };
  const { error } = await supabase.rpc('save_ai_key', {
    p_household: householdId,
    p_provider: provider,
    p_key: k,
    p_label: label.trim().slice(0, 60) || null,
  });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/settings');
  revalidatePath('/inbox');
  return {
    ok: true,
    message: 'Saved. The key is stored on the server and will not be shown again.',
  };
}

export async function setAiKeyEnabled(provider: string, enabled: boolean): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  if (!isAiProvider(provider)) return { ok: false, message: 'Unknown service.' };
  const { error } = await supabase.rpc('set_ai_key_enabled', {
    p_household: householdId,
    p_provider: provider,
    p_enabled: enabled,
  });
  if (error) return { ok: false, message: 'That could not be changed.' };
  revalidatePath('/settings');
  revalidatePath('/inbox');
  return {
    ok: true,
    message: enabled ? 'Switched on.' : 'Switched off. The key is kept but not used.',
  };
}

export async function moveAiKey(provider: string, direction: 'up' | 'down'): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  if (!isAiProvider(provider) || (direction !== 'up' && direction !== 'down'))
    return { ok: false, message: 'Unknown service.' };
  const { error } = await supabase.rpc('move_ai_key', {
    p_household: householdId,
    p_provider: provider,
    p_direction: direction,
  });
  if (error) return { ok: false, message: 'That could not be moved.' };
  revalidatePath('/settings');
  return { ok: true, message: direction === 'up' ? 'Moved up.' : 'Moved down.' };
}

export async function removeAiKey(provider: string): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  if (!isAiProvider(provider)) return { ok: false, message: 'Unknown service.' };
  const { error } = await supabase.rpc('remove_ai_key', {
    p_household: householdId,
    p_provider: provider,
  });
  if (error) return { ok: false, message: 'That could not be removed.' };
  revalidatePath('/settings');
  revalidatePath('/inbox');
  return { ok: true, message: 'The key is removed.' };
}

export interface AiTestState {
  ran: boolean;
  ok: boolean;
  steps: { ok: boolean; text: string; neutral?: boolean }[];
  ms: number;
  /** the key tested on its own; absent for the whole chain */
  provider?: AiProvider;
  /** the key that answered, for the whole chain */
  answeredBy?: AiProvider | null;
}

/**
 * Tests one saved key on its own, switched on or not: the provider answers and a made-up bank alert is read back correctly. The key is
 * fetched through a member-only function, used once on the server and never returned; only the outcome goes to the page.
 */
export async function testAiKey(provider: string): Promise<AiTestState> {
  const fail = (text: string): AiTestState => ({
    ran: true,
    ok: false,
    steps: [{ ok: false, text }],
    ms: 0,
  });
  const { supabase, householdId } = await loadContext();
  if (!householdId) return fail('Create your household first.');
  if (!isAiProvider(provider)) return fail('Unknown service.');
  let saved;
  try {
    saved = (
      await loadStoredAiKeys(supabase as unknown as SupabaseClient, householdId, 'member', {
        all: true,
      })
    ).find((k) => k.provider === provider);
  } catch {
    return fail('The saved key could not be read for the test.');
  }
  if (!saved) return fail('No key is saved for that service. Add it first.');
  const r = await testAiConnection({
    provider,
    key: saved.key,
    today: new Date().toISOString().slice(0, 10),
    // the page waits for this: keep it well inside the time the host allows (60 s). NVIDIA's free service queues requests and its
    // strongest models are very large, so its first three are asked at once with 40 s each and the strongest that answers is kept
    limits:
      provider === 'nvidia'
        ? { listMs: 10_000, callMs: 40_000, tries: 3, race: 3 }
        : { listMs: 12_000, callMs: 15_000, tries: 3 },
  });
  await recordAiTest(
    supabase as unknown as SupabaseClient,
    householdId,
    'member',
    provider,
    r.ok,
    r.ok
      ? `Read a test alert with ${r.model ?? provider}`
      : (r.steps.find((x) => !x.ok)?.text ?? 'Failed'),
  );
  revalidatePath('/settings');
  return { ran: true, ok: r.ok, steps: r.steps, ms: r.ms, provider };
}

/**
 * Tests the whole chain the way a job uses it: the keys that are switched on are asked in order with a made-up bank alert and the first
 * that reads it back correctly answers. Says which key that is and what each earlier key did.
 */
export async function testAiKeys(): Promise<AiTestState> {
  const fail = (text: string): AiTestState => ({
    ran: true,
    ok: false,
    steps: [{ ok: false, text }],
    ms: 0,
    answeredBy: null,
  });
  const { supabase, householdId } = await loadContext();
  if (!householdId) return fail('Create your household first.');
  let chain;
  try {
    chain = await aiChainFor(supabase as unknown as SupabaseClient, householdId, 'member', {
      // the page waits for this, for every key in turn
      limits: { listMs: 8_000, callMs: 12_000, tries: 2 },
    });
  } catch {
    return fail('The saved keys could not be read for the test.');
  }
  const r = await testAiChain(chain, new Date().toISOString().slice(0, 10));
  revalidatePath('/settings');
  return { ran: true, ok: r.ok, steps: r.steps, ms: r.ms, answeredBy: r.provider };
}

/**
 * Can this bank's rate page be synced? Reads the page and asks the saved AI keys, in their order, to find the rates, then says what happened.
 * Nothing is saved. The keys are fetched through the same member-only function as the AI test and never leave the server.
 */
export async function checkRatePage(sourceId: string): Promise<RateCheck> {
  const fail = (text: string): RateCheck => ({
    ok: false,
    verdict: text,
    steps: [{ ok: false, text }],
    found: 0,
    ms: 0,
    docs: [],
  });
  if (!/^[0-9a-f-]{36}$/.test(sourceId)) return fail('Unknown page.');
  const { supabase, householdId } = await loadContext();
  if (!householdId) return fail('Create your household first.');
  const src = await supabase
    .from('rate_sources')
    .select('bank, url, kind')
    .eq('id', sourceId)
    .maybeSingle();
  const row = src.data as { bank: string; url: string; kind: string | null } | null;
  if (!row) return fail('This page is no longer in the list.');
  let ai;
  try {
    ai = await aiChainFor(supabase as unknown as SupabaseClient, householdId, 'member', {
      // the page waits for this: the host allows 60 seconds in all
      limits: { listMs: 8_000, callMs: 30_000, tries: 2 },
    });
  } catch {
    return fail('The saved AI keys could not be read.');
  }
  // rates that apply only above the most you would put with one bank are left out
  const maxAmount = (await loadSettings(supabase as unknown as SupabaseClient)).config.rates
    .maxAmount;
  return checkRateSource({
    bank: row.bank,
    url: row.url,
    kind: isDocKind(row.kind) ? row.kind : 'both',
    ai,
    pageMs: 12_000,
    maxAmount,
  });
}

export interface PasteResult {
  ok: boolean;
  message: string;
}

/**
 * Reads rates from text you copied from the bank's page in your own browser (open the page, expand every section, select all, copy,
 * paste here). For pages a program cannot open. The AI finds the rates in the text and they are stored like a synced page, labelled as
 * pasted by you; a rate you typed yourself is never overwritten. `kind` says which rates the text carries (savings, fixed deposits or
 * both): a kind not in the text leaves the rates of the other kind on file.
 */
export async function readPastedRatePage(
  sourceId: string,
  text: string,
  kind: string = 'both',
): Promise<PasteResult> {
  const fail = (message: string): PasteResult => ({ ok: false, message });
  if (!/^[0-9a-f-]{36}$/.test(sourceId)) return fail('Unknown page.');
  const docKind: DocKind = isDocKind(kind) ? kind : 'both';
  const pasted = text.replace(/\s+/g, ' ').trim();
  if (pasted.length < 200)
    return fail(
      'Paste the whole page: open it in your browser, expand every section, press Ctrl+A (Cmd+A on a Mac), then Ctrl+C, and paste here. What was pasted is too short to hold a rate table.',
    );
  const { supabase, householdId } = await loadContext();
  if (!householdId) return fail('Create your household first.');
  const src = await supabase
    .from('rate_sources')
    .select('id, bank, url')
    .eq('id', sourceId)
    .maybeSingle();
  const row = src.data as { id: string; bank: string; url: string } | null;
  if (!row) return fail('This page is no longer in the list.');
  // the bank's other saved pages carry the same result
  const sameRows = await supabase.from('rate_sources').select('id, bank');
  const ids = ((sameRows.data ?? []) as { id: string; bank: string }[])
    .filter((r) => sameBank(r.bank, row.bank))
    .map((r) => r.id);
  let ai;
  try {
    ai = await aiChainFor(supabase as unknown as SupabaseClient, householdId, 'member', {
      limits: { listMs: 8_000, callMs: 30_000, tries: 2 },
    });
  } catch {
    return fail('The saved AI keys could not be read.');
  }
  if (ai.empty)
    return fail(
      ai.paused ??
        'No AI key is switched on. Add one, or switch one on, under Bank emails and AI first.',
    );
  const today = new Date().toISOString().slice(0, 10);
  const note = async (result: string, ok: boolean) => {
    await supabase
      .from('rate_sources')
      .update({
        last_run_on: today,
        last_result: result.slice(0, 300),
        last_docs: [
          {
            url: row.url,
            kind: docKind,
            ok,
            chars: pasted.length,
            note: ok ? 'pasted by you' : 'pasted text not read',
            via: null,
            effectiveOn: null,
          },
        ],
      })
      .in('id', ids.length > 0 ? ids : [row.id]);
    revalidatePath('/settings');
    revalidatePath('/rates');
    revalidatePath('/rates/sync');
  };
  try {
    const hints = await supabase
      .from('rate_hints')
      .select('hint')
      .eq('active', true)
      .eq('bank', row.bank)
      .limit(20);
    const hintTexts = ((hints.data ?? []) as { hint: string }[]).map((h) => h.hint);
    const kindWords = {
      both: 'savings and fixed deposit rates',
      savings: 'savings account rates only',
      fd: 'fixed deposit rates only',
    }[docKind];
    const text = `### ${row.bank}: text pasted by the account holder from the bank's page [${kindWords}]\n${pasted.slice(0, 60_000)}`;
    const maxAmount = (await loadSettings(supabase as unknown as SupabaseClient)).config.rates
      .maxAmount;
    const res = await callAi(ai, {
      purpose: 'rates_paste',
      build: (provider, key, model) =>
        buildRatesRequest(provider, key, row.bank, text, model, hintTexts, maxAmount),
      parse: (provider, json) => {
        const offers = parseRatesResponse(provider, json, row.bank, { maxAmount });
        return offers.length > 0 ? offers : null;
      },
    });
    if (!res.ok) {
      // every key answered but found nothing: the pasted text is the problem, not the keys
      const msg =
        res.attempts.length > 0 && res.attempts.every((a) => a.status === 200)
          ? 'No rates could be found in the pasted text. Check it is the page with the rate table, with every section expanded before copying.'
          : res.reason;
      await note(`pasted page not read: ${res.attempts.length > 0 ? res.brief : msg}`, false);
      return fail(msg);
    }
    const read = res.value;
    const saved = await saveRatesRead({
      db: supabase as unknown as SupabaseClient,
      household: householdId,
      bank: row.bank,
      read,
      heldNames: [],
      today,
      products: productsOfKinds([docKind]),
      sourceUrl: row.url,
      sourceNote: `Pasted by you from the bank's page on ${today}`,
    });
    await note(`pasted by you: ${saved.summary}`, true);
    return { ok: true, message: `Saved: ${saved.summary}. ${answeredBy(res)}.` };
  } catch (e) {
    const msg = `Could not read the pasted page (${(e as Error).message}).`;
    await note(`pasted page not read: ${msg}`, false);
    return fail(msg);
  }
}

const uuid = /^[0-9a-f-]{36}$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const field = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const numeric = (f: FormData, k: string) => {
  const v = field(f, k).replace(/[₹,\s]/g, '');
  return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null;
};
const pct = (f: FormData, k: string) => {
  const n = numeric(f, k.replace(/%$/, ''));
  return n === null ? null : n / 100;
};

/** A person's profile: date of birth, PAN (write-only), residency, guardian, role in the retirement plan. */
export async function saveOwnerProfile(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const owner = field(f, 'owner');
  if (!uuid.test(owner)) return { ok: false, message: 'Unknown person.' };
  const dob = field(f, 'dob');
  if (dob && (!isoDate.test(dob) || dob > new Date().toISOString().slice(0, 10)))
    return { ok: false, message: 'Enter a valid date of birth.' };
  const pan = field(f, 'pan').toUpperCase();
  if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan))
    return { ok: false, message: 'A PAN looks like ABCDE1234F.' };
  const guardian = field(f, 'guardian');
  const role = field(f, 'planRole');
  const payload: Record<string, unknown> = {
    dob,
    taxResidency: field(f, 'residency'),
    guardianId: uuid.test(guardian) ? guardian : '',
    planRole: role === 'primary' || role === 'spouse' ? role : '',
    isMinor: f.get('minor') === 'on',
    notes: field(f, 'notes').slice(0, 500),
  };
  if (pan) payload.pan = pan;
  if (f.get('clearPan') === 'on') payload.clearPan = true;
  const { error } = await supabase.rpc('save_owner_profile', {
    p_household: householdId,
    p_owner: owner,
    p: payload,
  });
  if (error)
    return {
      ok: false,
      message: /primary|spouse|unique/i.test(error.message)
        ? 'Only one person can be the primary and one the spouse.'
        : 'That could not be saved.',
    };
  revalidatePath('/settings');
  revalidatePath('/retire');
  return { ok: true, message: 'Saved.' };
}

export async function addCashflow(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const kind = field(f, 'kind');
  const label = field(f, 'label').slice(0, 80);
  const amount = numeric(f, 'amount');
  const currency = field(f, 'currency').toUpperCase() || 'INR';
  const owner = field(f, 'owner');
  if (!['income', 'expense'].includes(kind) || !label || amount === null || amount < 0)
    return { ok: false, message: 'Enter a label and an amount.' };
  if (!/^[A-Z]{3}$/.test(currency))
    return { ok: false, message: 'Currency is three letters, for example SGD.' };
  const { error } = await supabase.from('cashflow_items').insert({
    household_id: householdId,
    kind,
    label,
    amount,
    currency,
    frequency: field(f, 'frequency') === 'yearly' ? 'yearly' : 'monthly',
    owner_id: uuid.test(owner) ? owner : null,
    starts_on: isoDate.test(field(f, 'from')) ? field(f, 'from') : null,
    ends_on: isoDate.test(field(f, 'to')) ? field(f, 'to') : null,
  });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/settings');
  return { ok: true, message: 'Added.' };
}

/** Change the amount, currency or frequency of an income or spending line without removing it. */
export async function updateCashflow(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const id = field(f, 'id');
  const amount = numeric(f, 'amount');
  const currency = field(f, 'currency').toUpperCase();
  if (!uuid.test(id)) return { ok: false, message: 'Unknown line.' };
  if (amount === null || amount < 0) return { ok: false, message: 'Enter the amount as a number.' };
  if (!/^[A-Z]{3}$/.test(currency))
    return { ok: false, message: 'Currency is three letters, for example SGD.' };
  const { error } = await supabase
    .from('cashflow_items')
    .update({
      amount,
      currency,
      frequency: field(f, 'frequency') === 'yearly' ? 'yearly' : 'monthly',
    })
    .eq('id', id);
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/settings');
  return { ok: true, message: 'Saved.' };
}

export async function deleteCashflow(f: FormData): Promise<void> {
  const id = field(f, 'id');
  if (!uuid.test(id)) return;
  const { supabase } = await loadContext();
  await supabase.from('cashflow_items').delete().eq('id', id);
  revalidatePath('/settings');
}

async function readConfig(supabase: Awaited<ReturnType<typeof loadContext>>['supabase']) {
  const r = await supabase.from('household_config').select('config').maybeSingle();
  return (r.data as { config?: unknown } | null)?.config ?? null;
}

/**
 * One card of Money rules. Only that card's numbers change; the other cards, the "I need money" choices and the list of cards
 * you have confirmed are kept. A box that is not a number is reported by name, never replaced by the built-in value.
 */
export async function saveConfigGroup(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const group = CONFIG_GROUPS.find((g) => g.key === field(f, 'group'));
  if (!group) return { ok: false, message: 'Unknown group of rules.' };
  const parsed = parseGroup(group, (n) => (f.get(n) === null ? null : String(f.get(n))));
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const prior = await readConfig(supabase);
  const doc = withConfirmed(
    configFromJson(mergeGroup(prior, parsed.raw)),
    prior,
    configFromJson(prior),
    group.key,
  );
  const { error } = await supabase
    .from('household_config')
    .upsert({ household_id: householdId, config: doc, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/', 'layout');
  return { ok: true, message: `Saved. ${group.title} now uses these numbers everywhere.` };
}

/** Tax rules for one financial year; they replace the built-in numbers for that year. */
export async function saveTaxRule(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const fy = field(f, 'fy');
  if (!fyBoundsOf(fy)) return { ok: false, message: 'Financial year looks like 2027-28.' };
  const months = numeric(f, 'months');
  const stcg = pct(f, 'stcg');
  const ltcg = pct(f, 'ltcg');
  const ex = numeric(f, 'exemption');
  const cess = pct(f, 'cess');
  if (
    months === null ||
    months < 1 ||
    months > 60 ||
    stcg === null ||
    stcg < 0 ||
    stcg >= 1 ||
    ltcg === null ||
    ltcg < 0 ||
    ltcg >= 1 ||
    ex === null ||
    ex < 0 ||
    cess === null ||
    cess < 0 ||
    cess >= 1
  )
    return {
      ok: false,
      message: 'Check the numbers: months 1–60, rates between 0 and 100%, allowance zero or more.',
    };
  const { error } = await supabase.from('tax_rules').upsert({
    household_id: householdId,
    fy,
    holding_months_long: Math.round(months),
    stcg_rate: stcg,
    ltcg_rate: ltcg,
    ltcg_exemption: ex,
    cess,
    verified: f.get('verified') === 'on',
    source_note: field(f, 'note').slice(0, 300) || null,
    updated_at: new Date().toISOString(),
  });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/', 'layout');
  return { ok: true, message: `Tax rules for ${fy} saved.` };
}

/** The stored settings with one part of the income-tax section replaced; every other number is kept as it is. */
async function patchIncomeTax(
  supabase: Awaited<ReturnType<typeof loadContext>>['supabase'],
  householdId: string,
  change: (itx: Record<string, unknown>) => Record<string, unknown>,
): Promise<boolean> {
  const prior = await readConfig(supabase);
  const base =
    prior && typeof prior === 'object' && !Array.isArray(prior)
      ? { ...(prior as Record<string, unknown>) }
      : {};
  const old = base.incomeTax;
  base.incomeTax = change(
    old && typeof old === 'object' && !Array.isArray(old)
      ? { ...(old as Record<string, unknown>) }
      : {},
  );
  const { error } = await supabase
    .from('household_config')
    .upsert({ household_id: householdId, config: base, updated_at: new Date().toISOString() });
  return !error;
}

/** The slabs, rebate and surcharge of one financial year; they replace the built-in ones for that year. */
export async function saveIncomeYear(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const fy = field(f, 'fy');
  if (!fyBoundsOf(fy)) return { ok: false, message: 'Financial year looks like 2027-28.' };
  const text = (k: string) => String(f.get(k) ?? '');
  const newSlabs = parseSlabLines(text('newSlabs'));
  if ('error' in newSlabs) return { ok: false, message: `New regime slabs: ${newSlabs.error}.` };
  const oldSlabs = parseSlabLines(text('oldSlabs'));
  if ('error' in oldSlabs) return { ok: false, message: `Old regime slabs: ${oldSlabs.error}.` };
  const newSurcharge = parseSurchargeLines(text('newSurcharge'));
  if ('error' in newSurcharge)
    return { ok: false, message: `New regime surcharge: ${newSurcharge.error}.` };
  const oldSurcharge = parseSurchargeLines(text('oldSurcharge'));
  if ('error' in oldSurcharge)
    return { ok: false, message: `Old regime surcharge: ${oldSurcharge.error}.` };
  const nums = {
    newRebateLimit: numeric(f, 'newRebateLimit'),
    newRebateMax: numeric(f, 'newRebateMax'),
    oldRebateLimit: numeric(f, 'oldRebateLimit'),
    oldRebateMax: numeric(f, 'oldRebateMax'),
    gainsSurchargeCap: pct(f, 'gainsSurchargeCap'),
    otherLongMonths: numeric(f, 'otherLongMonths'),
    otherLongRate: pct(f, 'otherLongRate'),
  };
  if (Object.values(nums).some((v) => v === null || v < 0))
    return { ok: false, message: 'Check the numbers: every box needs a number of zero or more.' };
  if (nums.otherLongMonths! < 1 || nums.otherLongMonths! > 120)
    return { ok: false, message: 'Months held for other funds: between 1 and 120.' };
  const ok = await patchIncomeTax(supabase, householdId, (itx) => ({
    ...itx,
    years: {
      ...(itx.years && typeof itx.years === 'object' ? (itx.years as object) : {}),
      [fy]: { newSlabs, oldSlabs, newSurcharge, oldSurcharge, ...nums },
    },
  }));
  if (!ok) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/', 'layout');
  return { ok: true, message: `Income-tax slabs for ${fy} saved. The Tax page uses them now.` };
}

/** Back to the built-in slabs for a year. */
export async function resetIncomeYear(f: FormData): Promise<void> {
  const fy = field(f, 'fy');
  if (!fyBoundsOf(fy)) return;
  const { supabase, householdId } = await loadContext();
  if (!householdId) return;
  await patchIncomeTax(supabase, householdId, (itx) => {
    const years = {
      ...(itx.years && typeof itx.years === 'object' ? (itx.years as Record<string, unknown>) : {}),
    };
    delete years[fy];
    return { ...itx, years };
  });
  revalidatePath('/', 'layout');
}

/** The usual rates of tax deducted at source, and the floor for advance tax. */
export async function saveIncomeTds(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const v = {
    nriStcgTds: pct(f, 'nriStcgTds'),
    nriLtcgTds: pct(f, 'nriLtcgTds'),
    nriOtherGainsTds: pct(f, 'nriOtherGainsTds'),
    residentInterestTds: pct(f, 'residentInterestTds'),
    residentInterestTdsFloor: numeric(f, 'residentInterestTdsFloor'),
    advanceTaxFloor: numeric(f, 'advanceTaxFloor'),
  };
  if (Object.values(v).some((x) => x === null || x < 0))
    return { ok: false, message: 'Check the numbers: every box needs a number of zero or more.' };
  if ([v.nriStcgTds, v.nriLtcgTds, v.nriOtherGainsTds, v.residentInterestTds].some((x) => x! > 0.6))
    return { ok: false, message: 'A rate of tax at source is at most 60%.' };
  // a treaty's rate on interest, one box per country: treaty_SG
  const treatyRates: Record<string, number> = {};
  for (const key of f.keys()) {
    const m = /^treaty_([A-Z]{2})$/.exec(key);
    if (!m) continue;
    const r = pct(f, key);
    if (r === null || r < 0 || r > 0.6)
      return { ok: false, message: 'A treaty rate is a number between 0 and 60%.' };
    treatyRates[m[1]!] = r;
  }
  const ok = await patchIncomeTax(supabase, householdId, (itx) => {
    const saved =
      itx.treaties && typeof itx.treaties === 'object' && !Array.isArray(itx.treaties)
        ? (itx.treaties as Record<string, unknown>)
        : {};
    const treaties: Record<string, unknown> = { ...saved };
    for (const [code, interestRate] of Object.entries(treatyRates)) {
      const old = saved[code];
      treaties[code] = {
        ...(old && typeof old === 'object' && !Array.isArray(old) ? old : {}),
        interestRate,
      };
    }
    return { ...itx, ...v, treaties };
  });
  if (!ok) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/', 'layout');
  return { ok: true, message: 'Saved. The Tax page uses these rates now.' };
}

export async function resetTaxRule(f: FormData): Promise<void> {
  const fy = field(f, 'fy');
  if (!fyBoundsOf(fy)) return;
  const { supabase } = await loadContext();
  await supabase.from('tax_rules').delete().eq('fy', fy);
  revalidatePath('/', 'layout');
}

export async function addRateSource(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const bank = field(f, 'bank').slice(0, 80);
  const url = field(f, 'url');
  if (!bank || !/^https:\/\/[^\s]+$/.test(url) || url.length > 500)
    return {
      ok: false,
      message: 'Enter the bank and the full address of its rate page, starting with https://',
    };
  const asked = field(f, 'kind');
  const kind: DocKind = isDocKind(asked) ? asked : 'both';
  const { error } = await supabase
    .from('rate_sources')
    .insert({ household_id: householdId, bank, url, kind });
  if (error) return { ok: false, message: 'That page is already listed, or could not be saved.' };
  revalidatePath('/settings');
  revalidatePath('/rates/sync');
  return {
    ok: true,
    message: 'Added. It is read the next time you press Sync rates on the Rates page.',
  };
}

/** Says which rates a saved page carries: savings, fixed deposits or both. */
export async function updateRateSourceKind(f: FormData): Promise<void> {
  const id = field(f, 'id');
  const kind = field(f, 'kind');
  if (!uuid.test(id) || !isDocKind(kind)) return;
  const { supabase } = await loadContext();
  await supabase.from('rate_sources').update({ kind }).eq('id', id);
  revalidatePath('/settings');
  revalidatePath('/rates/sync');
}

export async function deleteRateSource(f: FormData): Promise<void> {
  const id = field(f, 'id');
  if (!uuid.test(id)) return;
  const { supabase } = await loadContext();
  await supabase.from('rate_sources').delete().eq('id', id);
  revalidatePath('/settings');
  revalidatePath('/rates/sync');
}

/** When the read-only family login may open the handbook. */
export async function saveEmergencyAccess(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const mode = ['always', 'inactive', 'manual'].find((m) => m === f.get('mode')) ?? 'always';
  // the days field is here only until the inactivity alert's database update is applied; then the alert's form sets the days
  const hasDays = f.has('days');
  const asked = numeric(f, 'days');
  if (hasDays && mode === 'inactive' && (asked === null || asked < 7 || asked > 365))
    return { ok: false, message: 'Days of absence: a whole number from 7 to 365.' };
  const days = Math.min(365, Math.max(7, Math.round(asked ?? 30)));
  const intent = field(f, 'intent');
  const row: Record<string, unknown> = {
    household_id: householdId,
    mode,
    updated_at: new Date().toISOString(),
  };
  if (hasDays) row.inactive_days = days;
  if (intent === 'release') row.released = true;
  if (intent === 'lock') row.released = false;
  const { error } = await supabase
    .from('emergency_access')
    .upsert(row, { onConflict: 'household_id' });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/settings');
  revalidatePath('/emergency');
  return {
    ok: true,
    message:
      intent === 'release'
        ? 'Released. The read-only family login can open the handbook now.'
        : intent === 'lock'
          ? 'Locked again. The family login follows the rule above.'
          : 'Saved.',
  };
}

/** Information the family needs that is not a balance: contacts, where documents are, a message. */
export async function saveEmergencyProfile(
  _p: FormResult | null,
  f: FormData,
): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const clean = profileFromJson({
    message: field(f, 'message'),
    contacts: parseContactLines(String(f.get('contacts') ?? '')),
    advisors: parseContactLines(String(f.get('advisors') ?? '')),
    willLocation: field(f, 'willLocation'),
    documentsLocation: field(f, 'documentsLocation'),
    passwordManager: field(f, 'passwordManager'),
    devices: field(f, 'devices'),
    emailAccounts: field(f, 'emailAccounts'),
    lockerDetails: field(f, 'lockerDetails'),
    backupKeyLocation: field(f, 'backupKeyLocation'),
    nominees: field(f, 'nominees'),
    instructions: field(f, 'instructions'),
  });
  const { error } = await supabase
    .from('emergency_profile')
    .upsert({ household_id: householdId, content: clean, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/emergency');
  revalidatePath('/settings');
  return { ok: true, message: 'Saved. The handbook now includes this.' };
}

/** How the "I need money" planner chooses: which kinds of money it may use, in what order, and what each costs. */
export async function saveLiquidity(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const order = LIQUIDITY_KINDS.map((k, i) => ({
    k,
    i,
    on: f.get(`on_${k}`) === 'on',
    p: numeric(f, `pri_${k}`) ?? i + 1,
  }))
    .filter((x) => x.on)
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .map((x) => x.k);
  const days = field(f, 'scenarioDays')
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map(Number);
  if (days.length === 0 || days.some((d) => !Number.isInteger(d) || d < 0 || d > 1095))
    return {
      ok: false,
      message: 'Deadlines: whole numbers of days from 0 to 1095, separated by commas.',
    };
  const needed: [string, string][] = [
    ['keepInBank', 'Leave in each savings account'],
    ['fdPenalty', 'Interest lost when a deposit is broken early'],
    ['recentFdDays', 'Days a deposit counts as recently added'],
    ['fdBreakDays', 'Days for a broken deposit to reach the bank'],
    ['mfDays', 'Working days from selling a fund'],
    ['stockDays', 'Working days from selling shares'],
    ['foreignDays', 'Days to convert a foreign-currency balance'],
    ['exitLoad', 'Exit load on a recent fund sale'],
    ['gainShare', 'Gain assumed when the cost is not recorded'],
    ['propDays', 'Days to sell a property'],
    ['propCost', 'Selling costs of a property'],
    ['recvDays', 'Days to collect money lent out'],
  ];
  const bad = needed.find(([k]) => numeric(f, k) === null);
  if (bad) return { ok: false, message: `${bad[1]}: enter a number.` };
  const prior = await readConfig(supabase);
  const clean = configFromJson({
    ...(prior as Record<string, unknown> | null),
    liquidity: {
      order,
      mode: field(f, 'mode'),
      keepInBank: numeric(f, 'keepInBank'),
      fdPenaltyPoints: pct(f, 'fdPenalty'),
      fdPartialBreak: f.get('fdPartial') === 'on',
      recentFdDays: numeric(f, 'recentFdDays'),
      fdBreakDays: numeric(f, 'fdBreakDays'),
      mfSettlementDays: numeric(f, 'mfDays'),
      stockSettlementDays: numeric(f, 'stockDays'),
      foreignCashDays: numeric(f, 'foreignDays'),
      exitLoadPct: pct(f, 'exitLoad'),
      assumedGainShare: pct(f, 'gainShare'),
      propertySaleDays: numeric(f, 'propDays'),
      propertyCostPct: pct(f, 'propCost'),
      receivableDays: numeric(f, 'recvDays'),
      scenarioDays: days,
    },
  });
  const { error } = await supabase.from('household_config').upsert({
    household_id: householdId,
    config: withConfirmed(clean, prior, configFromJson(prior), 'liquidity'),
    updated_at: new Date().toISOString(),
  });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/', 'layout');
  return { ok: true, message: 'Saved. The "I need money" page now follows these choices.' };
}

/**
 * Switches one setup item off as not needed (it stops being a to-do on the dashboard and in Settings), or back on. Kept with
 * the household's settings, so every login sees the same list.
 */
export async function setSetupItemOff(f: FormData): Promise<void> {
  const key = field(f, 'key');
  if (!/^[a-z0-9-]{1,40}$/.test(key)) return;
  const off = field(f, 'off') === 'on';
  const { supabase, householdId } = await loadContext();
  if (!householdId) return;
  const prior = await readConfig(supabase);
  const config = configFromJson(prior);
  const list = new Set(config.setup.off);
  if (off) list.add(key);
  else list.delete(key);
  const doc = {
    ...((prior as Record<string, unknown> | null) ?? {}),
    setup: { off: [...list] },
  };
  await supabase
    .from('household_config')
    .upsert({ household_id: householdId, config: doc, updated_at: new Date().toISOString() });
  revalidatePath('/', 'layout');
}

/* ------------------------------------------------------ The inactivity alert (Settings > Emergency and access) */

/** One person as the form sends them: `key` keeps, replaces or clears the saved WhatsApp key without the page ever seeing it. */
interface ContactIn {
  id?: string;
  name?: string;
  email?: string;
  phone?: string;
  key?: { keep: true } | { set: string } | { clear: true };
}

const NOT_READY =
  'Run the database update first (20261030000100_emergency_guide.sql): until then the alert cannot be saved.';

/** The five numbers and the people to tell, in order. Saved WhatsApp keys are kept unless replaced or cleared. */
export async function saveInactivityAlert(_p: FormResult | null, f: FormData): Promise<FormResult> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const db = supabase as unknown as SupabaseClient;
  if (!(await inactivityReady(db))) return { ok: false, message: NOT_READY };
  const v = {
    warnDays: numeric(f, 'warnDays'),
    alertDays: numeric(f, 'alertDays'),
    warnEveryDays: numeric(f, 'warnEveryDays'),
    reminders: numeric(f, 'reminders'),
    remindEveryDays: numeric(f, 'remindEveryDays'),
  };
  const problem = alertSettingsProblem(v);
  if (problem) return { ok: false, message: `Not saved. ${problem}` };
  let raw: unknown;
  try {
    raw = JSON.parse(String(f.get('contacts') ?? '[]'));
  } catch {
    return {
      ok: false,
      message: 'Not saved: the list of people could not be read. Reload the page.',
    };
  }
  const rows = (Array.isArray(raw) ? raw : []) as ContactIn[];
  const typed = rows.filter(
    (r) => (r.name ?? '').trim() || (r.email ?? '').trim() || (r.phone ?? '').trim(),
  );
  if (typed.length > MAX_ALERT_CONTACTS)
    return { ok: false, message: `Not saved: at most ${MAX_ALERT_CONTACTS} people.` };
  const saved = await loadInactivityRow(db, householdId).catch(() => null);
  const keyOf = new Map((saved?.contacts ?? []).map((c) => [c.id, c.whatsappKey]));
  const out: StoredAlertContact[] = [];
  for (const [i, r] of typed.entries()) {
    const n = `Person ${i + 1}`;
    const name = (r.name ?? '').trim().slice(0, 80);
    if (!name) return { ok: false, message: `Not saved: ${n} needs a name.` };
    const email = (r.email ?? '').trim().toLowerCase();
    if (email && !isEmail(email))
      return { ok: false, message: `Not saved: the e-mail of ${name} is not an e-mail address.` };
    const phone = normalisePhone(r.phone ?? '');
    if ((r.phone ?? '').trim() && !phone)
      return {
        ok: false,
        message: `Not saved: write the WhatsApp number of ${name} with its country code, e.g. +65 9123 4567.`,
      };
    if (!email && !phone)
      return {
        ok: false,
        message: `Not saved: ${name} needs an e-mail address or a WhatsApp number.`,
      };
    let key = '';
    if (r.key && 'set' in r.key) {
      key = String(r.key.set ?? '').trim();
      if (!isWhatsAppKey(key))
        return {
          ok: false,
          message: `Not saved: the WhatsApp key of ${name} should be the letters and digits CallMeBot sent.`,
        };
    } else if (r.key && 'keep' in r.key && r.id) key = keyOf.get(r.id) ?? '';
    out.push({
      id: (r.id && /^[\w-]{1,40}$/.test(r.id) ? r.id : '') || crypto.randomUUID().slice(0, 8),
      name,
      email,
      phone,
      whatsappKey: phone ? key : '',
    });
  }
  const { error } = await supabase.from('emergency_access').upsert(
    {
      household_id: householdId,
      inactive_days: v.alertDays,
      warn_days: v.warnDays,
      warn_every_days: v.warnEveryDays,
      reminders: v.reminders,
      remind_every_days: v.remindEveryDays,
      alert_contacts: out,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'household_id' },
  );
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/settings');
  revalidatePath('/emergency');
  return {
    ok: true,
    message:
      out.length === 0
        ? 'Saved. With nobody on the list, the alert is off.'
        : 'Saved. WhatsApp keys are stored on the server and are not shown again.',
  };
}

export interface AlertTestResult extends FormResult {
  /** what the first person would receive, marked TEST, shown under the button */
  preview: { subject: string; text: string } | null;
}

/** "Send a test": the first person's message, marked TEST, to the signed-in member only. Never to anyone on the list. */
export async function sendInactivityTest(): Promise<AlertTestResult> {
  const { supabase, householdId, email } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.', preview: null };
  const db = supabase as unknown as SupabaseClient;
  if (!(await inactivityReady(db))) return { ok: false, message: NOT_READY, preview: null };
  const row = await loadInactivityRow(db, householdId).catch(() => null);
  const facts = await loadAlertFacts(db, householdId);
  const m = familyAlert(
    {
      ...facts,
      appUrl: await siteUrl(),
      mode: row?.mode ?? 'always',
      released: row?.released ?? false,
      daysAbsent: row?.inactiveDays ?? 30,
    },
    { test: true, recipientName: row?.contacts[0]?.name ?? 'Ragini', confirmToken: 'TEST' },
  );
  const preview = { subject: m.subject, text: m.text };
  if (!resetMailer())
    return {
      ok: false,
      message:
        'The site cannot send e-mail: its Gmail settings (SMTP_USER, SMTP_APP_PASSWORD) are only in GitHub for the daily job. Below is exactly what would be sent.',
      preview,
    };
  if (!email) return { ok: false, message: 'Your login has no e-mail address.', preview };
  try {
    await sendSiteMail(email, { subject: m.subject, text: m.text, html: m.html });
  } catch {
    return { ok: false, message: 'The test could not be sent. Below is what it says.', preview };
  }
  return {
    ok: true,
    message: 'Sent to you only, marked TEST. Nobody on the list received anything.',
    preview,
  };
}
