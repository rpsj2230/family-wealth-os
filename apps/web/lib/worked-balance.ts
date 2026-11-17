/**
 * The balance after a bank line that came without one (an e-mail alert, a list copied from the bank's app): the balance after the
 * line before it in the same account, plus its amount. Lines are taken in date order (their given order within a day); a line with
 * no balance before it on file gets none, and neither does one more than `maxGapDays` after the last balance the bank printed: lines
 * missing over such a stretch (a month whose statement is not on file) would make it wrong. The pages mark such a balance "≈". Pure.
 */
const DAY = 86_400_000;
const days = (a: string, b: string) =>
  (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY;

export function workedBalances<
  T extends { id: string; date: string; amount: number; balance: number | null },
>(
  lines: readonly T[],
  accountOf: (l: T) => string = () => '',
  maxGapDays = 35,
): Map<string, number> {
  const worked = new Map<string, number>();
  const last = new Map<string, number>();
  /** the day of the last balance the bank printed, per account */
  const anchoredOn = new Map<string, string>();
  const ordered = lines
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.date.localeCompare(b.l.date) || a.i - b.i)
    .map((x) => x.l);
  for (const l of ordered) {
    const acct = accountOf(l);
    if (l.balance !== null) {
      last.set(acct, l.balance);
      anchoredOn.set(acct, l.date);
    } else if (last.has(acct) && days(anchoredOn.get(acct)!, l.date) <= maxGapDays) {
      const b = Math.round((last.get(acct)! + l.amount) * 100) / 100;
      worked.set(l.id, b);
      last.set(acct, b);
    }
  }
  return worked;
}
