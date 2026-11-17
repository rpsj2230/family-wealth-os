import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  configFromJson,
  effectiveRules,
  fyBoundsOf,
  mergeRules,
} from '../src/config';
import { RULES } from '../src/tax';

describe('fund statistics settings', () => {
  it('reads the matured-deposit window as whole days from 1 to 3650, 60 by default', () => {
    const w = (v: unknown) =>
      configFromJson({ deposits: { hideMaturedAfterDays: v } }).deposits.hideMaturedAfterDays;
    expect(DEFAULT_CONFIG.deposits.hideMaturedAfterDays).toBe(60);
    expect(w(90)).toBe(90);
    expect(w(0)).toBe(60);
    expect(w(4000)).toBe(60);
    expect(w('x')).toBe(60);
    expect(w(30.4)).toBe(30);
  });

  it('start at the built-in numbers, accept saved ones and clamp nonsense', () => {
    expect(configFromJson({}).funds).toEqual(DEFAULT_CONFIG.funds);
    expect(
      configFromJson({ funds: { concentrationTop: 5, calendarMonths: 12 } }).funds,
    ).toMatchObject({
      concentrationTop: 5,
      calendarMonths: 12,
      annualiseAfterMonths: DEFAULT_CONFIG.funds.annualiseAfterMonths,
    });
    expect(configFromJson({ funds: { maxSlices: 99, concentrationTop: -3 } }).funds).toMatchObject({
      maxSlices: DEFAULT_CONFIG.funds.maxSlices,
      concentrationTop: DEFAULT_CONFIG.funds.concentrationTop,
    });
  });
});

describe('configFromJson', () => {
  it('uses the defaults for anything missing and ignores junk', () => {
    expect(configFromJson(null)).toEqual(DEFAULT_CONFIG);
    expect(configFromJson('x')).toEqual(DEFAULT_CONFIG);
    expect(configFromJson({ deposits: { insuranceLimit: 'a lot' } })).toEqual(DEFAULT_CONFIG);
  });
  it('takes valid values from Settings, including a changed deposit limit and alert windows', () => {
    const c = configFromJson({
      deposits: { insuranceLimit: 750000, maturityAlertDays: [30, 7, 7, 14] },
      reminders: { taskDays: 3 },
    });
    expect(c.deposits.insuranceLimit).toBe(750000);
    expect(c.deposits.maturityAlertDays).toEqual([7, 14, 30]);
    expect(c.reminders.taskDays).toBe(3);
    expect(c.reminders.policyDays).toBe(DEFAULT_CONFIG.reminders.policyDays);
  });
  it('clamps nonsense: negative limits, rates above 50%, impossible reminder dates', () => {
    const c = configFromJson({
      deposits: { insuranceLimit: -5 },
      estimates: { savingsRate: 4 },
      reminders: { harvestMonth: 15, harvestDay: 40 },
    });
    expect(c.deposits.insuranceLimit).toBe(DEFAULT_CONFIG.deposits.insuranceLimit);
    expect(c.estimates.savingsRate).toBe(DEFAULT_CONFIG.estimates.savingsRate);
    expect(c.reminders.harvestMonth).toBe(DEFAULT_CONFIG.reminders.harvestMonth);
    expect(c.reminders.harvestDay).toBe(DEFAULT_CONFIG.reminders.harvestDay);
  });
});

describe('tax rules from Settings', () => {
  const row = (fy: string, ex: number) => ({
    fy,
    holding_months_long: 24,
    stcg_rate: 0.3,
    ltcg_rate: 0.15,
    ltcg_exemption: ex,
    cess: 0.04,
    verified: true,
    source_note: 'Budget 2027',
  });
  it('knows a financial year’s first and last day, and rejects a malformed year', () => {
    expect(fyBoundsOf('2027-28')).toEqual({ from: '2027-04-01', to: '2028-03-31' });
    expect(fyBoundsOf('2027-29')).toBeNull();
    expect(fyBoundsOf('2027')).toBeNull();
  });
  it('lets a Settings row replace the built-in year and add a new one', () => {
    const merged = mergeRules([row('2026-27', 300_000), row('2027-28', 400_000)]);
    expect(merged.find((r) => r.fy === '2026-27')!.equity).toMatchObject({
      ltcgExemption: 300_000,
      holdingMonthsLong: 24,
      ltcgRate: 0.15,
    });
    expect(merged.find((r) => r.fy === '2027-28')!.verification).toBe('primary');
    expect(merged.map((r) => r.fy)).toEqual(
      [...new Set([...RULES.map((x) => x.fy), '2027-28'])].sort(),
    );
  });
  it('ignores a row with a bad year', () => {
    expect(mergeRules([row('2027', 1)])).toHaveLength(RULES.length);
  });
  it('carries the latest year forward and flags it when the year has no rules', () => {
    const e = effectiveRules('2030-06-01', RULES)!;
    expect(e.carriedForward).toBe(true);
    expect(e.rules.fy).toBe('2030-31');
    expect(e.rules.verification).toBe('unverified');
    expect(effectiveRules('2026-06-01', RULES)!.carriedForward).toBe(false);
    expect(effectiveRules('2010-01-01', RULES)).toBeNull();
  });
});

describe('saved order of sources', () => {
  it('gives recently added deposits a place in an order saved before they existed', () => {
    const c = configFromJson({
      liquidity: { order: ['cash', 'fd_maturing', 'mf', 'fd_break', 'stock'] },
    });
    expect(c.liquidity.order).toEqual([
      'cash',
      'fd_maturing',
      'fd_recent',
      'mf',
      'fd_break',
      'stock',
    ]);
    expect(c.liquidity.recentFdDays).toBe(90);
  });
  it('leaves an order alone when the user left early breaks out, or already ranked recent deposits', () => {
    expect(configFromJson({ liquidity: { order: ['cash', 'mf'] } }).liquidity.order).toEqual([
      'cash',
      'mf',
    ]);
    expect(
      configFromJson({ liquidity: { order: ['fd_recent', 'cash', 'fd_break'] } }).liquidity.order,
    ).toEqual(['fd_recent', 'cash', 'fd_break']);
  });

  it('reads the performance settings: lists are sorted and cleaned, bad values fall back', () => {
    const f = configFromJson({
      funds: {
        rollingYears: [5, 3, 3, 0, 99, 'x'],
        ageBucketsMonths: [36, 3, 12],
        projectionYears: [],
        riskFreeRate: 0.07,
        portfolioBenchmark: ' 119063 ',
        weeksShown: 2,
        plRows: 36,
      },
    }).funds;
    expect(f.rollingYears).toEqual([3, 5]);
    expect(f.ageBucketsMonths).toEqual([3, 12, 36]);
    expect(f.projectionYears).toEqual(DEFAULT_CONFIG.funds.projectionYears);
    expect(f.riskFreeRate).toBe(0.07);
    expect(f.portfolioBenchmark).toBe('119063');
    expect(f.weeksShown).toBe(DEFAULT_CONFIG.funds.weeksShown);
    expect(f.plRows).toBe(36);
    expect(configFromJson({ funds: { portfolioBenchmark: 'abc' } }).funds.portfolioBenchmark).toBe(
      DEFAULT_CONFIG.funds.portfolioBenchmark,
    );
    expect(configFromJson({ funds: { portfolioBenchmark: '' } }).funds.portfolioBenchmark).toBe('');
    // saved from Settings as a number; 0 means none
    expect(configFromJson({ funds: { portfolioBenchmark: 147625 } }).funds.portfolioBenchmark).toBe(
      '147625',
    );
    expect(configFromJson({ funds: { portfolioBenchmark: 0 } }).funds.portfolioBenchmark).toBe('');
    // the old Nifty 50 setting an earlier configuration saved is not read: Nifty Midcap 150 applies
    expect(configFromJson({ funds: { benchmarkCode: '120716' } }).funds.portfolioBenchmark).toBe(
      '146271',
    );
  });

  it('reads how many schemes are listed for a fund and how many a search returns, within limits', () => {
    expect(DEFAULT_CONFIG.funds.matchChoices).toBe(3);
    expect(DEFAULT_CONFIG.funds.matchSearchResults).toBe(10);
    const f = configFromJson({ funds: { matchChoices: 5, matchSearchResults: 20 } }).funds;
    expect([f.matchChoices, f.matchSearchResults]).toEqual([5, 20]);
    const bad = configFromJson({ funds: { matchChoices: 1, matchSearchResults: 500 } }).funds;
    expect(bad.matchChoices).toBe(DEFAULT_CONFIG.funds.matchChoices);
    expect(bad.matchSearchResults).toBe(DEFAULT_CONFIG.funds.matchSearchResults);
  });
});

describe('sheet sync settings', () => {
  it('starts at Singapore time, the register rows and the safety-copy name', () => {
    expect(DEFAULT_CONFIG.sheetSync).toEqual({
      timeZone: 'Asia/Singapore',
      firstRow: 3,
      lastRow: 113,
      backupSuffix: ' - before sync',
    });
    expect(configFromJson({}).sheetSync).toEqual(DEFAULT_CONFIG.sheetSync);
  });

  it('takes saved values that make sense and falls back for the rest', () => {
    const s = configFromJson({
      sheetSync: { timeZone: 'Asia/Kolkata', firstRow: 4, lastRow: 150, backupSuffix: ' (backup)' },
    }).sheetSync;
    expect(s).toEqual({
      timeZone: 'Asia/Kolkata',
      firstRow: 4,
      lastRow: 150,
      backupSuffix: ' (backup)',
    });
    const bad = configFromJson({
      sheetSync: { timeZone: 'Mars/Olympus', firstRow: -2, lastRow: 'x', backupSuffix: 'a/b' },
    }).sheetSync;
    expect(bad).toEqual(DEFAULT_CONFIG.sheetSync);
    // the last row can never be above the first
    expect(configFromJson({ sheetSync: { firstRow: 50, lastRow: 10 } }).sheetSync.lastRow).toBe(50);
  });

  it('the fund history check: a date and two tolerances, each falling back when they make no sense', () => {
    expect(DEFAULT_CONFIG.funds).toMatchObject({
      historyFrom: '2021-01-01',
      unitTolerance: 0.001,
      moneyTolerance: 1,
    });
    const ok = configFromJson({
      funds: { historyFrom: '2019-04-01', unitTolerance: 0.0005, moneyTolerance: 5 },
    }).funds;
    expect(ok).toMatchObject({
      historyFrom: '2019-04-01',
      unitTolerance: 0.0005,
      moneyTolerance: 5,
    });
    const bad = configFromJson({
      funds: { historyFrom: '2021-02-30', unitTolerance: -1, moneyTolerance: 'x' },
    }).funds;
    expect(bad).toMatchObject({
      historyFrom: '2021-01-01',
      unitTolerance: 0.001,
      moneyTolerance: 1,
    });
    expect(configFromJson({ funds: { historyFrom: 'last year' } }).funds.historyFrom).toBe(
      '2021-01-01',
    );
    expect(configFromJson({}).harvest.otherLongMonths).toBe(24);
    expect(configFromJson({ harvest: { otherLongMonths: 0 } }).harvest.otherLongMonths).toBe(24);
    expect(configFromJson({ harvest: { otherLongMonths: 36 } }).harvest.otherLongMonths).toBe(36);
  });
});

describe('Gmail statements settings', () => {
  it('start at the built-in values, which are on and look back 400 days then 35', () => {
    const c = configFromJson({}).statementMail;
    expect(c).toEqual(DEFAULT_CONFIG.statementMail);
    expect(c).toMatchObject({ enabled: true, firstDays: 400, regularDays: 35 });
    expect(c.senders).toContain('camsonline.com');
  });
  it('keeps saved senders cleaned, drops what is neither a domain nor an address', () => {
    const c = configFromJson({
      statementMail: {
        senders: [
          '  @CAMSonline.com ',
          '*.kfintech.com',
          'not a domain',
          'one@sender.example.test',
          'camsonline.com',
        ],
      },
    }).statementMail;
    expect(c.senders).toEqual(['camsonline.com', 'kfintech.com', 'one@sender.example.test']);
    expect(configFromJson({ statementMail: { senders: ['???'] } }).statementMail.senders).toEqual(
      DEFAULT_CONFIG.statementMail.senders,
    );
  });
  it('keeps numbers inside their range and the off switch', () => {
    const c = configFromJson({
      statementMail: {
        enabled: false,
        firstDays: 99999,
        maxMb: 0,
        maxPerRun: 5,
        requestWaitDays: 3,
      },
    }).statementMail;
    expect(c).toMatchObject({
      enabled: false,
      firstDays: 400,
      maxMb: 15,
      maxPerRun: 5,
      requestWaitDays: 3,
    });
  });
});

describe('saved reports in the config', () => {
  it('keeps valid entries, drops unknown keys and bad ids, and lists favourites first', () => {
    const cfg = configFromJson({
      reports: {
        saved: [
          { id: 'b-1', name: 'Zed', params: { t: 'funds', g: 'amc', evil: 'x' }, favourite: false },
          {
            id: 'a-1',
            name: 'Alpha',
            params: { t: 'networth', period: 'last-fy' },
            favourite: true,
          },
          { id: 'BAD ID', name: 'No', params: { t: 'funds' } },
          { id: 'c-1', name: 'No template', params: { g: 'amc' } },
          { id: 'a-1', name: 'Duplicate', params: { t: 'funds' } },
        ],
      },
    });
    expect(cfg.reports.saved.map((s) => [s.id, s.favourite])).toEqual([
      ['a-1', true],
      ['b-1', false],
    ]);
    expect(cfg.reports.saved[1]!.params).toEqual({ t: 'funds', g: 'amc' });
    expect(configFromJson({}).reports.saved).toEqual([]);
  });
});
