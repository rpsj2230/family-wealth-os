/**
 * What each folio of a fund holds: its units, what they cost (first in, first out, within the folio), their value at the fund's price,
 * the profit, and the first and last transaction. A fund bought more than once can sit in several folios; the statement keeps a running
 * balance per folio, so each folio's units are its own balance where the statement prints one. Lines from a transactions file are put
 * with the statement folio they are the history of (withFolios); assumed SIP instalments, which name no folio, are listed apart as not
 * yet on a statement. Pure.
 */
import { isEstimateLine, ledgerEnds, withFolios, type LedgerLine } from './ledger-check';

export interface FolioHolding {
  /** the folio's last four characters as the statement or file wrote it; null for lines with no folio */
  folio: string | null;
  /** lines that name no folio are assumed instalments (or typed in) and not on a statement yet */
  estimated: boolean;
  units: number;
  /** cost of the units still held; null when a purchase's amount is not known */
  invested: number | null;
  /** units × the fund's price; null without a price */
  value: number | null;
  /** value less invested; null when either is unknown */
  gain: number | null;
  firstOn: string;
  lastOn: string;
  lines: number;
}

const tail = (f: string) =>
  f
    .replace(/^file:/, '')
    .replace(/[^0-9A-Za-z]/g, '')
    .slice(-4);

/** FIFO cost of the units still held after these lines (oldest first); null when a purchase has no amount. */
function heldCost(lines: readonly LedgerLine[]): number | null {
  const lots: { units: number; cost: number }[] = [];
  for (const l of lines) {
    if (l.units > 0) {
      if (!(Math.abs(l.amount) > 0)) return null;
      lots.push({ units: l.units, cost: Math.abs(l.amount) });
    } else if (l.units < 0) {
      let out = -l.units;
      while (out > 1e-9 && lots.length > 0) {
        const lot = lots[0]!;
        const take = Math.min(out, lot.units);
        lot.cost -= (lot.cost * take) / lot.units;
        lot.units -= take;
        out -= take;
        if (lot.units <= 1e-9) lots.shift();
      }
    }
  }
  return Math.round(lots.reduce((a, x) => a + x.cost, 0) * 100) / 100;
}

export function folioHoldings(
  lines: readonly LedgerLine[],
  nav: number | null,
  unitTolerance: number,
): FolioHolding[] {
  const live = withFolios(
    lines.filter((l) => !l.superseded),
    unitTolerance,
  );
  const groups = new Map<string, LedgerLine[]>();
  for (const l of live) {
    const k = l.folio ?? (isEstimateLine(l) ? '~estimate' : '~none');
    const g = groups.get(k);
    if (g) g.push(l);
    else groups.set(k, [l]);
  }
  const out: FolioHolding[] = [];
  for (const [k, g] of groups) {
    const ordered = [...g].sort((a, b) => a.date.localeCompare(b.date));
    const sum = ordered.reduce((a, l) => a + l.units, 0);
    // a statement folio's own running balance where it prints one; the lines' sum otherwise
    const ends = k.startsWith('~') ? null : ledgerEnds(ordered, unitTolerance);
    const units = Math.max(0, Math.round((ends?.closing ?? sum) * 1000) / 1000);
    const invested = heldCost(ordered);
    const value = nav !== null && nav > 0 ? Math.round(units * nav * 100) / 100 : null;
    out.push({
      folio: k.startsWith('~') ? null : tail(k),
      estimated: k === '~estimate',
      units,
      invested,
      value,
      gain: value !== null && invested !== null ? Math.round((value - invested) * 100) / 100 : null,
      firstOn: ordered[0]!.date,
      lastOn: ordered[ordered.length - 1]!.date,
      lines: ordered.length,
    });
  }
  // the folios with units first, the biggest first; assumed instalments last
  return out.sort(
    (a, b) =>
      Number(a.folio === null) - Number(b.folio === null) ||
      Number(b.units > 0) - Number(a.units > 0) ||
      b.units - a.units,
  );
}
