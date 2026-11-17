/**
 * A short-lived check, logged by the mail job: the Performance tab's period returns and rupee gains worked out the old way (each
 * fund counted only from its first valued day) and the new way (from the day money first went in), with counts of the funds where
 * the two differ. Totals and counts only: no fund names, no person, no per-fund amount. To be removed once the figures are confirmed.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildIndex,
  chainPeriods,
  combineSeries,
  fromFirstFlow,
  returnProfile,
  type PerfPeriod,
} from '@fwos/core';
import { householdClient } from '@fwos/data';
import { perfFundIn } from '../fund-holdings';
import { investPerformance, profileConfig } from '../invest-perf';
import { loadInvestmentView } from '../investments';
import { loadPortfolio } from '../portfolio-data';

const lakh = (n: number) => `${(n / 1e5).toFixed(2)} L`;
const pct = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${(n * 100).toFixed(1)}%`);
const KEYS = ['1w', '1m', '3m', 'ytd', 'fy', '1y'] as const;

export async function logPerfCheck(db: SupabaseClient, log: (l: string) => void): Promise<void> {
  const hh = await db.from('households').select('id');
  if (hh.error || hh.data?.length !== 1) return;
  const client = householdClient(db, hh.data[0]!.id as string);
  const loaded = await loadPortfolio(client as never);
  const view = await loadInvestmentView(client as never, loaded);
  const funds = view.groups.flatMap((g) => g.funds).map(perfFundIn);
  const today = view.today;
  const cfg = profileConfig(view.config);

  const sumGain = (periods: PerfPeriod[], from: string, to: string) =>
    periods
      .filter((p) => p.from >= from && p.to <= to)
      .reduce((a, p) => ({ gain: a.gain + p.gain, flow: a.flow + p.flow }), { gain: 0, flow: 0 });
  const report = (label: string, periods: PerfPeriod[]) => {
    const prof = returnProfile(buildIndex(periods), today, cfg);
    const parts = KEYS.map((k) => {
      const r = prof.trailing.find((t) => t.def.key === k)?.r;
      if (!r) return `${k} –`;
      const g = sumGain(periods, r.from, r.to);
      return `${k} ${pct(r.absolute)} earned ${lakh(g.gain)}, money in ${lakh(g.flow)}`;
    });
    log(`perf check (${label}): ${parts.join(' | ')}`);
  };

  const old = chainPeriods(
    combineSeries(funds.map((f) => f.perf)).map((p) => ({ date: p.date, value: p.value })),
    funds.flatMap((f) => f.flows),
  );
  report('old', old);
  const now = investPerformance(view);
  report('new', now.periods);

  // the funds where the two ways differ, counted
  let late = 0;
  let lateMoney = 0;
  let unvalued = 0;
  let unvaluedMoney = 0;
  let stale = 0;
  for (const f of funds) {
    const first = f.perf[0]?.date;
    const net = f.flows.reduce((a, x) => a + x.amount, 0);
    if (!first) {
      if (f.flows.length) {
        unvalued += 1;
        unvaluedMoney += net;
      }
      continue;
    }
    const before = f.flows.filter((x) => x.date < first).reduce((a, x) => a + x.amount, 0);
    if (Math.abs(before) >= 1) {
      late += 1;
      lateMoney += before;
    }
    if ((f.perf.at(-1)?.date ?? today) < today) stale += 1;
  }
  log(
    `perf check: ${funds.length} funds; ${late} valued only after money went in (${lakh(lateMoney)} of money in before their first value); ${unvalued} never valued (${lakh(unvaluedMoney)}); ${stale} not valued today; padded series ${funds.filter((f) => fromFirstFlow(f).length !== f.perf.length).length}`,
  );
}
