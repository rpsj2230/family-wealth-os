/**
 * The order of the Accounts page, for every page that lists accounts by bank: rows by their place on the Accounts page (dragged
 * there, or the workbook's row), banks by their first row. A row with no place keeps the order it came in, after the placed ones.
 */
export interface OrderedAsset {
  id: string;
  type: string;
  institution_id?: string | null | undefined;
  sort_order?: number | null | undefined;
}

export function accountsOrder(
  assets: readonly OrderedAsset[],
  bankName: (institutionId: string) => string | undefined,
): { order: Record<string, number>; bankOrder: Record<string, number> } {
  const order: Record<string, number> = {};
  const bankOrder: Record<string, number> = {};
  let seq = 0;
  for (const a of assets) {
    const o = a.sort_order ?? 1_000_000 + seq++;
    order[a.id] = o;
    if (
      a.institution_id &&
      (a.type === 'bank_account' || a.type === 'fixed_deposit' || a.type === 'third_party_held')
    ) {
      const name = bankName(a.institution_id);
      if (name) bankOrder[name] = Math.min(bankOrder[name] ?? Infinity, o);
    }
  }
  return { order, bankOrder };
}
