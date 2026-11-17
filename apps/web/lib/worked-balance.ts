/**
 * The balance after a bank line that came without one (an e-mail alert, a list copied from the bank's app): the balance after the
 * line before it in the same account, plus its amount. Lines are taken in date order (their given order within a day); a line with
 * no balance before it on file gets none. The pages mark such a balance "≈": a line missing in between would make it wrong. Pure.
 */
export function workedBalances<
  T extends { id: string; date: string; amount: number; balance: number | null },
>(lines: readonly T[], accountOf: (l: T) => string = () => ''): Map<string, number> {
  const worked = new Map<string, number>();
  const last = new Map<string, number>();
  const ordered = lines
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.date.localeCompare(b.l.date) || a.i - b.i)
    .map((x) => x.l);
  for (const l of ordered) {
    const acct = accountOf(l);
    if (l.balance !== null) last.set(acct, l.balance);
    else if (last.has(acct)) {
      const b = Math.round((last.get(acct)! + l.amount) * 100) / 100;
      worked.set(l.id, b);
      last.set(acct, b);
    }
  }
  return worked;
}
