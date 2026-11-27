import { describe, expect, it } from 'vitest';
import { paybacksFromLines, type KnownDepositRow } from '../src/deposit-settle';

const fd = (o: Partial<KnownDepositRow> = {}): KnownDepositRow => ({
  assetId: 'fd1',
  institution: 'YES Bank',
  ownerId: 'r',
  status: 'active',
  principal: 1500000,
  maturityOn: '2026-11-01',
  maturityAmount: 2071000,
  refLast4: null,
  linkedLast4: null,
  ...o,
});
const line = (id: string, txn_on: string, amount: number) => ({
  id,
  asset_id: 'nre37',
  txn_on,
  amount,
});

describe('paybacksFromLines', () => {
  it('settles an open deposit the rules matched to a credit on or after its maturity', () => {
    expect(
      paybacksFromLines(
        [{ id: 'l1', cls: 'fd_proceeds', counterpart: 'fd1' }],
        [line('l1', '2026-11-01', 2071388)],
        [fd()],
        '2026-11-02',
      ),
    ).toEqual([{ depositId: 'fd1', accountId: 'nre37', on: '2026-11-01', amount: 2071388 }]);
  });
  it('adds principal and interest paid on separate lines', () => {
    const r = paybacksFromLines(
      [
        { id: 'a', cls: 'fd_proceeds', counterpart: 'fd1' },
        { id: 'b', cls: 'fd_proceeds', counterpart: 'fd1' },
      ],
      [line('a', '2026-11-01', 1500000), line('b', '2026-11-02', 571388)],
      [fd()],
      '2026-11-02',
    );
    expect(r).toEqual([
      { depositId: 'fd1', accountId: 'nre37', on: '2026-11-02', amount: 2071388 },
    ]);
  });
  it('leaves early closures, settled deposits, other classes and small credits for you', () => {
    const c = [{ id: 'l1', cls: 'fd_proceeds', counterpart: 'fd1' }];
    expect(paybacksFromLines(c, [line('l1', '2026-10-01', 2071388)], [fd()], '2026-11-02')).toEqual(
      [],
    );
    expect(paybacksFromLines(c, [line('l1', '2026-11-01', 2071388)], [], '2026-11-02')).toEqual([]);
    expect(paybacksFromLines(c, [line('l1', '2026-11-01', 50000)], [fd()], '2026-11-02')).toEqual(
      [],
    );
    expect(
      paybacksFromLines(
        [{ id: 'l1', cls: 'own_transfer', counterpart: 'fd1' }],
        [line('l1', '2026-11-01', 2071388)],
        [fd()],
        '2026-11-02',
      ),
    ).toEqual([]);
  });
});
