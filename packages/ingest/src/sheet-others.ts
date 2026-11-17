/**
 * The block at the bottom of the Google Sheet with what the register has no line for: property, pension and NPS, shares and anything
 * else the app counts. The app owns the block: it is found by its title, rewritten on every sync (only the cells whose value differs),
 * and rows it no longer needs are emptied. A cell that holds a formula is never written. It sits below everything else on the tab, in
 * the register's columns, so the register's own totals never count it twice. Pure: it plans writes and writes nothing.
 *
 *   OTHER HOLDINGS (kept by Family Wealth OS: …)
 *   Holding | Whose | Kind | As of | Amount (₹) | … | Notes
 *   Flat in Pune | Rupash | Property | 31 Oct 2026 | 85,00,000 | … | Estimated: last value 1 Apr 2026
 *   Total | | | | 1,20,00,000
 */
import type { CellWrite, RowPlan } from './sheet-sync';
import { type GridCell, type SheetGrid } from './sheet-grid';
import { num, str } from './sheet-rows';

/** The title the block is found by on the next sync; text after it may change. */
export const OTHERS_MARK = 'OTHER HOLDINGS (kept by Family Wealth OS';
export const OTHERS_TITLE = `${OTHERS_MARK}: every sync rewrites this block, so change these in the app)`;
const TOTAL = 'Total';

export interface OtherHolding {
  /** Property, Pension / NPS, Shares, Other */
  kind: string;
  name: string;
  owner: string;
  /** what the app counts it at today, in rupees; null when no value is recorded */
  value: number | null;
  /** the day that value is from (the last recorded one) */
  asOf: string | null;
  note: string | null;
}

/** The order the kinds are listed in; any other kind comes after them, by name. */
const KIND_ORDER = ['Property', 'Pension / NPS', 'Shares', 'Other'];

const COLS = { name: 'B', owner: 'C', kind: 'D', asOf: 'E', amount: 'F', note: 'N' } as const;
const COL_NUM: Record<string, number> = { B: 2, C: 3, D: 4, E: 5, F: 6, N: 14 };
const COLUMN_WORD: Record<string, string> = {
  B: 'Holding',
  C: 'Whose',
  D: 'Kind',
  E: 'As of',
  F: 'Amount',
  N: 'Notes',
};
/** the register's columns, A to N */
const LAST_COL = 14;
/** blank rows between whatever is lowest on the tab and the block */
const GAP = 2;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const showDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`;
};
const money = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const round2 = (x: number) => Math.round(x * 100) / 100;

export interface OthersPlan {
  /** the title row, in the sheet as it will be after the register's new rows */
  start: number;
  /** the block was already on the tab */
  found: boolean;
  writes: CellWrite[];
  rows: RowPlan[];
  lines: number;
  total: number;
  /** the last row the block uses (or empties), as it will be */
  lastRow: number;
}

/** Holdings in the block's order: by kind, then whose, then name. */
export function orderHoldings(list: readonly OtherHolding[]): OtherHolding[] {
  const k = (x: OtherHolding) => {
    const i = KIND_ORDER.indexOf(x.kind);
    return i < 0 ? KIND_ORDER.length : i;
  };
  return [...list].sort(
    (a, b) =>
      k(a) - k(b) ||
      a.kind.localeCompare(b.kind) ||
      a.owner.localeCompare(b.owner) ||
      a.name.localeCompare(b.name),
  );
}

/** Where the block is now: its title row and the row of its Total line (or the title row when it has none). */
function findBlock(grid: SheetGrid, from: number): { start: number; end: number } | null {
  for (let r = Math.max(1, from); r <= grid.rowCount; r++) {
    if (!str(grid.at(r, 2).value).startsWith(OTHERS_MARK)) continue;
    for (let e = r + 1; e <= Math.min(grid.rowCount, r + 500); e++)
      if (str(grid.at(e, 2).value) === TOTAL) return { start: r, end: e };
    return { start: r, end: r + 1 };
  }
  return null;
}

/** The lowest row with anything in the register's columns. */
function lastFilled(grid: SheetGrid): number {
  for (let r = grid.rowCount; r >= 1; r--)
    for (let c = 1; c <= LAST_COL; c++) {
      const cell = grid.at(r, c);
      if (cell.formula || str(cell.value) || num(cell.value) !== null) return r;
    }
  return 0;
}

type Want = { kind: 'text'; v: string } | { kind: 'money'; v: number };

/** The same as what is in the cell (so nothing is written): text by its words, an amount to the paisa. */
function same(cell: GridCell, w: Want): boolean {
  if (w.kind === 'money') {
    const n = num(cell.value);
    return n !== null && Math.abs(n - w.v) < 0.005;
  }
  return str(cell.value) === w.v.trim();
}

/**
 * The writes that make the block show `holdings`. `firstRow` is where the register starts (the block is looked for below it);
 * `toFinal` turns a row of the tab as it is now into its number after the register's new rows are in (they are all above the block).
 */
export function planOtherHoldings(
  grid: SheetGrid,
  holdings: readonly OtherHolding[],
  opts: { firstRow: number; toFinal: (row: number) => number },
): OthersPlan | null {
  const found = findBlock(grid, opts.firstRow);
  if (!found && holdings.length === 0) return null;
  const start = found?.start ?? lastFilled(grid) + GAP + 1;
  const list = orderHoldings(holdings);
  const total = round2(list.reduce((s, h) => s + (h.value ?? 0), 0));

  // the block's lines as they should be, row by row from the title
  const lines: { label: string; group: string; cells: Partial<Record<string, Want>> }[] = [
    { label: 'Title', group: 'heading', cells: { B: { kind: 'text', v: OTHERS_TITLE } } },
    {
      label: 'Headings',
      group: 'heading',
      cells: {
        B: { kind: 'text', v: 'Holding' },
        C: { kind: 'text', v: 'Whose' },
        D: { kind: 'text', v: 'Kind' },
        E: { kind: 'text', v: 'As of' },
        F: { kind: 'text', v: 'Amount (₹)' },
        N: { kind: 'text', v: 'Notes' },
      },
    },
    ...list.map((h) => ({
      label: h.name,
      group: h.kind,
      cells: {
        [COLS.name]: { kind: 'text', v: h.name },
        [COLS.owner]: { kind: 'text', v: h.owner },
        [COLS.kind]: { kind: 'text', v: h.kind },
        [COLS.asOf]: { kind: 'text', v: h.asOf ? showDate(h.asOf) : '' },
        [COLS.amount]:
          h.value === null ? { kind: 'text', v: '' } : { kind: 'money', v: round2(h.value) },
        [COLS.note]: { kind: 'text', v: h.note ?? '' },
      } as Partial<Record<string, Want>>,
    })),
    {
      label: TOTAL,
      group: 'total',
      cells: { B: { kind: 'text', v: TOTAL }, F: { kind: 'money', v: total } },
    },
  ];
  // rows the block used before and no longer needs are emptied
  const oldEnd = found?.end ?? start;
  const blank: Want = { kind: 'text', v: '' };
  for (let r = start + lines.length; r <= oldEnd; r++)
    lines.push({
      label: '',
      group: 'cleared',
      cells: { B: blank, C: blank, D: blank, E: blank, F: blank, N: blank },
    });

  const writes: CellWrite[] = [];
  const rows: RowPlan[] = [];
  lines.forEach((line, i) => {
    const now = start + i;
    const row = opts.toFinal(now);
    const plan: RowPlan = {
      row,
      label: line.label,
      group: 'Other holdings (bottom of the sheet)',
      kind: 'unknown',
      status: 'same',
      asset:
        line.group === 'heading' || line.group === 'total' || line.group === 'cleared'
          ? null
          : line.label,
      changes: [],
      keptFormulas: [],
      note: null,
    };
    let wasEmpty = true;
    for (const [col, want] of Object.entries(line.cells)) {
      if (!want) continue;
      const cell = grid.at(now, COL_NUM[col]!);
      if (str(cell.value) || num(cell.value) !== null) wasEmpty = false;
      if (cell.formula) {
        plan.keptFormulas.push(`${col}${row}`);
        continue;
      }
      if (same(cell, want)) continue;
      writes.push({ ref: `${col}${row}`, value: want.v, isDate: false });
      plan.changes.push({
        cell: `${col}${row}`,
        column: COLUMN_WORD[col] ?? col,
        old: cell.text || str(cell.value),
        next: want.kind === 'money' ? money(want.v) : want.v,
      });
    }
    if (plan.changes.length > 0)
      plan.status = line.group === 'cleared' ? 'cleared' : wasEmpty ? 'added' : 'update';
    // the heading lines are shown only when they change
    if (line.group === 'heading' && plan.status === 'same') return;
    rows.push(plan);
  });
  return {
    start: opts.toFinal(start),
    found: !!found,
    writes,
    rows,
    lines: list.length,
    total,
    lastRow: opts.toFinal(start + lines.length - 1),
  };
}
