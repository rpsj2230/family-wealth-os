import { describe, expect, it } from 'vitest';
import {
  bankStatementRows,
  fundStatementRows,
  statementReport,
  statementStatus,
  statementsBySender,
  type StatementReportRow,
} from './statement-report';

describe('statements report', () => {
  it('sorts each reason into what is missing', () => {
    expect(statementStatus('x.pdf: None of the saved passwords opens it.', false)).toBe('password');
    expect(statementStatus('x.pdf: No account ending 1234 is on record.', false)).toBe('account');
    expect(statementStatus('x.pdf: no transaction lines were found in it.', false)).toBe('format');
    expect(statementStatus('something else', false)).toBe('other');
    expect(statementStatus('anything', true)).toBe('read');
  });

  it('bank statements: only statement e-mails, read or not, with what to do', () => {
    const rows = bankStatementRows([
      {
        receivedOn: '2026-11-01',
        bank: 'HDFC Bank',
        outcome: 'applied',
        reason: 'Bank statement: 1 account, 12 new lines',
      },
      {
        receivedOn: '2026-11-02',
        bank: 'Yes Bank',
        outcome: 'needs_review',
        reason: 'Bank statement not read: s.pdf: None of the saved passwords opens it.',
      },
      { receivedOn: '2026-11-02', bank: 'Yes Bank', outcome: 'applied', reason: 'balance saved' },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ status: 'read', what: '1 account, 12 new lines', todo: null });
    expect(rows[1]).toMatchObject({ status: 'password', from: 'Yes Bank' });
    expect(rows[1]!.todo).toContain('Yes Bank');
  });

  it('a statement whose balance the AI read is listed as a layout to add', () => {
    const [r] = bankStatementRows([
      {
        receivedOn: '2026-11-01',
        bank: 'RBL',
        outcome: 'applied',
        reason:
          'Bank statement read by AI (layout not known to the rules): s.pdf: no transaction lines were found in it.',
      },
    ]);
    expect(r).toMatchObject({ status: 'format' });
    expect(r!.what).toMatch(/^Balance read by AI/);
  });

  it('a partly read bank statement (some accounts) still counts as read, with its note', () => {
    const [r] = bankStatementRows([
      {
        receivedOn: '2026-11-01',
        bank: 'IDFC',
        outcome: 'needs_review',
        reason:
          'Bank statement: 1 account, 3 new lines (b.pdf: No account ending 9999 is on record.)',
      },
    ]);
    expect(r!.status).toBe('account');
  });

  it('fund statements: the newest word on each statement, ignored ones left out', () => {
    const rows = fundStatementRows([
      {
        items: [
          {
            date: '2026-10-20',
            registrar: 'CAMS',
            person: 'Anil',
            outcome: 'imported',
            text: '12 funds',
          },
          {
            date: '2026-10-21',
            registrar: 'KFintech',
            person: null,
            outcome: 'ignored',
            text: 'not a statement',
          },
        ],
      },
      {
        items: [
          {
            date: '2026-10-20',
            registrar: 'CAMS',
            person: 'Anil',
            outcome: 'failed',
            text: 'Could not open: none of the saved passwords fits.',
          },
        ],
      },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'read', kind: 'fund' });
  });

  it('problems come first, newest first', () => {
    const r = statementReport([
      {
        date: '2026-10-01',
        kind: 'bank',
        from: 'A',
        person: null,
        status: 'format',
        what: '',
        todo: 'x',
      },
      {
        date: '2026-10-05',
        kind: 'bank',
        from: 'B',
        person: null,
        status: 'read',
        what: '',
        todo: null,
      },
      {
        date: '2026-10-09',
        kind: 'fund',
        from: 'C',
        person: null,
        status: 'password',
        what: '',
        todo: 'y',
      },
    ]);
    expect(r.problems.map((p) => p.from)).toEqual(['C', 'A']);
    expect(r.read.map((p) => p.from)).toEqual(['B']);
  });
});

describe('statementsBySender', () => {
  it('counts each sender’s statements, the ones with something not read first', () => {
    const row = (from: string, date: string, status: StatementReportRow['status']) => ({
      date,
      kind: 'bank' as const,
      from,
      person: null,
      status,
      what: '',
      todo: status === 'read' ? null : 'x',
    });
    const out = statementsBySender([
      row('Alpha Bank', '2026-10-01', 'read'),
      row('Alpha Bank', '2026-11-01', 'read'),
      row('Zeta Bank', '2026-10-05', 'read'),
      row('Zeta Bank', '2026-11-02', 'password'),
    ]);
    expect(out.map((s) => [s.from, s.came, s.read, s.notRead, s.last, s.waitsFor])).toEqual([
      ['Zeta Bank', 2, 1, 1, '2026-11-02', 'password'],
      ['Alpha Bank', 2, 2, 0, '2026-11-01', null],
    ]);
  });
});
