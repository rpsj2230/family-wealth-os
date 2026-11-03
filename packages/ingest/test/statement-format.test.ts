import { describe, expect, it } from 'vitest';
import {
  applyFormat,
  formatProblems,
  formatWords,
  maskLayout,
  pickFormat,
  readStatementWithFormats,
  testFormat,
  type StatementFormat,
} from '../src/statement-format';

const fmt = (o: Partial<StatementFormat> = {}): StatementFormat => ({
  id: 'f1',
  bank: 'Sample Bank',
  name: 'Sample Bank savings',
  identify: ['Sample Bank Ltd'],
  tableStart: 'Date Particulars Withdrawals Deposits Balance',
  tableEnd: 'Closing Balance',
  skip: ['Page', 'This is a computer generated'],
  dateOrder: 'dmy',
  wrap: 'after',
  enabled: true,
  sample: '',
  ...o,
});

// an invented statement: a summary above the table that starts with a date and carries money, which the standard rules would read as
// a line, a page heading repeated mid-table, and a closing balance after the table
const STATEMENT = [
  'Sample Bank Ltd',
  'Statement of account for the period 01/10/2026 to 31/10/2026',
  'Account No: XXXXXX1234',
  '01/10/2026 Summary of charges 99.00 99.00',
  'Opening Balance 10,000.00',
  'Date Particulars Withdrawals Deposits Balance',
  '02/10/2026 UPI/SHOP 500.00 9,500.00',
  'Page 1 of 2',
  '05/10/2026 NEFT IN FROM EMPLOYER 2,000.00 11,500.00',
  '09/10/2026 ATM WDL 1,000.00 10,500.00',
  'Closing Balance 10,500.00',
  '31/10/2026 Interest certificate 7.00 7.00',
];

describe('statement formats', () => {
  it('words: comma-separated, trimmed, no repeats', () => {
    expect(formatWords(' Page , This is ,Page,, ')).toEqual(['Page', 'This is']);
  });

  it('a format is used only for the statement its words mark', () => {
    expect(pickFormat(STATEMENT, [fmt()])?.id).toBe('f1');
    expect(pickFormat(STATEMENT, [fmt({ identify: ['Other Bank'] })])).toBeNull();
    expect(pickFormat(STATEMENT, [fmt({ enabled: false })])).toBeNull();
    expect(pickFormat(STATEMENT, [fmt({ identify: [] })])).toBeNull();
  });

  it('reads only the table: the summary above it and the lines after it are left out', () => {
    const s = readStatementWithFormats([...STATEMENT], [fmt()]);
    expect(s.formatName).toBe('Sample Bank savings');
    expect(s.lines.map((l) => l.date)).toEqual(['2026-10-02', '2026-10-05', '2026-10-09']);
    expect(s.lines.map((l) => l.credit - l.debit)).toEqual([-500, 2000, -1000]);
    expect(s.from).toBe('2026-10-01');
    expect(s.to).toBe('2026-10-31');
  });

  it('a narration that starts above its date line is joined to it', () => {
    const lines = [
      'Sample Bank Ltd',
      'Opening Balance 10,000.00',
      'Date Particulars Withdrawals Deposits Balance',
      'UPI/LONG MERCHANT',
      '02/10/2026 500.00 9,500.00',
    ];
    const s = readStatementWithFormats(lines, [fmt({ wrap: 'before', tableEnd: null })]);
    expect(s.lines[0]!.narration).toContain('LONG MERCHANT');
  });

  it('month-day-year dates are turned round', () => {
    const lines = [
      'Sample Bank Ltd',
      'Opening Balance 10,000.00',
      'Date Particulars Withdrawals Deposits Balance',
      '10/13/2026 CARD 500.00 9,500.00',
    ];
    const s = readStatementWithFormats(lines, [fmt({ dateOrder: 'mdy', tableEnd: null })]);
    expect(s.lines[0]!.date).toBe('2026-10-13');
  });

  it('a format that finds nothing gives way to the standard rules, with a warning', () => {
    const s = readStatementWithFormats(
      [...STATEMENT],
      [fmt({ tableStart: 'Closing Balance', tableEnd: 'Interest certificate' })],
    );
    expect(s.formatName).toBeNull();
    expect(s.lines.length).toBeGreaterThan(0);
    expect(s.warnings.join(' ')).toMatch(/found no lines/);
  });

  it('no format: the standard rules alone', () => {
    const s = readStatementWithFormats([...STATEMENT], []);
    expect(s.formatName).toBeNull();
  });

  it('applyFormat keeps the period and the opening balance from the heading block', () => {
    const out = applyFormat(STATEMENT, fmt());
    expect(out).toContain('Statement of account for the period 01/10/2026 to 31/10/2026');
    expect(out).toContain('Opening Balance 10,000.00');
    expect(out.some((l) => l.includes('Summary of charges'))).toBe(false);
    expect(out.some((l) => l.includes('Page 1'))).toBe(false);
  });

  it('test: what the format reads from a sample', () => {
    const t = testFormat(fmt(), STATEMENT.join('\n'));
    expect(t).toMatchObject({
      fits: true,
      lines: 3,
      breaks: 0,
      period: '2026-10-01 to 2026-10-31',
    });
    expect(t.first[1]).toMatchObject({ date: '2026-10-05', amount: 2000, balance: 11500 });
  });

  it('problems are said in words', () => {
    expect(formatProblems({ bank: '', name: '', identify: [], sample: '' })).toHaveLength(3);
    expect(formatProblems(fmt())).toEqual([]);
  });

  it('a layout keeps its shape and its dates; amounts are masked, a long number keeps only its last four digits', () => {
    const m = maskLayout(
      'Account 1234567890\n\n02/10/2026 UPI 500.00 9,500.00\n05-Oct-2026 NEFT 1,234.56 8,265.44',
    );
    expect(m).toBe(
      'Account 9999997890\n02/10/2026 UPI 999.99 9,999.99\n05-Oct-2026 NEFT 9,999.99 9,999.99',
    );
  });

  it('a masked sample still shows the transaction lines the format finds', () => {
    const t = testFormat(fmt(), maskLayout(STATEMENT.join('\n')));
    expect(t).toMatchObject({ fits: true, rows: 3, masked: true });
    expect(t.firstRows[0]).toBe('02/10/2026 UPI/SHOP 999.99 9,999.99');
  });
});
