import { describe, expect, it } from 'vitest';
import { ledgerCheck, ledgerEnds, withFolios, type LedgerLine } from '../src/ledger-check';

const tolerance = { units: 0.001, money: 1 };

/** A transactions file's purchases for two folios of one fund (the folio only in the words), and a statement's later sale. */
function axis(): LedgerLine[] {
  const buy = (date: string, units: number, folio: string): LedgerLine => ({
    date,
    units,
    amount: Math.round(units * 60),
    source: 'csv',
    description: `SIP purchase (folio ${folio})`,
  });
  return [
    buy('2021-10-13', 1_047.333, '9100003820/12'),
    buy('2023-05-05', 2_000, '9100003820/12'),
    buy('2024-07-26', 1_518.976, '91099854/54'),
    buy('2025-09-05', 2_000, '91099854/54'),
    {
      date: '2026-11-03',
      units: -2_060,
      amount: 142_624,
      balance: 1_458.976,
      source: 'cas',
      folio: '8540',
    },
  ];
}

describe('a transactions file and a fund statement for the same folio', () => {
  it("puts the file folio whose lines add up to the statement folio's opening with that folio", () => {
    const out = withFolios(axis(), 0.001);
    expect(out.map((l) => l.folio)).toEqual([
      'file:9100003820/12',
      'file:9100003820/12',
      '8540',
      '8540',
      '8540',
    ]);
  });

  it('counts the units once: the lines lead to what is held after the sale', () => {
    const ends = ledgerEnds(axis(), 0.001);
    expect(ends.closing).toBeCloseTo(4_506.309, 3);
    const v = ledgerCheck({
      lines: axis(),
      tolerance,
      position: { units: 4_506.309, unitsAsOf: '2026-11-17', invested: null, startedOn: null },
    });
    expect(v.ledgerUnitsAtPositionDate).toBeCloseTo(4_506.309, 3);
    expect(v.positionDiffers).toBe(false);
    expect(v.openingUnits ?? 0).toBeLessThan(0.001);
  });

  it('leaves the folios apart when no file folio adds up to the opening', () => {
    const lines = axis().map((l) => (l.source === 'cas' ? { ...l, balance: 1_500 } : l));
    expect(withFolios(lines, 0.001).filter((l) => l.folio === '8540')).toHaveLength(1);
  });
});
