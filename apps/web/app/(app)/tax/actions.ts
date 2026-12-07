'use server';

import { revalidatePath } from 'next/cache';
import { loadContext } from '@/lib/data';

const STATUS = ['planned', 'withheld', 'claimed', 'received'] as const;
const amount = (f: FormData, k: string): number | null => {
  const v = String(f.get(k) ?? '').replace(/[₹,\s]/g, '');
  return /^\d+(\.\d+)?$/.test(v) ? Number(v) : null;
};

/** Moves a refund record along: tax withheld at the sale, claimed in the return, received in the bank. */
export async function updateRefund(f: FormData): Promise<void> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return;
  const id = String(f.get('id') ?? '');
  const status = STATUS.find((s) => s === f.get('status'));
  if (!/^[0-9a-f-]{36}$/.test(id) || !status) return;
  await supabase
    .from('tds_refunds')
    .update({
      status,
      actual_gain: amount(f, 'actualGain'),
      actual_tds: amount(f, 'actualTds'),
      refund_received: amount(f, 'refundReceived'),
      notes:
        String(f.get('notes') ?? '')
          .trim()
          .slice(0, 300) || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('household_id', householdId);
  revalidatePath('/tax');
}

const money = (f: FormData, k: string): number | null | 'bad' => {
  const v = String(f.get(k) ?? '').replace(/[₹,\s]/g, '');
  if (v === '') return null;
  return /^\d+(\.\d+)?$/.test(v) ? Number(v) : 'bad';
};

/**
 * One person's tax details for one financial year (non-resident or resident, the treaty used, regime, other income, deductions,
 * tax already paid, losses brought forward).
 * They live in the household's settings, beside the other numbers, and change that person's figures only.
 */
export async function savePersonTax(
  _p: { ok: boolean; message: string } | null,
  f: FormData,
): Promise<{ ok: boolean; message: string }> {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return { ok: false, message: 'Create your household first.' };
  const fy = String(f.get('fy') ?? '');
  const owner = String(f.get('owner') ?? '');
  if (!/^\d{4}-\d{2}$/.test(fy) || !/^[0-9a-f-]{36}$/.test(owner))
    return { ok: false, message: 'That could not be saved.' };
  const known = await supabase.from('owners').select('id').eq('id', owner).maybeSingle();
  if (!known.data) return { ok: false, message: 'That person is not in this household.' };
  const names = ['otherIncome', 'deductions', 'advancePaid', 'tdsActual', 'carryStcl', 'carryLtcl'];
  const v: Record<string, number | null> = {};
  for (const n of names) {
    const x = money(f, n);
    if (x === 'bad') return { ok: false, message: 'Amounts are plain numbers, zero or more.' };
    v[n] = x;
  }
  const residency = f.get('residency');
  const treaty = String(f.get('treaty') ?? '');
  const entry = {
    // the yearly answer: a non-resident or a resident; left out of the form = not answered
    residency: residency === 'nri' || residency === 'resident' ? residency : null,
    treaty: /^[A-Z]{2}$/.test(treaty) ? treaty : '',
    treatyTds: f.get('treatyTds') === 'on',
    treatyGains: f.get('treatyGains') === 'on',
    regime: f.get('regime') === 'old' ? 'old' : 'new',
    otherIncome: v.otherIncome ?? 0,
    deductions: v.deductions ?? 0,
    advancePaid: v.advancePaid ?? 0,
    tdsActual: v.tdsActual,
    carryStcl: v.carryStcl ?? 0,
    carryLtcl: v.carryLtcl ?? 0,
  };
  const read = await supabase.from('household_config').select('config').maybeSingle();
  const prior = (read.data as { config?: unknown } | null)?.config ?? null;
  const base =
    prior && typeof prior === 'object' && !Array.isArray(prior)
      ? { ...(prior as Record<string, unknown>) }
      : {};
  const itx =
    base.incomeTax && typeof base.incomeTax === 'object' && !Array.isArray(base.incomeTax)
      ? { ...(base.incomeTax as Record<string, unknown>) }
      : {};
  const people =
    itx.people && typeof itx.people === 'object' && !Array.isArray(itx.people)
      ? { ...(itx.people as Record<string, unknown>) }
      : {};
  people[`${fy}:${owner}`] = entry;
  base.incomeTax = { ...itx, people };
  const { error } = await supabase
    .from('household_config')
    .upsert({ household_id: householdId, config: base, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: 'That could not be saved.' };
  revalidatePath('/tax');
  return { ok: true, message: 'Saved. The figures above use these details now.' };
}
