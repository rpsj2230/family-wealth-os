/**
 * What moved in a savings account after its last known balance, for the estimate of what it holds today: where the bank reported the
 * account's movements (its statement lines and the lines of its alert e-mails), those are what moved, every one of them, explained or
 * not (a debit you have not said anything about has still left the account). Movements known otherwise (typed, a deposit paid back, a
 * SIP instalment) count only after the bank's last reported line, so nothing is counted twice. The bank's interest credits are left out:
 * the estimate earns the account's interest itself. Pure.
 */
import { pushTo } from './collections';
import type { SavingsTxn } from './savings-accrual';

export interface BankLineAmount {
  assetId: string;
  date: string;
  amount: number;
  /** the bank's interest credit (the estimate earns interest itself) */
  interest: boolean;
}

export function withBankLines(
  txns: Record<string, SavingsTxn[]>,
  lines: readonly BankLineAmount[],
  /** each account's last known balance day (the estimate's starting point) */
  lastBalanceOn: Record<string, string>,
): Record<string, SavingsTxn[]> {
  const after = new Map<string, BankLineAmount[]>();
  for (const l of lines) {
    const from = lastBalanceOn[l.assetId];
    if (!from || l.date <= from) continue;
    pushTo(after, l.assetId, l);
  }
  const out: Record<string, SavingsTxn[]> = { ...txns };
  for (const [asset, ls] of after) {
    // the bank's lines speak for every day up to its last one
    const lastLine = ls.reduce((m, l) => (l.date > m ? l.date : m), ls[0]!.date);
    out[asset] = [
      ...(txns[asset] ?? []).filter((t) => t.date <= lastBalanceOn[asset]! || t.date > lastLine),
      ...ls.filter((l) => !l.interest).map((l) => ({ date: l.date, amount: l.amount })),
    ].sort((a, b) => a.date.localeCompare(b.date));
  }
  return out;
}

/** A bank line that is the account's interest credit, by its words. */
export const isInterestCredit = (narration: string, amount: number): boolean =>
  amount > 0 &&
  /\b(?:credit\s+interest|interest\s+credit(?:ed)?|interest\s+capitali[sz]ed|interest\s+paid|sb\s*int|savings\s+interest|int\.?\s*(?:pd|paid|cr|credit)\b)/i.test(
    narration,
  );
