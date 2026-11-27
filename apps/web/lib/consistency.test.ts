/**
 * Acceptance test 14 (global consistency): the same records give the same figures everywhere. One sample household is valued once and
 * every surface that shows a figure is checked against the central engine: Home's net worth, the capital ledger and the movement panel,
 * the four kind cards, the fund views, the deposits and cash pages' overviews, and the daily e-mail.
 */
import { describe, expect, it } from 'vitest';
import { bankGrowth, bankPosition, fundsEarnedThisFy, positionAsOf } from '@fwos/core';
import { demoDigestInput } from './demo-digest';
import { demoHomeInput } from './demo-home';
import { buildHome } from './home';

describe('global consistency (acceptance test 14)', () => {
  const input = demoHomeInput('1Y');
  const home = buildHome(input);
  const engine = positionAsOf(input.position, input.today);
  const c = home.capital;

  it('net worth is one number: the portfolio, the engine’s day, the ledger and the movement since the start', () => {
    expect(home.total).toBeCloseTo(input.portfolio.netWorth.total, 2);
    expect(engine.total).toBeCloseTo(home.total, 0);
    expect(c.totals.netWorth).toBeCloseTo(home.total, 0);
    expect(c.totals.ownMoney + c.totals.profit).toBeCloseTo(c.totals.netWorth, 4);
  });

  it('the four kind cards add up to net worth, and the funds card is the fund views’ estimated value', () => {
    expect(home.classes.reduce((a, k) => a + k.current, 0)).toBeCloseTo(home.total, 2);
    const funds = home.classes.find((k) => k.key === 'funds')!;
    expect(c.funds.estimated).toBeCloseTo(funds.current, 0);
    expect(c.funds.estimated).toBeCloseTo(engine.byClass.funds, 0);
  });

  it('the deposits card is the engine’s deposits, maturity proceeds awaiting confirmation included once', () => {
    const fd = home.classes.find((k) => k.key === 'fd')!;
    expect(fd.current).toBeCloseTo(engine.byClass.fd, 0);
  });

  it('every period of the movement panel adds up: start + outside money + not explained + earned = end', () => {
    for (const key of ['month', '3m', '6m', 'fy', '12m', 'all'] as const) {
      const m = buildHome({ ...input, movement: { key } }).capital.movement;
      const f = m.figures!;
      expect(
        f.start + f.confirmedExternal + f.salary + f.unexplained + f.corrections + f.earnings.total,
      ).toBeCloseTo(f.end, 2);
    }
  });

  it('the daily e-mail carries Home’s net worth and kind cards', () => {
    const d = demoDigestInput();
    expect(d.wealth!.total).toBeCloseTo(home.total, 2);
    for (const k of d.wealth!.classes) {
      const h = home.classes.find((x) => x.label === k.label);
      if (h) expect(k.current).toBeCloseTo(h.current, 2);
    }
  });

  // Earned this FY and Saved this FY are one pair of numbers on every page: Home, Earned and saved, Accounts and Deposits (interest),
  // Investments (funds) and the daily e-mail. Earned is what the money made; Saved is salary saved and other money in, less out.
  it('Earned this FY is the same on Home, Earned and saved, Investments, Accounts and Deposits', () => {
    const ef = home.extras.earnedFy!;
    const fy = c.years[0]!;
    expect(fy.earned).toBeCloseTo(ef.total, 2);
    expect(ef.deposits + ef.funds + ef.savings + ef.other).toBeCloseTo(ef.total, 2);
    // Investments: the funds' part
    expect(fundsEarnedThisFy(input.position, null)).toBeCloseTo(ef.funds, 0);
    // Accounts and Deposits: the interest on deposits and savings, worked out on the bank holdings alone
    const g = bankGrowth({
      position: bankPosition(input.position),
      moves: input.moves ?? [],
      deposits: [],
      fdNow: 0,
      cashNow: 0,
    });
    expect(g.interestFy!.deposits).toBeCloseTo(ef.deposits, 0);
    expect(g.interestFy!.savings).toBeCloseTo(ef.savings, 0);
  });

  it('Saved this FY is the same on Home and Earned and saved, and Earned + Saved is what net worth added', () => {
    const sf = home.extras.savedFy!;
    const fy = c.years[0]!;
    expect(fy.saved).toBeCloseTo(sf.total, 2);
    expect(fy.salary).toBeCloseTo(sf.salary, 2);
    expect(fy.earned + fy.saved).toBeCloseTo(fy.end - fy.start, 2);
  });

  it('the daily e-mail carries Home’s Earned this FY and Saved this FY', () => {
    const d = demoDigestInput();
    expect(d.family!.earnedFy!.amount).toBeCloseTo(home.extras.earnedFy!.total, 2);
    expect(d.family!.savedFy!.amount).toBeCloseTo(home.extras.savedFy!.total, 2);
  });
});
