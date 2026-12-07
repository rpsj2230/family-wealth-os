/**
 * The income-tax numbers as the Settings forms show them: slabs as lines of text, rates in per cent. One place, so the real
 * Settings page and the sample one cannot drift apart. Pure.
 */
import { slabLines, surchargeLines, type AppConfig, type TaxRuleSet } from '@fwos/core';
import type { IncomeYearValues, TdsValues } from '@/app/(app)/settings/RuleForms';

const pc = (r: number) => Math.round(r * 1e4) / 100;

export function incomeYearValues(r: TaxRuleSet): IncomeYearValues | null {
  if (!r.income) return null;
  return {
    fy: r.fy,
    newSlabs: slabLines(r.income.new.slabs),
    oldSlabs: slabLines(r.income.old.slabs),
    newSurcharge: surchargeLines(r.income.new.surcharge),
    oldSurcharge: surchargeLines(r.income.old.surcharge),
    newRebateLimit: r.income.new.rebateLimit,
    newRebateMax: r.income.new.rebateMax,
    oldRebateLimit: r.income.old.rebateLimit,
    oldRebateMax: r.income.old.rebateMax,
    gainsSurchargeCap: pc(r.income.gainsSurchargeCap),
    otherLongMonths: r.income.otherLong.months,
    otherLongRate: pc(r.income.otherLong.rate),
  };
}

export function tdsValues(config: AppConfig): TdsValues {
  const itx = config.incomeTax;
  return {
    nriInterest: pc(config.rates.nroTaxRate),
    nriStcgTds: pc(itx.nriStcgTds),
    nriLtcgTds: pc(itx.nriLtcgTds),
    nriOtherGainsTds: pc(itx.nriOtherGainsTds),
    residentInterestTds: pc(itx.residentInterestTds),
    residentInterestTdsFloor: itx.residentInterestTdsFloor,
    advanceTaxFloor: itx.advanceTaxFloor,
    treaties: Object.entries(itx.treaties)
      .map(([code, t]) => ({ code, name: t.name, interestRate: pc(t.interestRate) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
