/**
 * Monthly update > Mutual funds: "Check e-mail for fund statements". Finds the fund statements (CAS) in the household's Gmail that
 * are not yet in the app, opens each with the saved passwords and says, in plain words, what it would change (new funds and when they
 * were bought, funds sold, new transactions, corrected units). Nothing is written until the person presses Apply, which reads the
 * same messages again (the browser only names them) and imports them with the same importer as the automatic job.
 *
 * The mailbox is opened read-only through jobs/statements.ts (the one place that talks to it); the same allowed senders, sender
 * checks and size limit as the automatic scan apply. Server only: it uses the service key (the saved PANs open the statements).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { fundChangeStory, type FundImportDiff, type FundStory, type StoryItem } from '@fwos/core';
import {
  importCasAttachments,
  loadSettings,
  loadStatementCandidates,
  previewCasPdf,
} from '@fwos/data';
import {
  findStatementMail,
  senderDomain,
  sinceDate,
  statementPdfs,
  type MailboxReader,
  type StatementCandidate,
} from '@fwos/ingest';
import { ownAddresses, withStatementMailbox } from './jobs/statements';

export interface StatementPerson {
  ownerId: string;
  name: string;
  story: FundStory;
}

export interface FoundStatement {
  /** the message's Message-ID: what Apply names */
  id: string;
  /** the day it was sent */
  date: string;
  registrar: string;
  /** already in the app (imported earlier, by the automatic job or by hand) */
  applied: boolean;
  /** what it would change, per person; empty when it could not be opened */
  people: StatementPerson[];
  /** why it could not be read, in one line (never a password or a PAN) */
  problem: string | null;
}

export interface FundMailCheck {
  days: number;
  statements: FoundStatement[];
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** The settings the scan uses, and the household's own addresses (forwards from them count). */
async function scanRules(db: SupabaseClient, hh: string) {
  const cfg = (await loadSettings(db, hh)).config;
  const sm = cfg.statementMail;
  return {
    sm,
    own: await ownAddresses(db, hh, cfg.inbox.trustedForwarders),
    maxBytes: Math.round(sm.maxMb * 1_048_576),
  };
}

/** The statement mail since `since`: the same search and envelope checks as the automatic scan (findStatementMail). */
async function candidates(
  mail: MailboxReader,
  rules: { senders: readonly string[]; own: string[]; maxBytes: number },
  since: Date,
): Promise<StatementCandidate[]> {
  return (
    await findStatementMail(mail, {
      senders: rules.senders,
      ownAddresses: rules.own,
      maxBytes: rules.maxBytes,
      since,
    })
  ).candidates;
}

/** What is recorded for these messages already: Message-ID → outcome. */
async function recorded(db: SupabaseClient, hh: string, ids: string[]) {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const r = await db
      .from('inbox_messages')
      .select('message_id, outcome')
      .eq('household_id', hh)
      .in('message_id', ids.slice(i, i + 100));
    for (const row of r.data ?? []) out.set(row.message_id as string, row.outcome as string);
  }
  return out;
}

/** The people of the household by id, for the words. */
async function peopleNames(db: SupabaseClient, hh: string) {
  const r = await db.from('owners').select('id, display_name').eq('household_id', hh);
  return new Map((r.data ?? []).map((o) => [o.id as string, o.display_name as string]));
}

/**
 * Looks through the mailbox for fund statements of the last `days` days and previews those not yet in the app (at most `max`, the
 * newest). Writes nothing. A statement already applied is listed as such, without being opened again.
 */
export async function checkFundMail(
  db: SupabaseClient,
  hh: string,
  gmail: { user: string; pass: string },
  opts: { days?: number; max?: number; today: string },
): Promise<FundMailCheck> {
  const rules = await scanRules(db, hh);
  const days = opts.days ?? rules.sm.regularDays;
  const max = opts.max ?? rules.sm.maxPerRun;
  const names = await peopleNames(db, hh);
  const pans = await loadStatementCandidates(db, hh);
  return withStatementMailbox(gmail, async (mail) => {
    const found = await candidates(
      mail,
      { senders: rules.sm.senders, own: rules.own, maxBytes: rules.maxBytes },
      sinceDate(new Date(), days),
    );
    const seen = await recorded(
      db,
      hh,
      found.map((c) => c.id),
    );
    const statements: FoundStatement[] = [];
    // the newest first on the page; only the newest `max` not yet applied are opened
    let opened = 0;
    for (const c of [...found].reverse()) {
      const base = { id: c.id, date: isoDay(c.head.date), registrar: c.registrar };
      if (seen.get(c.id) === 'applied') {
        statements.push({ ...base, applied: true, people: [], problem: null });
        continue;
      }
      if (opened >= max) continue;
      opened++;
      const msg = await mail.download(c.head.uid);
      if (!msg) continue;
      const got = statementPdfs(c, msg, { senders: rules.sm.senders, maxBytes: rules.maxBytes });
      if ('problem' in got) {
        statements.push({ ...base, applied: false, people: [], problem: got.problem });
        continue;
      }
      const people: StatementPerson[] = [];
      const problems: string[] = [];
      for (const pdf of got.pdfs) {
        const res = await previewCasPdf(db, hh, pdf.content, pans, { today: opts.today });
        if (!res.ok) {
          problems.push(res.detail);
          continue;
        }
        for (const p of res.people ?? [{ ownerId: res.ownerId, diff: res.diff }])
          people.push(personStory(p.ownerId, p.diff, names));
      }
      statements.push({
        ...base,
        registrar: got.registrar,
        applied: false,
        people,
        problem: people.length === 0 ? (problems[0] ?? 'Not a fund statement.') : null,
      });
    }
    // what the check found, for the server's log: dates, registrars and outcomes only
    // eslint-disable-next-line no-console -- one line per check
    console.info(
      `fund statements check: ${found.length} found in ${days} days, newest first: ${statements
        .map(
          (x) =>
            `${x.date} ${x.registrar} ${x.applied ? 'applied' : x.problem ? 'unreadable' : `waiting (${x.people.length} people)`}`,
        )
        .join(
          '; ',
        )}${found.length > statements.length ? `; ${found.length - statements.length} not opened (over ${max})` : ''}`,
    );
    return { days, statements };
  });
}

function personStory(
  ownerId: string,
  diff: FundImportDiff,
  names: Map<string, string>,
): StatementPerson {
  const name = (id: string) => names.get(id) ?? 'someone';
  return {
    ownerId,
    name: name(ownerId),
    story: fundChangeStory(diff.items as StoryItem[], name),
  };
}

export interface FundMailApplied {
  id: string;
  date: string;
  outcome: 'imported' | 'partial' | 'failed' | 'gone';
  /** one line: what was written, or why not */
  text: string;
}

/**
 * Applies the statements named by `ids` (Message-IDs from a check): reads each again from the mailbox, so nothing the browser sends
 * is trusted, imports it as the automatic job does and records it, so no later scan takes it in twice.
 */
export async function applyFundMail(
  db: SupabaseClient,
  hh: string,
  gmail: { user: string; pass: string },
  ids: string[],
  opts: { days: number; today: string; keepSips?: ReadonlySet<string> },
): Promise<FundMailApplied[]> {
  const want = new Set(ids);
  const rules = await scanRules(db, hh);
  return withStatementMailbox(gmail, async (mail) => {
    const found = (
      await candidates(
        mail,
        { senders: rules.sm.senders, own: rules.own, maxBytes: rules.maxBytes },
        sinceDate(new Date(), opts.days),
      )
    ).filter((c) => want.has(c.id));
    const out: FundMailApplied[] = [];
    // oldest first, so a later statement has the last word
    for (const c of found) {
      const date = isoDay(c.head.date);
      const msg = await mail.download(c.head.uid);
      if (!msg) {
        out.push({ id: c.id, date, outcome: 'gone', text: 'The e-mail is no longer there.' });
        continue;
      }
      const got = statementPdfs(c, msg, { senders: rules.sm.senders, maxBytes: rules.maxBytes });
      if ('problem' in got) {
        out.push({ id: c.id, date, outcome: 'failed', text: got.problem });
        continue;
      }
      const res = await importCasAttachments(
        db,
        hh,
        { messageId: c.id, receivedOn: date, attachments: got.pdfs },
        opts.today,
        opts.keepSips?.has(c.id) ? { keepSips: true } : {},
      );
      await db.from('inbox_messages').upsert(
        {
          household_id: hh,
          message_id: c.id,
          received_on: date,
          from_domain: senderDomain(c.head.from),
          subject: c.head.subject.slice(0, 300),
          outcome: res.outcome === 'imported' ? 'applied' : 'needs_review',
          reason: res.reason.slice(0, 300),
          reading: null,
          asset_id: null,
          body_text: '',
          rescan_requested_at: null,
        },
        { onConflict: 'household_id,message_id' },
      );
      out.push({ id: c.id, date, outcome: res.outcome, text: res.reason });
    }
    for (const id of ids)
      if (!found.some((c) => c.id === id))
        out.push({
          id,
          date: '',
          outcome: 'gone',
          text: 'Not found in the mailbox any more (moved to Spam or Trash, or deleted).',
        });
    return out;
  });
}
