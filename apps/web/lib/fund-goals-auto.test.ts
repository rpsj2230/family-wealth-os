import { describe, expect, it } from 'vitest';
import { goalTotals, resyncGoalSips, sipFromShare, type GoalShareDraft } from './fund-goals';

const row = (
  value: string,
  sip: string,
  method: 'percent' | 'amount' = 'percent',
): GoalShareDraft => ({
  goalId: 'g',
  method,
  value,
  sip,
});

describe('goal shares in the fund editor', () => {
  it('fills in a goal’s part of the SIP from its percentage', () => {
    expect(sipFromShare(75_000, '43')).toBe(32_250);
    expect(sipFromShare(75_000, '4')).toBe(3_000);
    expect(sipFromShare(null, '43')).toBeNull();
    expect(sipFromShare(75_000, 'abc')).toBeNull();
  });

  it('adds the rows up for the line under them', () => {
    expect(
      goalTotals([row('43', '32250'), row('34', '25500'), row('16', '12000'), row('4', '3000')]),
    ).toEqual({ pct: 97, amount: 0, sip: 72_750 });
    expect(goalTotals([row('60', ''), row('50', '')]).pct).toBe(110);
  });

  it('moves every percentage goal’s SIP with the fund’s SIP, and leaves a rupee goal’s as typed', () => {
    const rows = [
      row('40', '30000'),
      row('20', '9999'),
      row('10', ''),
      row('50000', '5000', 'amount'),
    ];
    expect(resyncGoalSips(rows, 75_000, 1_00_000).map((r) => r.sip)).toEqual([
      '40000',
      '20000',
      '10000',
      '5000',
    ]);
  });
});

describe('a fund opened with goals saved before', () => {
  it('shows a percentage goal’s SIP as its share of the SIP, and opening it changes nothing', async () => {
    const { goalDrafts, checkGoalShares, sameShares } = await import('./fund-goals');
    const saved = [
      { goalId: 'a', method: 'percent' as const, value: 43, sip: null },
      { goalId: 'b', method: 'percent' as const, value: 57, sip: null },
    ];
    const drafts = goalDrafts(saved, 75_000);
    expect(drafts.map((d) => d.sip)).toEqual(['32250', '42750']);
    const again = checkGoalShares(drafts, {
      value: 10_00_000,
      sipMonthly: 75_000,
      sipStopped: false,
    });
    expect(again.problems).toEqual([]);
    expect(sameShares(again.shares, saved)).toBe(true);
  });
});
