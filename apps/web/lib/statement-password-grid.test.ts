import { describe, expect, it } from 'vitest';
import { statementPasswordGrid } from './statement-password-grid';

describe('statement password grid', () => {
  const banks = [
    { id: 'yes', name: 'Yes Bank' },
    { id: 'idfc', name: 'IDFC' },
  ];
  const people = [
    { id: 'r', name: 'Rupash' },
    { id: 'g', name: 'Ragini' },
  ];
  const accounts = [
    { ownerId: 'r', institutionId: 'yes' },
    { ownerId: 'g', institutionId: 'yes' },
    { ownerId: 'r', institutionId: 'idfc' },
  ];

  it('one cell per bank and person: saved, missing, or no account there', () => {
    const g = statementPasswordGrid(banks, people, accounts, [
      { ownerId: 'r', institutionId: 'yes', savedOn: '2026-11-03' },
    ]);
    expect(g.rows.map((r) => r.bank.name)).toEqual(['Yes Bank', 'IDFC']);
    expect(g.rows[0]!.cells).toEqual([
      { ownerId: 'r', holds: true, savedOn: '2026-11-03' },
      { ownerId: 'g', holds: true, savedOn: null },
    ]);
    expect(g.rows[1]!.cells[1]).toEqual({ ownerId: 'g', holds: false, savedOn: null });
    expect(g.rows.map((r) => r.missing)).toEqual([1, 1]);
    expect(g).toMatchObject({ saved: 1, missing: 2 });
  });

  it('a password saved where the person holds no account still shows, and is not counted missing', () => {
    const g = statementPasswordGrid(banks, people, accounts, [
      { ownerId: 'g', institutionId: 'idfc', savedOn: '2026-11-01' },
    ]);
    expect(g.rows[1]!.cells[1]).toEqual({ ownerId: 'g', holds: false, savedOn: '2026-11-01' });
    expect(g.missing).toBe(3);
  });
});
