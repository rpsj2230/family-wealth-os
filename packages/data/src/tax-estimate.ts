import {
  buildTaxEstimate,
  effectiveRules,
  fyBounds,
  fyRange,
  interestSchedule,
  personTaxFor,
  savingsInterestByAccount,
  type AppConfig,
  type TaxEstimate,
  type TaxEstimateInput,
  type TaxInterestInput,
  type TaxPersonInput,
  type TaxRuleSet,
} from '@fwos/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadFdsForFiling } from './filing';
import { loadRealisedGains } from './gains';
import { positionFor } from './statement-rebuild';
import type { LoadedPortfolio } from './index';

/**
 * Everything the "Tax so far" view needs for one financial year: the people, their fund sales matched to purchases, and the
 * interest each deposit and savings account earned up to today and will have earned by 31 March. Reads only; the figures come
 * from the same functions the filing papers and the interest check use.
 */
export async function loadTaxEstimate(
  db: SupabaseClient,
  args: {
    loaded: LoadedPortfolio;
    config: AppConfig;
    rules: TaxRuleSet[];
    fy: string;
    harvest?: TaxEstimateInput['harvest'];
    householdId?: string;
  },
): Promise<{ estimate: TaxEstimate; input: TaxEstimateInput }> {
  const { loaded, config, fy } = args;
  const today = loaded.today.toISOString().slice(0, 10);
  const { start, end } = fyBounds(fy);
  const cutoff = today < end ? today : end;
  const owners = db
    .from('owners')
    .select('id, display_name, dob, is_minor, guardian_id, tax_residency, plan_role')
    .order('created_at');
  const [ownerRead, gains, filing] = await Promise.all([
    args.householdId ? owners.eq('household_id', args.householdId) : owners,
    loadRealisedGains(db, fy, args.householdId),
    loadFdsForFiling(db, args.householdId),
  ]);
  const people: TaxPersonInput[] = (
    (ownerRead.data ?? []) as unknown as {
      id: string;
      display_name: string;
      dob: string | null;
      is_minor: boolean | null;
      guardian_id: string | null;
      tax_residency: string | null;
      plan_role: string | null;
    }[]
  ).map((o) => ({
    id: o.id,
    name: o.display_name,
    dob: o.dob,
    isMinor: !!o.is_minor,
    guardianId: o.guardian_id,
    residency: o.tax_residency,
    role: o.plan_role,
  }));

  // deposits: each holder's share, up to today and for the whole year
  const soFar = interestSchedule(filing.fds, fy, today, null);
  const whole = interestSchedule(filing.fds, fy, end, null);
  const soFarOf = new Map(
    Object.values(soFar.byOwner).flatMap((o) => o.lines.map((l) => [l.fdId, l.interest] as const)),
  );
  const fdOf = new Map(filing.fds.map((f) => [f.id, f]));
  const interest: TaxInterestInput[] = Object.values(whole.byOwner).flatMap((o) =>
    o.lines.map((l) => ({
      ownerId: l.ownerId,
      kind: 'deposit' as const,
      bank: l.bank,
      label: l.nickname,
      accountKind: fdOf.get(l.fdId)?.accountKind ?? (l.kind === 'unknown' ? null : l.kind),
      soFar: soFarOf.get(l.fdId) ?? 0,
      year: l.interest,
    })),
  );

  // savings accounts: the interest the balances earned at each account's rate, a joint account shared equally like a joint deposit
  const position = positionFor(loaded, config, true);
  const nextDay = (iso: string) =>
    new Date(new Date(`${iso}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
  const savSoFar = savingsInterestByAccount(position, start, nextDay(cutoff));
  const savYear = savingsInterestByAccount(position, start, fyRange(fy).to);
  const adults = people.filter((p) => p.role === 'primary' || p.role === 'spouse').map((p) => p.id);
  for (const a of loaded.assetRows) {
    if (a.type !== 'bank_account' || a.currency !== 'INR') continue;
    const y = savYear[a.id] ?? 0;
    const s = savSoFar[a.id] ?? 0;
    if (!(y > 0 || s > 0)) continue;
    const holders = a.is_joint
      ? [...new Set([a.owner_id, ...adults])]
          .filter((id) => id === a.owner_id || adults.includes(id))
          .slice(0, 2)
      : [a.owner_id];
    for (const holder of holders)
      interest.push({
        ownerId: holder,
        kind: 'savings',
        bank: a.institution_id
          ? (loaded.institutionName?.get(a.institution_id) ?? 'Unknown bank')
          : 'Unknown bank',
        label: a.nickname,
        accountKind: a.account_kind,
        soFar: s / holders.length,
        year: y / holders.length,
      });
  }

  const rule = effectiveRules(cutoff, args.rules)?.rules ?? null;
  const input: TaxEstimateInput = {
    fy,
    today,
    rule,
    people,
    sales: gains.rows.map((r) => ({
      ownerId: r.ownerId,
      fund: r.fund,
      category: r.category ?? null,
      isin: r.isin,
      soldOn: r.soldOn,
      acquiredOn: r.acquiredOn,
      units: r.units,
      proceeds: r.proceeds,
      cost: r.cost,
      fmv2018: r.fmv2018 ?? null,
    })),
    interest,
    settings: (ownerId) =>
      personTaxFor(config.incomeTax.people, fy, ownerId, config.refunds.otherIncome),
    treaties: config.incomeTax.treaties,
    tdsRates: {
      nriInterest: config.rates.nroTaxRate,
      nriStcg: config.incomeTax.nriStcgTds,
      nriLtcg: config.incomeTax.nriLtcgTds,
      nriOtherGains: config.incomeTax.nriOtherGainsTds,
      residentInterest: config.incomeTax.residentInterestTds,
      residentInterestFloor: config.incomeTax.residentInterestTdsFloor,
    },
    advanceFloor: config.incomeTax.advanceTaxFloor,
    harvest: args.harvest ?? {},
  };
  return { estimate: buildTaxEstimate(input), input };
}
