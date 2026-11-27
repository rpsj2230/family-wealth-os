/** Masking for read-only checks: only a statement's common words are printed; every other word becomes x's. */
/** The words a statement's headings, totals and page furniture are made of: printed as they are. */
export const SAFE = new Set(
  `account accounts statement statements of for the period from to date dates txn tran trans transaction transactions value
  posting post book booking particulars narration description details remarks chq cheque ref reference no number instrument
  withdrawal withdrawals withdrawl debit debits dr deposit deposits credit credits cr amount amt balance balances closing opening
  brought carried forward b/f c/f total totals page of summary generated computer this is a an and on at by in as per does not
  require signature end savings current nre nro fcnr branch ifsc micr customer id type currency inr rs ₹ sgd usd mode upi neft
  imps rtgs ach nach atm pos ecs int interest tds charges charge gst fee fees sweep fd deposit term mob ib net banking bank ltd
  limited first small finance co-operative cooperative`
    .split(/\s+/)
    .filter(Boolean),
);
const MONTHS = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*$/i;

/** A line with every word that is not a common statement word masked as "x" of the same length (digits are already 9s). */
export function safeLine(line: string): string {
  return line.replace(/[A-Za-z][A-Za-z'&./-]*/g, (w) => {
    const bare = w.toLowerCase().replace(/[.:]+$/, '');
    return SAFE.has(bare) || MONTHS.test(bare) ? w : 'x'.repeat(Math.min(w.length, 12));
  });
}
