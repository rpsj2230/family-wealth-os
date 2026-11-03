/**
 * Statement formats you can change (Settings > Statement passwords > Statement formats): for one bank's PDF statement, the words that
 * mark it as that bank's, where its table of transactions starts and ends, the lines to leave out, the order of day and month in its
 * dates, and whether a narration runs on below the date line or starts above it. The statement reader (readStatementText) then reads
 * the lines the format keeps, by the same rules as always: a line that starts with a date and ends with money is a transaction, and
 * the balance moving from one line to the next says what moved. A statement no format fits is read by those rules alone.
 *
 * Kept with each statement that could not be read: its layout with every digit masked (maskLayout), so a format can be made from it
 * on the page without anyone seeing an amount or an account number. Pure.
 */
import {
  TABLE_OF_DEPOSITS,
  readBankStatement,
  readStatementText,
  statementFileKind,
  statementPeriod,
  type BankStatement,
} from './bank-statement';
import { casPdfText } from './cas-pdf';
import { maskedAccountTail } from './bank-statement-mail';

export interface StatementFormat {
  id: string;
  /** the bank it is for, as you call it ("HDFC Bank") */
  bank: string;
  name: string;
  /** words that all appear in the first lines of this bank's statement (any case); none means the format is never picked */
  identify: string[];
  /** words of the line the transactions start after (the table's heading); null to start at the top */
  tableStart: string | null;
  /**
   * words of the line the transactions end at (a page footer, a total, a closing balance): several, with a comma between them; the
   * table goes on after the next line with its heading. Null to read to the end.
   */
  tableEnd: string | null;
  /** lines with any of these words are left out (a page heading repeated on every page, a footer) */
  skip: string[];
  /**
   * words of the line each account's part starts at, when one PDF carries several accounts (Equitas prints "Statement for Account
   * No." before each): every part is read, and saved on its own account; null for a statement of one account
   */
  accountStart?: string | null;
  /** the order of the numbers in its dates: day-month-year (India) or month-day-year */
  dateOrder: 'dmy' | 'mdy';
  /**
   * how a narration longer than one line is printed: running on below the date line (most banks), starting above it, or around it
   * (the cell is centred on the date line: some of its lines above, some below)
   */
  wrap: 'after' | 'before' | 'around';
  enabled: boolean;
  /** a statement in this format (its text, digits masked or not) to test the format against */
  sample: string;
  /** one the app ships with (shown on the page; a saved copy of yours takes its place) */
  builtIn?: boolean;
  /** yours, in place of this built-in one */
  replaces?: string | null;
}

export const FORMAT_LIMITS = {
  words: 12,
  wordLength: 80,
  sample: 20_000,
};

/** The words of a comma-separated list, trimmed, without empties or repeats. */
export function formatWords(s: string): string[] {
  return [
    ...new Set(
      s
        .split(/[,\n]/)
        .map((w) => w.trim().replace(/\s+/g, ' '))
        .filter((w) => w.length > 0)
        .map((w) => w.slice(0, FORMAT_LIMITS.wordLength)),
    ),
  ].slice(0, FORMAT_LIMITS.words);
}

/**
 * Whether a line has a phrase, in any case. In a phrase "#" stands for one digit and "*" for any text, so a phrase can be written
 * from a masked layout: "Page * of", "+## ###-".
 */
const phraseCache = new Map<string, RegExp>();
function phraseRe(words: string): RegExp {
  let re = phraseCache.get(words);
  if (!re) {
    const src = words
      .split('')
      .map((c) =>
        c === '#' ? '\\d' : c === '*' ? '.*?' : c.replace(/[.+?^${}()|[\]\\/-]/g, '\\$&'),
      )
      .join('');
    re = new RegExp(src, 'i');
    phraseCache.set(words, re);
  }
  return re;
}
const has = (line: string, words: string) => phraseRe(words).test(line);
/** a phrase box that may hold several phrases, a comma between them */
const anyOf = (line: string, words: string | null | undefined) =>
  !!words && formatWords(words).some((w) => has(line, w));

/** What is wrong with a format, in words; [] when it can be saved. */
export function formatProblems(
  f: Pick<StatementFormat, 'bank' | 'name' | 'identify' | 'sample'>,
): string[] {
  const out: string[] = [];
  if (f.bank.trim().length < 2) out.push('Say which bank this format is for.');
  if (f.name.trim().length < 2) out.push('Give the format a name.');
  if (f.identify.length === 0)
    out.push(
      'Add at least one phrase the statement always prints (the bank’s name as it appears on the statement), so the format is used only for it.',
    );
  if (f.sample.length > FORMAT_LIMITS.sample)
    out.push('The sample is too long: keep its first pages.');
  return out;
}

/** The first enabled format whose words all appear in the statement's first 120 lines; null when none does. */
export function pickFormat(
  textLines: readonly string[],
  formats: readonly StatementFormat[],
): StatementFormat | null {
  const top = textLines.slice(0, 120).join('\n');
  return (
    formats.find(
      (f) => f.enabled && f.identify.length > 0 && f.identify.every((w) => has(top, w)),
    ) ?? null
  );
}

const LEAD_NUM_DATE = /^(\s*)(\d{1,2})([/\-. ])(\d{1,2})([/\-. ])(\d{4}|\d{2})(?!\d)/;
const LEAD_ANY_DATE = /^\s*(\d{1,2}[/\-. ](?:\d{1,2}|[A-Za-z]{3,4})[/\-. ,]*(?:\d{4}|\d{2}))(?!\d)/;
const MONEY = /(?:\d{1,3}(?:,\d{2,3})+|\d+)\.\d{2}/;
/** a line of the table that starts with a date and carries money */
const isRow = (l: string) => LEAD_ANY_DATE.test(l) && MONEY.test(l);

const DATE_SRC = String.raw`\d{1,2}[/\-. ](?:\d{1,2}|[A-Za-z]{3,4})[/\-. ,]*(?:\d{4}|\d{2})(?!\d)`;
/** a line's dates as printed at its start: the transaction date, a time, a value date */
const LEAD_DATES = new RegExp(
  String.raw`^\s*${DATE_SRC}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?(?:\s+${DATE_SRC})?`,
);
const CARRIED = /opening balance|brought forward|\bb\/f\b|balance b\/f|carried forward|\bc\/f\b/i;

/** A date line with narration put in: words from above after its dates, words from below before its first amount. */
function withNarration(line: string, above: string[], below: string[]): string {
  if (!above.length && !below.length) return line;
  const lead = LEAD_DATES.exec(line)?.[0] ?? '';
  const rest = line.slice(lead.length);
  const money = MONEY.exec(rest);
  const mid = money ? rest.slice(0, money.index) : rest;
  const tail = money ? rest.slice(money.index) : '';
  return [lead.trimEnd(), ...above, mid.trim(), ...below, tail]
    .filter((x) => x.length > 0)
    .join(' ');
}

/**
 * A narration printed around its date line (the cell centred on it): the loose lines between two transactions are shared, the
 * first half (rounded up) to the one above, the rest to the one below. A balance carried forward takes none.
 */
function joinAround(table: readonly string[]): string[] {
  const out: string[] = [];
  const parts: { above: string[]; below: string[] }[] = [];
  let prev = -1;
  let pending: string[] = [];
  const settle = (next: number) => {
    const k = pending.length;
    const up = prev >= 0 ? (next >= 0 ? Math.ceil(k / 2) : k) : 0;
    if (prev >= 0) parts[prev]!.below.push(...pending.slice(0, up));
    if (next >= 0) parts[next]!.above.push(...pending.slice(up));
    pending = [];
  };
  for (const l of table) {
    const isMoney = MONEY.test(l);
    if (!isMoney) {
      if (l.trim()) pending.push(l.trim());
      continue;
    }
    const txn = LEAD_ANY_DATE.test(l) && !CARRIED.test(l);
    out.push(l);
    parts.push({ above: [], below: [] });
    settle(txn ? out.length - 1 : -1);
    prev = txn ? out.length - 1 : -1;
  }
  settle(-1);
  return out.map((l, i) => withNarration(l, parts[i]!.above, parts[i]!.below));
}

/**
 * The lines of the table: from the line after its heading to the line before its end; again after each heading printed later. A table
 * of deposits printed after the transactions ends it for good.
 */
function tableLines(kept: readonly string[], f: StatementFormat, start: number): string[] {
  const out: string[] = [];
  let i = start;
  for (;;) {
    let end = kept.findIndex(
      (l, j) =>
        j >= i &&
        (anyOf(l, f.tableEnd) ||
          (TABLE_OF_DEPOSITS.test(l) && out.concat(kept.slice(i, j)).some(isRow))),
    );
    if (end < 0) end = kept.length;
    out.push(...kept.slice(i, end).filter((l) => !anyOf(l, f.tableStart)));
    if (end >= kept.length || !f.tableStart || TABLE_OF_DEPOSITS.test(kept[end]!)) break;
    const again = kept.findIndex((l, j) => j > end && anyOf(l, f.tableStart));
    if (again < 0) break;
    i = again + 1;
  }
  return out;
}

/**
 * The lines the reader should read, by the format: the heading block (for the period, the account number and the opening balance),
 * then the table between its start and its end (again on every page that prints the heading), without the lines to leave out; dates
 * turned to day-month-year; a narration printed above or around its date line put on it.
 */
export function applyFormat(textLines: readonly string[], f: StatementFormat): string[] {
  const kept = textLines.filter((l) => !f.skip.some((w) => has(l, w)));

  let start = 0;
  if (f.tableStart) {
    const at = kept.findIndex((l) => anyOf(l, f.tableStart));
    if (at >= 0) start = at + 1;
  }
  // the heading block keeps no line that starts with a date and carries money, so nothing above the table is read as a transaction;
  // the period ("01/10/2026 to 31/10/2026") and an opening balance written there are kept
  const head = kept
    .slice(0, start)
    .filter(
      (l) => !LEAD_ANY_DATE.test(l) || !MONEY.test(l) || /opening|brought forward|b\/f/i.test(l),
    );
  let table = tableLines(kept, f, start);
  if (f.dateOrder === 'mdy')
    table = table.map((l) =>
      l.replace(
        LEAD_NUM_DATE,
        (_m, sp: string, a: string, s1: string, b: string, s2: string, y: string) =>
          `${sp}${b}${s1}${a}${s2}${y}`,
      ),
    );
  if (f.wrap === 'before') {
    const out: string[] = [];
    let pending: string[] = [];
    for (const l of table) {
      const m = LEAD_ANY_DATE.exec(l);
      if (!m) {
        if (l.trim() && !MONEY.test(l)) pending.push(l.trim());
        else out.push(l);
        continue;
      }
      out.push(withNarration(l, pending, []));
      pending = [];
    }
    table = out;
  } else if (f.wrap === 'around') table = joinAround(table);
  // what follows the table (a closing balance, a summary) is not read: some print a closing balance that would look like a line
  return [...head, ...table];
}

/**
 * Reads a PDF statement's text: by the first format that fits, else by the standard rules. A format that finds no line while the
 * standard rules find some gives way to them, with a warning, so a format that has gone stale never loses a statement.
 */
export function readStatementWithFormats(
  textLines: string[],
  formats: readonly StatementFormat[] = [],
): BankStatement & { formatName: string | null } {
  return readOne(textLines, pickFormat(textLines, formats));
}

function readOne(
  textLines: string[],
  f: StatementFormat | null,
): BankStatement & { formatName: string | null } {
  const plain = () => readStatementText(textLines);
  if (!f) return { ...plain(), formatName: null };
  const byFormat = readStatementText(applyFormat(textLines, f));
  if (byFormat.lines.length > 0) return { ...byFormat, formatName: f.name };
  const fallback = plain();
  if (fallback.lines.length > 0)
    return {
      ...fallback,
      formatName: null,
      warnings: [
        ...fallback.warnings,
        `The format "${f.name}" found no lines in this statement; it was read by the standard rules. Check the format.`,
      ],
    };
  return { ...byFormat, formatName: f.name };
}

/**
 * The parts of a statement that carries several accounts, by its format's account start (Equitas prints every account of a customer
 * in one PDF): each part from its start line to the next, read on its own. The heading above the first part (the customer, the holder's
 * name) is each part's header too, so the holder is checked on every account. One part when the format has no account start, or the
 * statement shows one account.
 */
export function readStatementParts(
  textLines: string[],
  formats: readonly StatementFormat[] = [],
): (BankStatement & { formatName: string | null })[] {
  const f = pickFormat(textLines, formats);
  // a part starts where the line names an account other than the part before it (a page of the same account prints it again)
  const number = (l: string) => /\d{6,}/.exec(l)?.[0] ?? l;
  const starts: number[] = [];
  if (f?.accountStart)
    for (const [i, l] of textLines.entries())
      if (
        anyOf(l, f.accountStart) &&
        (starts.length === 0 || number(textLines[starts[starts.length - 1]!]!) !== number(l))
      )
        starts.push(i);
  if (!f || starts.length < 2) return [readOne(textLines, f)];
  const header = textLines.slice(0, Math.min(starts[0]!, 40)).join('\n').slice(0, 4000);
  return starts.map((at, k) => {
    const part = readOne(textLines.slice(at, starts[k + 1] ?? textLines.length), f);
    return { ...part, header: `${header}\n${part.header ?? ''}`.slice(0, 4000) };
  });
}

/** A format tried on its sample: what it reads, to show before saving. */
export interface FormatTest {
  /** the format fits the sample (its words are there) */
  fits: boolean;
  lines: number;
  from: string | null;
  to: string | null;
  /** the statement's printed period, when found */
  period: string | null;
  /** lines whose balance does not follow from the one before */
  breaks: number;
  warnings: string[];
  /** the first lines read, to check by eye */
  first: { date: string; narration: string; amount: number; balance: number | null }[];
  /** lines in the table that start with a date and carry money: what a masked sample can still show */
  rows: number;
  /** the first of those lines, as printed */
  firstRows: string[];
  /** the sample's amounts are masked (all 9s): what moved cannot be checked */
  masked: boolean;
}

export function testFormat(f: StatementFormat, sample: string): FormatTest {
  const textLines = sample.replace(/\r\n?/g, '\n').split('\n');
  const fits = pickFormat(textLines, [{ ...f, enabled: true }]) !== null;
  const applied = applyFormat(textLines, f);
  const s = readStatementText(applied);
  const p = statementPeriod(applied.slice(0, 40).join('\n'));
  const tableRows = applied.filter((l) => LEAD_ANY_DATE.test(l) && MONEY.test(l));
  const amounts = sample.match(/(?:\d{1,3}(?:,\d{2,3})+|\d+)\.\d{2}/g) ?? [];
  return {
    rows: tableRows.length,
    firstRows: tableRows.slice(0, 6).map((l) => l.trim().slice(0, 140)),
    masked: amounts.length > 0 && amounts.every((a) => /^[9,.]+$/.test(a)),
    fits,
    lines: s.lines.length,
    from: s.from,
    to: s.to,
    period: p ? `${p.from} to ${p.to}` : null,
    breaks: s.breaks,
    warnings: s.warnings,
    first: s.lines.slice(0, 6).map((l) => ({
      date: l.date,
      narration: l.narration.slice(0, 80),
      amount: Math.round((l.credit - l.debit) * 100) / 100,
      balance: l.balance,
    })),
  };
}

/**
 * A statement's layout with its amounts and numbers masked: the shape of its lines (where the dates, the amounts and the words sit)
 * without an amount, a balance or an account number. The dates are kept, so the layout can be tested; every other digit becomes 9.
 * Kept with a statement that could not be read, to make a format from.
 */
export function maskLayout(text: string, maxLines = 90, maxChars = 6000): string {
  // a date as statements print it: 02/10/2026, 02-10-26, 02.10.2026 (four-digit year), 02-Oct-2026, 02 Oct 26
  const DATE =
    /\b(?:\d{1,2}[/-]\d{1,2}[/-](?:\d{4}|\d{2})|\d{1,2}\.\d{1,2}\.\d{4}|\d{1,2}[ -/]?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[ -/,]*(?:\d{4}|\d{2}))\b/gi;
  // every digit becomes 9, except the last four of a long number (an account or customer number shows as 999999991234, as banks print
  // them masked): enough to tell which account it is
  const digits = (t: string) =>
    t.replace(/\d+/g, (run) =>
      run.length >= 8 ? '9'.repeat(run.length - 4) + run.slice(-4) : '9'.repeat(run.length),
    );
  const mask = (l: string) => {
    let out = '';
    let at = 0;
    for (const m of l.matchAll(DATE)) {
      out += digits(l.slice(at, m.index)) + m[0];
      at = m.index! + m[0].length;
    }
    return out + digits(l.slice(at));
  };
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.trim().length > 0)
    .slice(0, maxLines)
    .map(mask)
    .join('\n')
    .slice(0, maxChars);
}

/**
 * Opens and reads any statement file, as readBankStatement does, with the formats for a PDF: the first format that fits, else the
 * standard rules. A PDF that yields no line also returns its layout with every digit masked, to make a format from.
 */
export async function readBankStatementWithFormats(
  bytes: Uint8Array,
  password: string | undefined,
  formats: readonly StatementFormat[],
): Promise<
  BankStatement & {
    formatName: string | null;
    maskedLayout?: string;
    accountTail?: string | null;
    /** a PDF of several accounts: each account's part, read on its own (the statement itself is the first) */
    parts?: (BankStatement & { formatName: string | null })[];
  }
> {
  if (statementFileKind(bytes) !== 'pdf')
    return { ...(await readBankStatement(bytes, password)), formatName: null };
  const text = await casPdfText(bytes, password);
  const parts = readStatementParts(text.split('\n'), formats);
  // kept with the statement only when it is not imported (no line read, or no account it fits)
  return {
    ...parts[0]!,
    maskedLayout: maskLayout(text),
    accountTail: maskedAccountTail(text),
    ...(parts.length > 1 ? { parts } : {}),
  };
}
