/**
 * Capital gains on mutual funds for one financial year, from the sales on the fund statements (oldest units sold first).
 * Equity funds are summed into short- and long-term gains and taxed with the year's rules; funds that look like debt funds
 * are listed apart, because their gains are taxed at the person's slab and this app does not compute that.
 * The schedule 112A file lists every long-term sale of an equity fund. Units bought before 1 February 2018 need the
 * 31 January 2018 value per unit (grandfathering); it is not guessed, the row is left blank and counted in `needsFmv`.
 */
import { computePosition, type Position, type TaxRuleSet } from './tax';
import { fundTaxClass } from './fund-class';

export interface RealisedRow {
  ownerId: string;
  fund: string;
  isin: string | null;
  soldOn: string;
  acquiredOn: string;
  units: number;
  proceeds: number;
  /** null when the purchase is not on the statement */
  cost: number | null;
  /** the fund's AMFI category, when known: it decides the tax class before the name does */
  category?: string | null;
  /** the fund's price per unit on 31 January 2018, when it is on file: for units bought before 1 February 2018 */
  fmv2018?: number | null;
}

/**
 * The cost the law allows for equity units bought before 1 February 2018 and sold long-term: the higher of what was paid and
 * the lower of their 31 January 2018 value and the sale value. Without that day's price, what was paid.
 */
export function protectedCost2018(r: {
  acquiredOn: string;
  units: number;
  proceeds: number;
  cost: number;
  fmv2018?: number | null;
}): number {
  if (r.acquiredOn >= '2018-02-01' || !r.fmv2018 || !(r.fmv2018 > 0)) return r.cost;
  return Math.max(r.cost, Math.min(r.fmv2018 * r.units, r.proceeds));
}

export type GainTerm = 'short' | 'long';

export interface GainLine extends RealisedRow {
  term: GainTerm;
  gain: number | null;
  equity: boolean;
  beforeFeb2018: boolean;
}

/** A fund that does not get the equity treatment: debt funds (slab rate) and international, gold or fund-of-funds units (24 months, no allowance). Hybrids and unknown names stay with equity and are marked as such in the notes. */
export const looksLikeDebtFund = (name: string, category?: string | null) => {
  const c = fundTaxClass(name, category ?? null).class;
  return c === 'debt_slab' || c === 'other_long';
};

const addMonths = (iso: string, m: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + m);
  return d.toISOString().slice(0, 10);
};

export function classifyGains(rows: RealisedRow[], holdingMonthsLong: number): GainLine[] {
  return rows.map((r) => {
    const term: GainTerm = r.soldOn > addMonths(r.acquiredOn, holdingMonthsLong) ? 'long' : 'short';
    const equity = !looksLikeDebtFund(r.fund, r.category);
    return {
      ...r,
      term,
      gain:
        r.cost === null
          ? null
          : r.proceeds -
            (equity && term === 'long' ? protectedCost2018({ ...r, cost: r.cost }) : r.cost),
      equity,
      beforeFeb2018: r.acquiredOn < '2018-02-01',
    };
  });
}

export interface OwnerGains {
  ownerId: string;
  stcg: number;
  ltcg: number;
  debtGains: number;
  /** sales whose cost is not on the statement, so they are left out of the totals */
  unknownCost: number;
  /** long-term sales of units bought before 1 Feb 2018: the 31 Jan 2018 value is needed */
  needsFmv: number;
  position: Position | null;
  lines: GainLine[];
}

export function summariseGains(
  lines: GainLine[],
  rule: TaxRuleSet | null,
  carry: { stcl: number; ltcl: number } = { stcl: 0, ltcl: 0 },
): OwnerGains[] {
  const owners = [...new Set(lines.map((l) => l.ownerId))];
  return owners.map((ownerId) => {
    const mine = lines.filter((l) => l.ownerId === ownerId);
    const known = mine.filter((l) => l.gain !== null);
    const stcg = known
      .filter((l) => l.equity && l.term === 'short')
      .reduce((a, l) => a + l.gain!, 0);
    const ltcg = known
      .filter((l) => l.equity && l.term === 'long')
      .reduce((a, l) => a + l.gain!, 0);
    return {
      ownerId,
      stcg: Math.round(stcg),
      ltcg: Math.round(ltcg),
      debtGains: Math.round(known.filter((l) => !l.equity).reduce((a, l) => a + l.gain!, 0)),
      unknownCost: mine.filter((l) => l.gain === null).length,
      needsFmv: mine.filter(
        (l) => l.equity && l.term === 'long' && l.beforeFeb2018 && !(l.fmv2018 && l.fmv2018 > 0),
      ).length,
      position: rule ? computePosition(stcg, ltcg, carry, rule.equity, rule.cess) : null,
      lines: mine,
    };
  });
}

const q = (v: string | number) => {
  const s = String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const rupees = (n: number) => String(Math.round(n));

/** The header row of the income-tax utility's CSV template for Schedule 112A and Schedule 115AD(1)(b)(iii). */
export const SCHEDULE_112A_HEAD = [
  'Share/Unit acquired(1a)',
  'ISIN Code(2)',
  'Name of the Share/Unit(3)',
  'No. of Shares/Units(4)',
  'Sale-price per Share/Unit(5)',
  'Full Value of Consideration(Total Sale Value)(6) = 4 * 5',
  'Cost of acquisition without indexation(7)',
  'Cost of acquisition(8)',
  'If the long term capital asset was acquired before 01.02.2018(9)',
  'Fair Market Value per share/unit as on 31st January 2018(10)',
  'Total Fair Market Value of capital asset as per section 55(2)(ac)(11) = 4 * 10',
  'Expenditure wholly and exclusively in connection with transfer(12)',
  'Total deductions(13) = 7 + 12',
  'Balance(14) = 6 - 13',
];

/**
 * Long-term sales of equity funds as the file the income-tax utility takes for Schedule 112A (a resident) and for Schedule
 * 115AD(1)(b)(iii) (a non-resident): the same template for both. Amounts are whole rupees.
 *  - Units bought before 1 February 2018 ("BE") are listed sale by sale with the 31 January 2018 price; a row whose price is not
 *    on file is left out and counted, because the utility refuses a blank.
 *  - Units bought later ("AE") carry totals only. From the year 2025-26 the utility takes them as one consolidated row; before
 *    that, one row per fund. The year 2024-25 alone has a second column for sales before or after 23 July 2024.
 */
export function schedule112aCsv(
  lines: GainLine[],
  fy = '2025-26',
): { csv: string; rows: number; leftOut: number } {
  const year = Number(fy.slice(0, 4));
  const transferCol = year === 2024;
  const mine = lines.filter((l) => l.equity && l.term === 'long' && l.cost !== null);
  const out: string[][] = [];
  let leftOut = 0;
  const push = (cells: string[], soldOn: string) =>
    out.push(
      transferCol ? [cells[0]!, soldOn < '2024-07-23' ? 'BE' : 'AE', ...cells.slice(1)] : cells,
    );
  for (const l of mine.filter((x) => x.beforeFeb2018)) {
    if (!(l.fmv2018 && l.fmv2018 > 0) || !(l.units > 0)) {
      leftOut += 1;
      continue;
    }
    const sale = Math.round(l.proceeds);
    const paid = Math.round(l.cost!);
    const fmv = Math.round(l.fmv2018 * l.units);
    const lower = Math.min(sale, fmv);
    const cost = Math.max(paid, lower);
    push(
      [
        'BE',
        l.isin ?? '',
        l.fund,
        String(Math.round(l.units * 1000) / 1000),
        String(Math.round((l.proceeds / l.units) * 10000) / 10000),
        rupees(sale),
        rupees(paid),
        rupees(cost),
        rupees(lower),
        String(Math.round(l.fmv2018 * 10000) / 10000),
        rupees(fmv),
        '0',
        rupees(cost),
        rupees(sale - cost),
      ],
      l.soldOn,
    );
  }
  const after = mine.filter((x) => !x.beforeFeb2018);
  const totalRow = (isin: string, name: string, set: GainLine[], soldOn: string) => {
    const sale = Math.round(set.reduce((a, l) => a + l.proceeds, 0));
    const cost = Math.round(set.reduce((a, l) => a + l.cost!, 0));
    push(
      [
        'AE',
        isin,
        name,
        '0',
        '0',
        rupees(sale),
        rupees(cost),
        rupees(cost),
        '0',
        '0',
        '0',
        '0',
        rupees(cost),
        rupees(sale - cost),
      ],
      soldOn,
    );
  };
  if (after.length > 0) {
    if (year >= 2025) totalRow('INNOTREQUIRD', 'CONSOLIDATED', after, after[0]!.soldOn);
    else {
      // one row per fund (and, in 2024-25, per side of 23 July 2024)
      const groups = new Map<string, GainLine[]>();
      for (const l of after) {
        const k = `${l.isin ?? l.fund}|${transferCol && l.soldOn < '2024-07-23' ? 'b' : 'a'}`;
        groups.set(k, [...(groups.get(k) ?? []), l]);
      }
      for (const set of groups.values())
        totalRow(set[0]!.isin ?? '', set[0]!.fund, set, set[0]!.soldOn);
    }
  }
  const head = transferCol
    ? [SCHEDULE_112A_HEAD[0]!, 'Share/Unit Transferred(1b)', ...SCHEDULE_112A_HEAD.slice(1)]
    : SCHEDULE_112A_HEAD;
  return {
    csv: [head, ...out].map((r) => r.map(q).join(',')).join('\r\n') + '\r\n',
    rows: out.length,
    leftOut,
  };
}
