import { describe, expect, it } from 'vitest';
import { distinctNames, fundHoldersOf } from './goals-view';

const holders = fundHoldersOf({
  groups: [
    {
      name: 'Rustam',
      funds: [
        { assetId: 'm1', folioLast4: '1111' },
        { assetId: 'm3', folioLast4: '3333' },
        { assetId: 'k1', folioLast4: null },
      ],
    },
    { name: 'Rachna', funds: [{ assetId: 'm2', folioLast4: '2222' }] },
  ],
});

describe('telling a goal’s holdings apart', () => {
  it('leaves a name held once as it is', () => {
    const rows = [{ assetId: 'k1', name: 'Kotak Small Cap' }];
    expect(distinctNames(rows, holders)).toEqual(rows);
  });

  it('adds the holder when two people hold the same fund', () => {
    const out = distinctNames(
      [
        { assetId: 'm1', name: 'Motilal Midcap 150', pct: 4 },
        { assetId: 'm2', name: 'Motilal Midcap 150', pct: 4 },
        { assetId: 'k1', name: 'Kotak Small Cap', pct: 10 },
      ],
      holders,
    );
    expect(out.map((r) => r.name)).toEqual([
      'Motilal Midcap 150 · Rustam',
      'Motilal Midcap 150 · Rachna',
      'Kotak Small Cap',
    ]);
    // the other fields are kept
    expect(out[0]!.pct).toBe(4);
  });

  it('adds the folio too when one person holds it twice', () => {
    const out = distinctNames(
      [
        { assetId: 'm1', name: 'Motilal Midcap 150' },
        { assetId: 'm3', name: 'Motilal Midcap 150' },
        { assetId: 'm2', name: 'Motilal Midcap 150' },
      ],
      holders,
    );
    expect(out.map((r) => r.name)).toEqual([
      'Motilal Midcap 150 · Rustam, folio …1111',
      'Motilal Midcap 150 · Rustam, folio …3333',
      'Motilal Midcap 150 · Rachna',
    ]);
  });
});
