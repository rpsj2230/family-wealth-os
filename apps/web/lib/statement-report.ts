/**
 * The statements report on Bank emails > Statements: every statement that came by e-mail, the banks' (logged by the inbox job,
 * each with a reason starting "Bank statement") and the fund statements (CAS, logged by the statement scan), with what happened and,
 * for one that was not read, what to do. Statements are read by rule first; one that was not read is tried again on every
 * run, so it goes in by itself once what it waits for is added. One whose layout the rules do not know has its balance read by the AI and
 * is listed here, so a rule can be written for it. Pure.
 */
export type StatementStatus = 'read' | 'password' | 'account' | 'format' | 'other';

export interface StatementReportRow {
  /** the day the e-mail came, YYYY-MM-DD */
  date: string;
  kind: 'bank' | 'fund';
  /** the bank or registrar it came from */
  from: string;
  /** whose it was, when known (fund statements) */
  person: string | null;
  status: StatementStatus;
  /** what happened, in the job's own words */
  what: string;
  /** what to do about it; null when it was read */
  todo: string | null;
  /** the logged e-mail that kept this statement's layout (digits masked), to make a format from */
  layoutId?: string;
}

export const STATUS_LABEL: Record<StatementStatus, string> = {
  read: 'Read',
  password: 'Password missing',
  account: 'Account not found',
  format: 'Format not known yet',
  other: 'Not read',
};

/** Why a statement was not read, from the job's reason. */
export function statementStatus(reason: string, read: boolean): StatementStatus {
  if (read) return 'read';
  if (/password|could not open|protected/i.test(reason)) return 'password';
  if (
    /no account ending|no account at|not on record|which account|is not the account/i.test(reason)
  )
    return 'account';
  if (/no transaction lines|could not be read|not a statement|layout|format/i.test(reason))
    return 'format';
  return 'other';
}

const TODO: Record<
  Exclude<StatementStatus, 'read'>,
  (kind: 'bank' | 'fund', from: string) => string
> = {
  password: (kind, from) =>
    kind === 'bank'
      ? `Save the password ${from} gives this person's statement under Settings → Statement passwords.`
      : 'Save the password of this fund statement under Settings → Statement passwords (Fund statements row), or ask for it again with your PAN as the password.',
  account: () =>
    'Add the account, or its last four digits, on the Accounts page (Edit → More details).',
  format: () =>
    'The rules do not know this layout yet. It is kept and tried again on every run; once its format is added (Settings → Statement passwords → Statement formats) it goes in by itself.',
  other: () => 'Open it under Bank emails to see the whole e-mail.',
};

/** The banks' statement e-mails, from the inbox log. */
export function bankStatementRows(
  msgs: readonly {
    receivedOn: string;
    bank: string;
    outcome: string;
    reason: string | null;
    /** the logged e-mail's id, when it kept the statement's layout */
    layoutId?: string | null;
  }[],
): StatementReportRow[] {
  return msgs
    .filter((m) => /^Bank statement/.test(m.reason ?? ''))
    .map((m) => {
      const reason = m.reason ?? '';
      // the rules did not know its layout and the AI read its balance only: listed so a rule is written for it
      if (/^Bank statement read by AI/.test(reason))
        return {
          date: m.receivedOn,
          kind: 'bank' as const,
          from: m.bank,
          person: null,
          status: 'format' as const,
          what: `Balance read by AI; its lines were not read. ${reason.replace(/^Bank statement read by AI \([^)]*\):\s*/, '')}`,
          todo: TODO.format('bank', m.bank),
          ...(m.layoutId ? { layoutId: m.layoutId } : {}),
        };
      const read = m.outcome === 'applied' || !/^Bank statement not read/.test(reason);
      const status = statementStatus(reason, read && m.outcome !== 'needs_review');
      return {
        date: m.receivedOn,
        kind: 'bank' as const,
        from: m.bank,
        person: null,
        status,
        what: reason.replace(/^Bank statement( not read)?:\s*/, ''),
        todo: status === 'read' ? null : TODO[status]('bank', m.bank),
        ...(m.layoutId && status !== 'read' ? { layoutId: m.layoutId } : {}),
      };
    });
}

/** The fund statements, from the statement scans (newest scan first); one row per statement, the latest word on it. */
export function fundStatementRows(
  scans: readonly {
    items: readonly {
      date: string;
      registrar: string;
      person: string | null;
      outcome: string;
      text: string;
    }[];
  }[],
): StatementReportRow[] {
  const seen = new Set<string>();
  const out: StatementReportRow[] = [];
  for (const s of scans)
    for (const i of s.items) {
      if (i.outcome === 'ignored') continue;
      const key = `${i.date}|${i.registrar}|${i.person ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const status = statementStatus(i.text, i.outcome === 'imported');
      out.push({
        date: i.date,
        kind: 'fund',
        from: i.registrar,
        person: i.person,
        status,
        what: i.text,
        todo: status === 'read' ? null : TODO[status]('fund', i.registrar),
      });
    }
  return out;
}

/** Problems first (newest first), then the statements that were read. */
export function statementReport(rows: readonly StatementReportRow[]): {
  problems: StatementReportRow[];
  read: StatementReportRow[];
} {
  const newest = (a: StatementReportRow, b: StatementReportRow) => b.date.localeCompare(a.date);
  return {
    problems: rows.filter((r) => r.status !== 'read').sort(newest),
    read: rows.filter((r) => r.status === 'read').sort(newest),
  };
}

/** One sender's statements: how many came, were read, and were not; and the day the latest came. */
export interface StatementSender {
  from: string;
  kind: 'bank' | 'fund';
  came: number;
  read: number;
  notRead: number;
  last: string;
  /** what the latest one that was not read waits for */
  waitsFor: StatementStatus | null;
}

/** The statements by bank or registrar, the ones with something not read first, then by name. Pure. */
export function statementsBySender(rows: readonly StatementReportRow[]): StatementSender[] {
  const by = new Map<string, StatementSender>();
  for (const r of [...rows].sort((a, b) => b.date.localeCompare(a.date))) {
    const key = `${r.kind}|${r.from}`;
    const s =
      by.get(key) ??
      by
        .set(key, {
          from: r.from,
          kind: r.kind,
          came: 0,
          read: 0,
          notRead: 0,
          last: r.date,
          waitsFor: null,
        })
        .get(key)!;
    s.came++;
    if (r.status === 'read') s.read++;
    else {
      s.notRead++;
      s.waitsFor ??= r.status;
    }
  }
  return [...by.values()].sort(
    (a, b) => Number(b.notRead > 0) - Number(a.notRead > 0) || a.from.localeCompare(b.from),
  );
}
