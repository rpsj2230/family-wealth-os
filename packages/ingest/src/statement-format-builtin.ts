/**
 * The statement formats the app ships with: one per bank the family holds, written from each bank's own e-mailed statement (its
 * layout, every digit and every uncommon word masked). Shown on Settings > Statement passwords; a saved copy of yours takes the
 * place of one (replaces = its id), and "Put back" returns to it. A format that finds no line gives way to the standard rules, so a
 * bank that changes its layout never loses a statement. Pure.
 */
import type { StatementFormat } from './statement-format';

const B = (f: Omit<StatementFormat, 'enabled' | 'builtIn' | 'replaces'>): StatementFormat => ({
  ...f,
  enabled: true,
  builtIn: true,
  replaces: null,
});

export const BUILT_IN_STATEMENT_FORMATS: StatementFormat[] = [];

/** The formats in force: yours first (your own, not in place of a built-in one), then each built-in one or your copy of it. */
export function effectiveStatementFormats(
  builtIns: readonly StatementFormat[],
  yours: readonly StatementFormat[],
): StatementFormat[] {
  const over = new Map(yours.filter((y) => y.replaces).map((y) => [y.replaces!, y]));
  return [
    ...yours.filter((y) => !y.replaces || !builtIns.some((b) => b.id === y.replaces)),
    ...builtIns.map((b) => over.get(b.id) ?? b),
  ];
}
void B;
