import { addDaysIso } from '@fwos/core';
import type { AmfiScheme } from '@fwos/ingest';
import { DEMO_SCHEMES } from './demo-match';
import { DEMO_TODAY } from './demo-funds';
import { lookupFund, txnNav, type LookupInput, type LookupIo, type NavPoint } from './fund-lookup';

/**
 * The public sample of the Add a fund and Add a transaction panels: the same lookups as the real ones, over an invented official list
 * (the sample's schemes and two invented index funds) and invented prices (a price each weekday, none on weekends, so "the last day
 * that had one" can be seen). Nothing real, nothing saved.
 */
const INDEX: AmfiScheme[] = [
  ['918030', 'Direct', 'INF999Z01D17'],
  ['918031', 'Regular', 'INF999Z01D25'],
].map(([code, plan, isin]) => ({
  code: code!,
  isinGrowth: isin!,
  isinReinvest: null,
  name: 'Sample Nifty Midcap Index Fund',
  plan: plan as 'Direct' | 'Regular',
  option: 'Growth' as const,
  nav: null,
  navDate: null,
  amc: 'Sample Mutual Fund',
  category: 'Open Ended Schemes(Other Scheme - Index Funds)',
}));
const SCHEMES = [...DEMO_SCHEMES, ...INDEX];

/** a price each weekday from 2025-01-01 to the sample's today, rising a little every day with a small wave */
function prices(code: string): NavPoint[] {
  const base = 20 + (Number(code) % 50);
  const out: NavPoint[] = [];
  let i = 0;
  for (let d = '2025-01-01'; d <= DEMO_TODAY; d = addDaysIso(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    out.push({ date: d, nav: Math.round((base + i * 0.04 + Math.sin(i / 7)) * 10_000) / 10_000 });
    i++;
  }
  return out;
}

const io: LookupIo = {
  haveList: async () => true,
  schemes: async () => SCHEMES,
  scheme: async (code) => SCHEMES.find((s) => s.code === code) ?? null,
  navs: async (code, from) => prices(code).filter((p) => p.date >= from),
};

export const demoLookupFund = (v: Omit<LookupInput, 'today'>) =>
  lookupFund(io, { ...v, today: DEMO_TODAY });

/** every sample fund is priced as the first sample scheme: the sample has no link from a fund to its scheme */
export const demoTxnNav = (_assetId: string, date: string) => txnNav(io, '918010', date);
