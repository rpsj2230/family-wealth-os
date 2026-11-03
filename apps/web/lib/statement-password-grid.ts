/**
 * Settings > Statement passwords: one row per bank (in the Accounts page order), one cell per person, saying whether the password
 * that bank uses for that person's statements is saved, and since when. Never the password itself: the app cannot read one back.
 * A cell where the person holds no account at that bank is marked so; a password can still be saved there. Pure.
 */
export interface GridBank {
  id: string;
  name: string;
}
export interface GridPerson {
  id: string;
  name: string;
}
export interface GridCell {
  ownerId: string;
  /** the person holds an account (open or closed) at this bank */
  holds: boolean;
  /** the day the password was saved, or null when none is */
  savedOn: string | null;
}
export interface GridRow {
  bank: GridBank;
  cells: GridCell[];
  /** people with an account here and no password saved */
  missing: number;
}

export function statementPasswordGrid(
  banks: readonly GridBank[],
  people: readonly GridPerson[],
  accounts: readonly { ownerId: string; institutionId: string }[],
  saved: readonly { ownerId: string; institutionId: string; savedOn: string }[],
): { rows: GridRow[]; saved: number; missing: number } {
  const holds = new Set(accounts.map((a) => `${a.institutionId}|${a.ownerId}`));
  const on = new Map(saved.map((s) => [`${s.institutionId}|${s.ownerId}`, s.savedOn]));
  const rows = banks.map((bank) => {
    const cells = people.map((p) => ({
      ownerId: p.id,
      holds: holds.has(`${bank.id}|${p.id}`),
      savedOn: on.get(`${bank.id}|${p.id}`) ?? null,
    }));
    return { bank, cells, missing: cells.filter((c) => c.holds && !c.savedOn).length };
  });
  return {
    rows,
    saved: rows.reduce((s, r) => s + r.cells.filter((c) => c.savedOn).length, 0),
    missing: rows.reduce((s, r) => s + r.missing, 0),
  };
}
