/**
 * The balance after a bank line that came without one (an e-mail alert, a list copied from the bank's app): the balance after the
 * line before it in the same account, plus its amount. Lines are taken in date order (their given order within a day). Besides the
 * balances printed on lines, a statement's printed opening balance (before the lines of its first day) and closing balance (after
 * the lines of its last day) count: a line saved without a balance inside or after a statement is still worked out from it.
 *
 * A line with no balance before it on file gets none, and neither does one more than `maxGapDays` after the last balance the bank
 * printed: lines missing over such a stretch (a month whose statement is not on file) would make it wrong. The pages mark such a
 * balance "≈". Pure.
 */
const DAY = 86_400_000;
const days = (a: string, b: string) =>
  (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY;

/** A balance a statement prints for the account: its opening (before the day's lines) or its closing (after them). */
export interface PrintedBalance {
  account: string;
  date: string;
  balance: number;
  at: 'start' | 'end';
}

/** The opening and closing balances of statements on file, as anchors for workedBalances. */
export function statementAnchors(
  statements: readonly {
    asset_id: string;
    from_on: string;
    to_on: string;
    opening: number | string | null;
    closing: number | string | null;
  }[],
): PrintedBalance[] {
  return statements.flatMap((s) => [
    ...(s.opening !== null && s.opening !== undefined
      ? [{ account: s.asset_id, date: s.from_on, balance: Number(s.opening), at: 'start' as const }]
      : []),
    ...(s.closing !== null && s.closing !== undefined
      ? [{ account: s.asset_id, date: s.to_on, balance: Number(s.closing), at: 'end' as const }]
      : []),
  ]);
}

/** A statement's period with the balances it prints at both ends, for one account. */
export interface StatementPeriod {
  account: string;
  from: string;
  to: string;
  opening: number;
  closing: number;
}

/** The periods of statements on file that print both an opening and a closing balance. */
export function statementPeriods(
  statements: readonly {
    asset_id: string;
    from_on: string;
    to_on: string;
    opening: number | string | null;
    closing: number | string | null;
  }[],
): StatementPeriod[] {
  return statements
    .filter((s) => s.opening !== null && s.closing !== null)
    .map((s) => ({
      account: s.asset_id,
      from: s.from_on,
      to: s.to_on,
      opening: Number(s.opening),
      closing: Number(s.closing),
    }));
}

export function workedBalances<
  T extends { id: string; date: string; amount: number; balance: number | null },
>(
  lines: readonly T[],
  accountOf: (l: T) => string = () => '',
  maxGapDays = 35,
  printed: readonly PrintedBalance[] = [],
  /**
   * statement periods: inside one whose opening plus its lines on file comes to its closing to the paisa, every line is accounted
   * for, so the balances are worked out however long the period (the gap rule is for stretches nothing proves)
   */
  periods: readonly StatementPeriod[] = [],
): Map<string, number> {
  const proven = periods.filter((p) => {
    const sum = lines
      .filter((l) => accountOf(l) === p.account && l.date >= p.from && l.date <= p.to)
      .reduce((a, l) => a + l.amount, 0);
    return Math.abs(p.opening + sum - p.closing) < 0.01;
  });
  const inProven = (acct: string, date: string) =>
    proven.some((p) => p.account === acct && date >= p.from && date <= p.to);
  const worked = new Map<string, number>();
  const last = new Map<string, number>();
  /** the day of the last balance the bank printed, per account */
  const anchoredOn = new Map<string, string>();
  // every event in date order: within a day, a statement's opening first, then the lines in their given order, then its closing
  type Event = { date: string; rank: number; i: number } & (
    { line: T } | { anchor: PrintedBalance }
  );
  const events: Event[] = [
    ...lines.map((l, i) => ({ date: l.date, rank: 1, i, line: l })),
    ...printed.map((p, i) => ({ date: p.date, rank: p.at === 'start' ? 0 : 2, i, anchor: p })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank || a.i - b.i);
  for (const e of events) {
    if ('anchor' in e) {
      last.set(e.anchor.account, e.anchor.balance);
      anchoredOn.set(e.anchor.account, e.anchor.date);
      continue;
    }
    const l = e.line;
    const acct = accountOf(l);
    if (l.balance !== null) {
      last.set(acct, l.balance);
      anchoredOn.set(acct, l.date);
    } else if (
      last.has(acct) &&
      (days(anchoredOn.get(acct)!, l.date) <= maxGapDays || inProven(acct, l.date))
    ) {
      const b = Math.round((last.get(acct)! + l.amount) * 100) / 100;
      worked.set(l.id, b);
      last.set(acct, b);
    } else {
      // past the window the chain stops: a later line is not worked out from a balance that could not be checked
      last.delete(acct);
    }
  }
  return worked;
}
