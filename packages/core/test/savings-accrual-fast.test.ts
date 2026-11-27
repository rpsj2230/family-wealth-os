import { describe, expect, it } from 'vitest';
import { addDaysIso } from '../src/harvest-lots';
import {
  isCreditDay,
  savingsOn,
  stepOn,
  yearlyRateOn,
  type CreditEvery,
  type RateStep,
  type SavingsState,
  type SavingsTerms,
  type SavingsTxn,
} from '../src/savings-accrual';

/** savingsOn as it was written first, day by day in date text: the faster one must give exactly the same figures. */
function reference(
  baseline: { date: string; amount: number },
  txns: SavingsTxn[],
  terms: SavingsTerms,
  on: string,
): SavingsState {
  const moves = txns
    .filter((t) => t.date > baseline.date && t.date < on)
    .sort((a, b) => a.date.localeCompare(b.date));
  let balance = baseline.amount;
  let accrued = 0;
  let credited = 0;
  let moved = 0;
  let days = 0;
  let rate = 0;
  let source: RateStep['source'] | null = null;
  let k = 0;
  const net = 1 - Math.min(Math.max(terms.tds, 0), 0.99);
  for (let d = baseline.date; d < on; d = addDaysIso(d, 1)) {
    while (k < moves.length && moves[k]!.date <= d) {
      balance += moves[k]!.amount;
      moved += moves[k]!.amount;
      k++;
    }
    const step = stepOn(terms.schedule, d);
    rate = step ? yearlyRateOn(Math.max(0, balance), step) : 0;
    source = step?.source ?? null;
    accrued += (Math.max(0, balance) * rate * net) / 365;
    days++;
    if (isCreditDay(d, terms.credit)) {
      balance += accrued;
      credited += accrued;
      accrued = 0;
    }
  }
  while (k < moves.length) {
    balance += moves[k]!.amount;
    moved += moves[k]!.amount;
    k++;
  }
  if (days === 0) {
    const step = stepOn(terms.schedule, on);
    rate = step ? yearlyRateOn(Math.max(0, balance), step) : 0;
    source = step?.source ?? null;
  }
  return {
    value: balance + accrued,
    balance,
    accrued,
    credited,
    interest: credited + accrued,
    moved,
    days,
    rate,
    source,
  };
}

/** a small fixed-seed random source, so a failure can be run again */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const EVERY: CreditEvery[] = ['monthly', 'quarterly', 'half_yearly', 'yearly'];

describe('savingsOn (day counting by numbers)', () => {
  it('gives exactly the figures of the day-by-day reference, over leap years, slabs, rate changes, credits and movements', () => {
    const r = rng(20261103);
    const base0 = Date.parse('2015-12-20T00:00:00Z');
    for (let n = 0; n < 1500; n++) {
      const start = base0 + Math.floor(r() * 3200) * 86_400_000;
      const baseline = { date: iso(start), amount: Math.round(r() * 2_000_000) - 50_000 };
      const on = iso(start + Math.floor(r() * 900) * 86_400_000);
      const steps: RateStep[] = [];
      const nSteps = Math.floor(r() * 4);
      for (let k = 0; k < nSteps; k++)
        steps.push({
          // some before the baseline, some inside, some on the same day (the later one wins)
          from:
            k === 2 && steps[1]
              ? steps[1].from
              : iso(start + Math.floor((r() - 0.3) * 800) * 86_400_000),
          slabs:
            r() < 0.5
              ? [{ upTo: null, rate: r() * 0.08 }]
              : [
                  { upTo: 500_000, rate: r() * 0.05 },
                  { upTo: r() < 0.5 ? null : 1_000_000, rate: r() * 0.08 },
                ],
          method: r() < 0.5 ? 'whole' : 'incremental',
          source: 'rates_list',
        });
      const txns: SavingsTxn[] = [];
      const nTx = Math.floor(r() * 8);
      for (let k = 0; k < nTx; k++)
        txns.push({
          date: iso(start + Math.floor((r() - 0.1) * 950) * 86_400_000),
          amount: Math.round((r() - 0.45) * 300_000),
        });
      const terms: SavingsTerms = {
        schedule: steps,
        tds: r() < 0.5 ? 0 : r() * 0.3,
        credit: EVERY[Math.floor(r() * 4)]!,
      };
      expect(savingsOn(baseline, txns, terms, on)).toEqual(reference(baseline, txns, terms, on));
    }
  });

  it('reads a schedule again when a step was added to it after the first read', () => {
    const schedule: RateStep[] = [
      {
        from: '2020-01-01',
        slabs: [{ upTo: null, rate: 0.03 }],
        method: 'whole',
        source: 'account',
      },
    ];
    const terms: SavingsTerms = { schedule, tds: 0, credit: 'quarterly' };
    const b = { date: '2021-01-01', amount: 100_000 };
    savingsOn(b, [], terms, '2021-12-31');
    schedule.push({
      from: '2021-06-01',
      slabs: [{ upTo: null, rate: 0.06 }],
      method: 'whole',
      source: 'account',
    });
    expect(savingsOn(b, [], terms, '2021-12-31')).toEqual(reference(b, [], terms, '2021-12-31'));
  });
});
