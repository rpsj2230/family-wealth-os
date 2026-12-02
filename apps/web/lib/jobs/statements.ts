/**
 * Fund statements from Gmail. Searches the WHOLE mailbox (Gmail's "All Mail", not one label) for messages from the registrars'
 * addresses listed in Settings, reads the PDF statements among them and imports them with the rule-based importer. No AI is used and
 * no AI key is read: this file does not import the AI code at all (a test checks that).
 *
 * Read-only on the mailbox: it is opened with EXAMINE (imapflow `readOnly`), messages are fetched with BODY.PEEK, and only the
 * methods search, fetch and list are called on the connection: nothing that flags, labels, moves, copies, appends or deletes (a test
 * checks the source for those). Only the messages the server finds for "From contains <allowed sender> since <date>" are listed, and
 * only those that pass the checks on their envelope are downloaded.
 *
 * Run by the site (app/api/cron/inbox, after the bank e-mails: the database's timer every 4 hours, and Import > Fund statement > Scan
 * now) and by the GitHub job by hand (workers/src/statements.ts), with the same Gmail app password as the other mail jobs. The rules
 * are in packages/ingest/src/statement-mail.ts and statement-scan.ts and are tested there with a pretend mailbox.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { ImapFlow, type MessageStructureObject } from 'imapflow';
import { simpleParser } from 'mailparser';
import { importCasAttachments, loadSettings } from '@fwos/data';
import {
  lookBackDays,
  maskAddress,
  requestSentence,
  requestState,
  REGISTRAR_LABEL,
  runStatementScan,
  scanLine,
  sinceDate,
  type FullMessage,
  type MailboxReader,
  type MailHead,
  type RequestRegistrar,
  type StatementIo,
} from '@fwos/ingest';

export interface StatementsJobOptions {
  /** a service-role client */
  db: SupabaseClient;
  /** the household's Gmail and its app password */
  gmail: { user: string; pass: string };
  /** run even when the last scan is more recent than Settings allows (run by hand) */
  force?: boolean;
  log: (line: string) => void;
}

const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};

/** The one household of this installation. */
async function onlyHousehold(db: SupabaseClient): Promise<string> {
  const rows = must(await db.from('households').select('id'), 'households');
  if (rows.length !== 1) throw new Error(`Expected exactly one household, found ${rows.length}.`);
  return rows[0]!.id as string;
}

/** Your own addresses: the ones listed in Settings as forwarders and every household member's login address. */
export async function ownAddresses(
  db: SupabaseClient,
  hh: string,
  listed: readonly string[],
): Promise<string[]> {
  const out = new Set<string>(listed.map((x) => x.toLowerCase()));
  const members = must(
    await db.from('household_members').select('user_id').eq('household_id', hh),
    'members',
  );
  for (const m of members) {
    const u = await db.auth.admin.getUserById(m.user_id as string);
    if (u.data.user?.email) out.add(u.data.user.email.toLowerCase());
  }
  return [...out];
}

/** Does the message structure contain a PDF attachment? Only the structure is looked at: nothing is downloaded. */
export function hasPdf(node: MessageStructureObject | undefined): boolean {
  if (!node) return false;
  const name = String(node.dispositionParameters?.filename ?? node.parameters?.name ?? '');
  if (node.type === 'application/pdf' || /\.pdf$/i.test(name)) return true;
  return (node.childNodes ?? []).some(hasPdf);
}

/** Gmail's "All Mail", found by its role (its name depends on the account's language), with the English name as a fallback. */
export async function allMailPath(client: ImapFlow): Promise<string> {
  const boxes = await client.list();
  return boxes.find((b) => b.specialUse === '\\All')?.path ?? '[Gmail]/All Mail';
}

/** The mailbox as the scan sees it: search, headers, download. Nothing else exists on this object. */
export function readerOver(client: ImapFlow): MailboxReader {
  return {
    async search(q) {
      const found = await client.search({ from: q.from, since: q.since }, { uid: true });
      return found || [];
    },
    async heads(uids) {
      const out: MailHead[] = [];
      for (let i = 0; i < uids.length; i += 200) {
        const range = uids.slice(i, i + 200).join(',');
        for await (const m of client.fetch(
          range,
          {
            uid: true,
            envelope: true,
            bodyStructure: true,
            size: true,
            headers: ['authentication-results'],
          },
          { uid: true },
        )) {
          const from = m.envelope?.from?.[0];
          out.push({
            uid: m.uid,
            messageId: m.envelope?.messageId ?? null,
            from: from ? `${from.name ?? ''} <${from.address ?? ''}>` : '',
            subject: m.envelope?.subject ?? '',
            date: m.envelope?.date ? new Date(m.envelope.date) : new Date(0),
            size: m.size ?? 0,
            hasPdf: hasPdf(m.bodyStructure),
            authResults: m.headers ? m.headers.toString('utf8').trim() || null : null,
          });
        }
      }
      return out;
    },
    async download(uid): Promise<FullMessage | null> {
      const m = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (!m || !m.source) return null;
      const p = await simpleParser(m.source);
      return {
        from: p.from?.text ?? '',
        subject: p.subject ?? '',
        text: p.text ?? '',
        date: p.date ?? new Date(),
        attachments: p.attachments
          .filter((a) => /\.pdf$/i.test(a.filename ?? '') || a.contentType === 'application/pdf')
          .map((a) => ({
            filename: a.filename ?? 'attachment.pdf',
            content: new Uint8Array(a.content),
          })),
      };
    },
  };
}

/**
 * Opens the whole mailbox read-only (EXAMINE) for the fund-statement check on the Monthly update page, and hands over the same
 * reader the scan uses: search, headers, download. Nothing else is reachable through it.
 */
export async function withStatementMailbox<T>(
  gmail: { user: string; pass: string },
  fn: (reader: MailboxReader) => Promise<T>,
): Promise<T> {
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: gmail.user, pass: gmail.pass },
    logger: false,
  });
  await client.connect();
  try {
    const path = await allMailPath(client);
    const lock = await client.getMailboxLock(path, { readOnly: true });
    try {
      return await fn(readerOver(client));
    } finally {
      lock.release();
    }
  } finally {
    await client.logout();
  }
}

/** A request for a full statement that has waited longer than the Settings number of days leaves one task, once. */
async function remindLateRequests(
  db: SupabaseClient,
  hh: string,
  waitDays: number,
  today: string,
  log: (line: string) => void,
) {
  const reqs = must(
    await db
      .from('statement_requests')
      .select('id, owner_id, registrar, requested_on, status, task_id')
      .eq('household_id', hh)
      .eq('status', 'asked')
      .is('task_id', null),
    'requests',
  ) as {
    id: string;
    owner_id: string;
    registrar: RequestRegistrar;
    requested_on: string;
    status: 'asked';
  }[];
  if (reqs.length === 0) return;
  const names = new Map(
    (
      must(await db.from('owners').select('id, display_name').eq('household_id', hh), 'people') as {
        id: string;
        display_name: string;
      }[]
    ).map((o) => [o.id, o.display_name]),
  );
  for (const r of reqs) {
    if (requestState({ status: r.status, requestedOn: r.requested_on }, today, waitDays) !== 'late')
      continue;
    const who = names.get(r.owner_id) ?? 'a family member';
    const task = must(
      await db
        .from('tasks')
        .insert({
          household_id: hh,
          title:
            `The fund statement requested from ${REGISTRAR_LABEL[r.registrar]} for ${who} on ${r.requested_on} has not arrived: check the e-mail address given, the spam folder, or ask again (Import > Fund statement)`.slice(
              0,
              300,
            ),
          due_on: today,
        })
        .select('id')
        .single(),
      'reminder task',
    ) as { id: string };
    must(
      await db.from('statement_requests').update({ task_id: task.id }).eq('id', r.id).select('id'),
      'request',
    );
    log(`Reminder task left for a request from ${REGISTRAR_LABEL[r.registrar]}.`);
  }
}

/** What a scan took in: the statements read and written (0 when it did not run: switched off, or not due yet). */
export interface StatementsJobResult {
  imported: number;
}

export async function runStatementsJob(o: StatementsJobOptions): Promise<StatementsJobResult> {
  const { db, log } = o;
  const today = new Date().toISOString().slice(0, 10);
  const hh = await onlyHousehold(db);
  const cfg = (await loadSettings(db, hh)).config;
  const sm = cfg.statementMail;
  await remindLateRequests(db, hh, sm.requestWaitDays, today, log);

  const pending = must(
    await db
      .from('statement_scans')
      .select('id')
      .eq('household_id', hh)
      .not('requested_at', 'is', null)
      .is('started_at', null)
      .limit(1),
    'scan requests',
  ) as { id: string }[];
  const request = pending[0] ?? null;
  const finish = async (id: string, patch: Record<string, unknown>) =>
    must(
      await db
        .from('statement_scans')
        .update({ finished_at: new Date().toISOString(), ...patch })
        .eq('id', id)
        .select('id'),
      'finish scan',
    );

  if (!sm.enabled) {
    log('Gmail statements are switched off in Settings; the mailbox is not touched.');
    if (request)
      await finish(request.id, {
        started_at: new Date().toISOString(),
        ok: false,
        note: 'Gmail statements are switched off in Settings (Gmail statements card), so nothing was read.',
      });
    return { imported: 0 };
  }

  const last = must(
    await db
      .from('statement_scans')
      .select('finished_at, ok')
      .eq('household_id', hh)
      .not('finished_at', 'is', null)
      .order('finished_at', { ascending: false })
      .limit(20),
    'earlier scans',
  ) as { finished_at: string; ok: boolean | null }[];
  const lastOk = last.find((s) => s.ok === true) ?? null;
  const forced = !!o.force;
  if (!request && !forced && last[0]) {
    const hours = (Date.now() - Date.parse(last[0].finished_at)) / 3_600_000;
    if (hours < sm.minGapHours) {
      log(
        `Last scan finished ${hours.toFixed(1)} hours ago (Settings: not more often than every ${sm.minGapHours}). Nothing to do.`,
      );
      return { imported: 0 };
    }
  }

  // the first scan, or one after a long gap, looks far back; the regular ones a short way
  const daysSinceOk = lastOk
    ? (Date.now() - Date.parse(lastOk.finished_at)) / 86_400_000
    : Infinity;
  const days = lookBackDays(!lastOk || daysSinceOk > sm.regularDays, sm);
  const since = sinceDate(new Date(), days);
  const startedAt = new Date().toISOString();
  // only a masked form of the address is kept, so the app can say which mailbox it reads
  const mailbox = maskAddress(o.gmail.user);
  const trigger = request ? 'requested' : forced ? 'manual' : 'schedule';
  let scanId: string;
  if (request) {
    scanId = request.id;
    must(
      await db
        .from('statement_scans')
        .update({ started_at: startedAt, look_back_days: days, mailbox })
        .eq('id', scanId)
        .select('id'),
      'start scan',
    );
  } else {
    scanId = (
      must(
        await db
          .from('statement_scans')
          .insert({
            household_id: hh,
            trigger,
            started_at: startedAt,
            look_back_days: days,
            mailbox,
          })
          .select('id')
          .single(),
        'start scan',
      ) as { id: string }
    ).id;
  }

  const names = new Map(
    (
      must(await db.from('owners').select('id, display_name').eq('household_id', hh), 'people') as {
        id: string;
        display_name: string;
      }[]
    ).map((o) => [o.id, o.display_name]),
  );
  const io: StatementIo = {
    async seen(messageId) {
      const r = must(
        await db
          .from('inbox_messages')
          .select('outcome')
          .eq('household_id', hh)
          .eq('message_id', messageId)
          .limit(1),
        'seen check',
      ) as { outcome: 'applied' | 'needs_review' | 'ignored' | 'error' }[];
      return r[0] ? { outcome: r[0].outcome } : null;
    },
    async record(row) {
      must(
        await db.from('inbox_messages').upsert(
          {
            household_id: hh,
            message_id: row.messageId,
            received_on: row.receivedOn,
            from_domain: row.fromDomain,
            subject: row.subject,
            outcome: row.outcome,
            reason: row.reason,
            reading: row.reading,
            asset_id: row.assetId,
            body_text: row.bodyText,
            rescan_requested_at: null,
          },
          { onConflict: 'household_id,message_id' },
        ),
        'log message',
      );
    },
    async importPdf(m) {
      const r = await importCasAttachments(db, hh, m, today);
      return {
        outcome: r.outcome,
        reason: r.reason,
        people: r.ownerIds.map((id) => names.get(id) ?? 'someone'),
        funds: r.funds,
        transactions: r.transactions,
      };
    },
  };

  const own = await ownAddresses(db, hh, cfg.inbox.trustedForwarders);
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: o.gmail.user, pass: o.gmail.pass },
    logger: false,
  });
  // what the scan took in; set once the scan has finished (a failed scan throws)
  let imported: number;
  try {
    await client.connect();
    let report;
    try {
      const path = await allMailPath(client);
      // EXAMINE, not SELECT: the server itself refuses any change to this mailbox for as long as it is open
      const lock = await client.getMailboxLock(path, { readOnly: true });
      try {
        report = await runStatementScan(readerOver(client), io, {
          senders: sm.senders,
          ownAddresses: own,
          since,
          maxBytes: Math.round(sm.maxMb * 1_048_576),
          maxPerRun: sm.maxPerRun,
          retryFailed: trigger === 'requested' || trigger === 'manual',
        });
      } finally {
        lock.release();
      }
    } finally {
      await client.logout();
    }
    log(
      `Gmail statements (${trigger}, looked back ${days} days): ${scanLine(report)}; ${report.skipped} already handled.`,
    );
    for (const l of report.lines) log(` - ${l}`);
    imported = report.imported;
    await finish(scanId, {
      ok: true,
      found: report.found,
      imported: report.imported,
      skipped: report.skipped,
      problems: report.problems,
      note: scanLine(report).slice(0, 500),
      detail: report.items.slice(0, 60),
    });
  } catch (e) {
    const msg = (e as Error).message.slice(0, 400);
    await finish(scanId, { ok: false, note: `The scan stopped: ${msg}` }).catch(() => undefined);
    throw e;
  }
  // a plain sentence about the open requests, for the log
  const open = must(
    await db
      .from('statement_requests')
      .select('owner_id, registrar, requested_on, status')
      .eq('household_id', hh)
      .eq('status', 'asked'),
    'requests',
  ) as { owner_id: string; registrar: RequestRegistrar; requested_on: string; status: 'asked' }[];
  for (const r of open)
    log(
      requestSentence(
        {
          owner: names.get(r.owner_id) ?? 'someone',
          registrar: r.registrar,
          requestedOn: r.requested_on,
        },
        requestState({ status: r.status, requestedOn: r.requested_on }, today, sm.requestWaitDays),
        sm.requestWaitDays,
        (d) => d,
      ),
    );
  return { imported };
}
