import { DEFAULT_CONFIG, type Classified } from '@fwos/core';
import { describe, expect, it } from 'vitest';
import { bankSaleNeeds, loadBankSaleState, syncBankFundSales } from '../src/fund-bank-sale';
import type { LoadedPortfolio } from '../src/index';
import { fakeDb } from './fake-db';

const HH = 'hh-1';
const TODAY = '2026-11-20';

/** prices every weekday in October and November 2026 */
const navs = (code: string, nav: number) => {
  const out: Record<string, unknown>[] = [];
  for (
    let t = Date.parse('2026-10-01T00:00:00Z');
    t <= Date.parse('2026-11-19T00:00:00Z');
    t += 86_400_000
  ) {
    const d = new Date(t);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    out.push({ amfi_code: code, nav_date: d.toISOString().slice(0, 10), nav });
  }
  return out;
};

const loaded = {
  assetRows: [
    { id: 'acct', type: 'bank_account', owner_id: 'p1', nickname: 'Savings', status: 'active' },
    {
      id: 'fund-hdfc',
      type: 'mutual_fund',
      owner_id: 'p1',
      nickname: 'Mid cap',
      status: 'active',
      amfi_code: '111',
    },
    {
      id: 'fund-axis',
      type: 'mutual_fund',
      owner_id: 'p1',
      nickname: 'Large cap',
      status: 'active',
      amfi_code: '222',
    },
  ],
  ownerName: new Map([['p1', 'Parent']]),
} as unknown as LoadedPortfolio;

const seed = () => ({
  mf_transactions: [
    // the column check reads one row; the estimate already made from a line now gone
    {
      id: 't-old',
      household_id: HH,
      asset_id: 'fund-axis',
      txn_on: '2026-11-03',
      units: -10,
      source: 'bank',
      source_ref: 'bank:gone-line',
      superseded_on: null,
      cost_out: 900,
    },
    // an estimate on a fund a statement has since covered
    {
      id: 't-covered',
      household_id: HH,
      asset_id: 'fund-hdfc',
      txn_on: '2026-10-20',
      units: -5,
      source: 'bank',
      source_ref: 'bank:covered-line',
      superseded_on: null,
      cost_out: 400,
    },
  ],
  mf_positions: [
    {
      asset_id: 'fund-hdfc',
      household_id: HH,
      fund_name: 'HDFC Mid Cap Opportunities Fund',
      units: 1000,
      units_as_of: '2026-10-31',
      cas_as_of: '2026-10-31',
      cas_detail_to: '2026-10-31',
      provenance: 'cas',
    },
    {
      asset_id: 'fund-axis',
      household_id: HH,
      fund_name: 'Axis Large Cap Fund',
      units: 500,
      units_as_of: '2026-10-31',
      cas_as_of: '2026-10-31',
      cas_detail_to: '2026-10-31',
      provenance: 'cas',
    },
  ],
  mf_navs: [...navs('111', 100), ...navs('222', 50)],
});

const lines = [
  {
    id: 'covered-line',
    statement_id: 's',
    asset_id: 'acct',
    txn_on: '2026-10-22',
    amount: 500,
    balance: null,
    narration: 'HDFC MF',
    answer: null,
  },
  {
    id: 'credit-hdfc',
    statement_id: 's',
    asset_id: 'acct',
    txn_on: '2026-11-12',
    amount: 25_000,
    balance: null,
    narration: 'NEFT CR HDFC MUTUAL FUND REDEMPTION',
    answer: null,
  },
  {
    id: 'credit-bse',
    statement_id: 's',
    asset_id: 'acct',
    txn_on: '2026-11-16',
    amount: 5_000,
    balance: null,
    narration: 'NEFT CR BSE LIMITED',
    answer: null,
  },
];
const classified = lines.map((l): Classified => ({
  id: l.id,
  cls: 'fund_sell',
  counterpart: l.id === 'covered-line' ? 'fund-hdfc' : null,
  reason: '',
}));
const stored = { lines, statements: [], remittances: [], rules: [] };
const ctx = { loaded, config: DEFAULT_CONFIG, stored, classified, today: TODAY };

describe('fund sales seen in the bank (data)', () => {
  it('plans: the credit naming HDFC goes to that fund; the clearing-house credit both funds could pay is asked', async () => {
    const { db } = fakeDb(seed());
    const state = await loadBankSaleState(db, HH, ctx);
    expect(state!.plan.record).toHaveLength(1);
    expect(state!.plan.record[0]).toMatchObject({
      lineId: 'credit-hdfc',
      fundId: 'fund-hdfc',
      units: 250,
      all: false,
    });
    expect(state!.plan.ask.map((q) => q.lineId)).toEqual(['credit-bse']);
    const needs = bankSaleNeeds(state, loaded);
    expect(needs).toHaveLength(1);
    expect(needs[0]!.key).toBe('fund-sale:credit-bse');
    expect(needs[0]!.title).toMatch(
      /^Parent: ₹5,000 came in from a fund house on 16 Nov 2026\. 2 funds could have paid/,
    );
    expect(needs[0]!.title).toMatch(/Mid cap, Large cap/);
  });

  it('syncs: sets aside what a statement covers, undoes what lost its bank line, records the rest once', async () => {
    const { db, calls } = fakeDb(seed(), {
      supersede_fund_lines: (a) => (a.p_refs as string[]).length,
      undo_fund_bank_sale: () => ({ undone: true, unitsBack: true }),
      record_fund_bank_sale: () => ({ recorded: true }),
    });
    const r = await syncBankFundSales(db, HH, ctx);
    expect(r).toMatchObject({
      recorded: 1,
      setAside: 1,
      undone: 1,
      asked: 1,
      changed: true,
      errors: [],
    });
    const byName = (n: string) => calls.filter((c) => c.name === n).map((c) => c.args);
    expect(byName('supersede_fund_lines')).toEqual([
      expect.objectContaining({
        p_household: HH,
        p_asset: 'fund-hdfc',
        p_refs: ['bank:covered-line'],
        p_statement_on: '2026-10-31',
      }),
    ]);
    expect(byName('undo_fund_bank_sale')).toEqual([
      expect.objectContaining({ p_asset: 'fund-axis', p_ref: 'bank:gone-line' }),
    ]);
    expect(byName('record_fund_bank_sale')).toEqual([
      expect.objectContaining({
        p_household: HH,
        p_asset: 'fund-hdfc',
        p_date: '2026-11-09', // Thu 12 Nov less 3 working days (Settings > Liquidity)
        p_amount: 25_000,
        p_nav: 100,
        p_units: 250,
        p_all: false,
        p_ref: 'bank:credit-hdfc',
      }),
    ]);
  });

  it('never undoes anything when no bank line was read, and reports a refusal instead of failing', async () => {
    const { db, calls } = fakeDb(seed(), {
      supersede_fund_lines: () => 1,
      record_fund_bank_sale: () => ({ recorded: false, reason: 'already recorded' }),
    });
    const r = await syncBankFundSales(db, HH, {
      ...ctx,
      stored: { ...stored, lines: [] },
      classified: [],
    });
    expect(calls.some((c) => c.name === 'undo_fund_bank_sale')).toBe(false);
    expect(r.recorded).toBe(0);
    expect(r.errors).toEqual([]);
  });
});
