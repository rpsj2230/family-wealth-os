import { bankRowFigures, type BankBlock } from '@fwos/core';

/**
 * The savings accounts' current value split by NRE, NRO and the rest (resident and foreign accounts), by the same rule as the page's
 * total: only lines the total counts. The bottom of the Accounts page shows it, and the page re-adds it from the rows showing under a
 * search or a filter (ListingTools, `data-f-type="Savings"` and `data-f-nr`).
 */
export interface CashSplit {
  nre: number;
  nro: number;
  other: number;
}

export function cashSplit(blocks: BankBlock[]): CashSplit {
  const out: CashSplit = { nre: 0, nro: 0, other: 0 };
  for (const b of blocks)
    for (const s of b.sections)
      for (const r of s.rows) {
        if (r.kind !== 'cash') continue;
        const f = bankRowFigures(r);
        if (!f.counted) continue;
        if (r.accountKind === 'NRE') out.nre += f.current;
        else if (r.accountKind === 'NRO') out.nro += f.current;
        else out.other += f.current;
      }
  return out;
}
