'use server';

import { demoLookupFund, demoTxnNav } from '@/lib/demo-lookup';
import type { LookupInput } from '@/lib/fund-lookup';
import { demoSearch } from '@/lib/demo-match';

/** What every form on a public sample page runs: it says that nothing is saved. */
export async function sampleSave(): Promise<{ ok: boolean; message: string }> {
  return { ok: true, message: 'This is a sample: nothing is saved.' };
}

/** The sample's "Approve all certain matches": nothing is saved and no prices are fetched. */
export async function sampleApproveCertain(): Promise<{
  ok: boolean;
  message: string;
  codes: string[];
}> {
  return { ok: true, message: 'This is a sample: nothing is saved.', codes: [] };
}

/** The sample's search box: the best schemes of an invented list. */
export async function sampleSearch(query: string) {
  return demoSearch(String(query ?? ''));
}

export async function sampleFinish(): Promise<void> {}

/** The sample's lookup of a fund being added: an invented official list and invented prices; nothing is saved. */
export async function sampleLookup(v: Omit<LookupInput, 'today'>) {
  if (typeof v?.name !== 'string') return null;
  return demoLookupFund({ ...v, name: v.name.slice(0, 120) });
}

/** The sample's official price of a day for a transaction. */
export async function sampleNavOn(assetId: string, date: string) {
  return demoTxnNav(String(assetId ?? ''), String(date ?? ''));
}
