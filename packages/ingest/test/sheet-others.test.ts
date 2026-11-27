import { describe, expect, it } from 'vitest';
import { OTHERS_TITLE, planOtherHoldings, type OtherHolding } from '../src/sheet-others';
import { planSheetSync } from '../src/sheet-sync';
import { gridOf } from './harness';
import { appAssets, build, monthRows, OPTS } from './synthetic';

const HOLDINGS: OtherHolding[] = [
  {
    kind: 'Shares',
    name: 'Demat account',
    owner: 'Asha',
    value: 250_000,
    asOf: '2026-10-31',
    note: null,
  },
  {
    kind: 'Property',
    name: 'Flat in Pune',
    owner: 'Ravi',
    value: 8_500_000,
    asOf: '2026-04-01',
    note: 'Not counted in net worth (Settings)',
  },
  {
    kind: 'Pension / NPS',
    name: 'NPS Tier 1',
    owner: 'Asha',
    value: 600_000,
    asOf: '2026-10-31',
    note: null,
  },
];

const at = (writes: { ref: string; value: number | string }[], ref: string) =>
  writes.find((w) => w.ref === ref)?.value;

describe('other holdings at the bottom of the sheet', () => {
  it('adds the block three rows below everything, by kind, with a total, and nothing else', async () => {
    const grid = await gridOf(build({ 3: { B: 'HDFC', F: 100 }, 10: { B: 'Total', F: 100 } }));
    const p = planOtherHoldings(grid, HOLDINGS, { firstRow: 3, toFinal: (r) => r })!;
    expect(p.start).toBe(13);
    expect(at(p.writes, 'B13')).toBe(OTHERS_TITLE);
    expect(at(p.writes, 'B14')).toBe('Holding');
    // property first, then pension, then shares
    expect(at(p.writes, 'B15')).toBe('Flat in Pune');
    expect(at(p.writes, 'D15')).toBe('Property');
    expect(at(p.writes, 'E15')).toBe('1 Apr 2026');
    expect(at(p.writes, 'F15')).toBe(8_500_000);
    expect(at(p.writes, 'N15')).toBe('Not counted in net worth (Settings)');
    expect(at(p.writes, 'B16')).toBe('NPS Tier 1');
    expect(at(p.writes, 'B17')).toBe('Demat account');
    expect(at(p.writes, 'B18')).toBe('Total');
    expect(at(p.writes, 'F18')).toBe(9_350_000);
    expect(p.writes.every((w) => Number(/\d+$/.exec(w.ref)![0]) >= 13)).toBe(true);
    expect(p.rows.filter((r) => r.status === 'added').map((r) => r.label)).toEqual([
      'Title',
      'Headings',
      'Flat in Pune',
      'NPS Tier 1',
      'Demat account',
      'Total',
    ]);
  });

  it('finds its block again, writes only what changed, and empties rows it no longer needs', async () => {
    const rows: Record<number, Record<string, string | number>> = {
      3: { B: 'HDFC', F: 100 },
      20: { B: OTHERS_TITLE },
      21: { B: 'Holding', C: 'Whose', D: 'Kind', E: 'As of', F: 'Amount (₹)', N: 'Notes' },
      22: {
        B: 'Flat in Pune',
        C: 'Ravi',
        D: 'Property',
        E: '1 Apr 2026',
        F: 8_500_000,
        N: 'Not counted in net worth (Settings)',
      },
      23: { B: 'NPS Tier 1', C: 'Asha', D: 'Pension / NPS', E: '30 Sep 2026', F: 580_000 },
      24: { B: 'Old gold', C: 'Asha', D: 'Other', E: '1 Jan 2026', F: 50_000 },
      25: { B: 'Demat account', C: 'Asha', D: 'Shares', E: '31 Oct 2026', F: 250_000 },
      26: { B: 'Total', F: 9_380_000 },
    };
    const grid = await gridOf(build(rows));
    const p = planOtherHoldings(grid, HOLDINGS, { firstRow: 3, toFinal: (r) => r })!;
    expect(p.found).toBe(true);
    expect(p.start).toBe(20);
    // the flat is unchanged; NPS has a new value and date; the rest move up a row; the old total row is emptied
    expect(p.writes.some((w) => w.ref.endsWith('22'))).toBe(false);
    expect(at(p.writes, 'F23')).toBe(600_000);
    expect(at(p.writes, 'E23')).toBe('31 Oct 2026');
    expect(at(p.writes, 'B24')).toBe('Demat account');
    expect(at(p.writes, 'B25')).toBe('Total');
    expect(at(p.writes, 'F25')).toBe(9_350_000);
    expect(at(p.writes, 'B26')).toBe('');
    expect(at(p.writes, 'F26')).toBe('');
    expect(p.rows.find((r) => r.row === 26)?.status).toBe('cleared');

    // a second run over the result changes nothing
    for (const w of p.writes) {
      const r = Number(/\d+$/.exec(w.ref)![0]);
      const c = w.ref.replace(/\d+$/, '');
      rows[r] = { ...(rows[r] ?? {}), [c]: w.value };
    }
    const again = planOtherHoldings(await gridOf(build(rows)), HOLDINGS, {
      firstRow: 3,
      toFinal: (r) => r,
    })!;
    expect(again.writes).toEqual([]);
  });

  it('is part of the sync plan, below the register even when lines are added to it', async () => {
    const grid = await gridOf(monthRows());
    const plan = planSheetSync(grid, appAssets(), { ...OPTS, others: HOLDINGS });
    expect(plan.others).not.toBeNull();
    expect(plan.others!.start).toBeGreaterThan(plan.registerEnd);
    expect(plan.others!.lines).toBe(3);
    expect(plan.writes.some((w) => w.value === OTHERS_TITLE)).toBe(true);
    // the register's own lines and counts are not changed by the block
    const without = planSheetSync(grid, appAssets(), OPTS);
    expect({ ...plan.counts, cells: 0 }).toEqual({ ...without.counts, cells: 0 });
    expect(plan.counts.cells).toBe(
      without.counts.cells + plan.writes.length - without.writes.length,
    );
    expect(without.others).toBeNull();
  });
});
