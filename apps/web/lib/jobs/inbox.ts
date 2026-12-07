/**
 * Reads the forwarded-bank-email label in Gmail over IMAP (and bank mail found by the banks' own addresses), turns balance alerts and
 * statements into balance readings, statement lines and imports, and records them; the rules and safety checks live in @fwos/ingest
 * and are tested there. Uses the same Gmail app password as the daily summary; IMAP must be switched on in Gmail.
 *
 * One function, run by the site (app/api/cron/inbox: the database's timer every 4 hours and "Check bank mail now") and by the GitHub
 * job (workers/src/inbox.ts), so both do exactly the same. Messages already handled are skipped, so a run that meets another does no
 * harm; the site also lets only one run at a time. The log carries counts and the banks' subjects' kinds, never an amount.
 *
 * A run reads the label by each message's envelope first and downloads only the messages it reads (new ones, Read again, and the few
 * kinds read again: inbox-seen.ts), so a run with no new mail costs a few small requests rather than decoding every message of the
 * last five weeks.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { extractText, getDocumentProxy } from 'unpdf';
import { addDaysIso } from '@fwos/core';
import {
  PROVIDER_SHORT,
  bankSearchTerms,
  bankSenderOf,
  runInbox,
  type AiAttempt,
  type InboxIo,
  type InboxMessage,
  type KnownAccount,
} from '@fwos/ingest';
import {
  aiChainFor,
  importCasAttachments,
  importTaxFile,
  importBankStatementMail,
  loadAlertTemplates,
  loadOpenDeposits,
  loadSettings,
  settleDepositPayout,
  rebuildStatementMoves,
  rebuildSnapshots,
  saveAlertLine,
} from '@fwos/data';
import { RUN_HOURS_UTC } from '../gmail-statements';
import {
  handledOnRecord,
  messageIdOf,
  retryStatementsNow,
  splitLabel,
  type LabelHead,
  type MessageOnRecord,
} from './inbox-seen';

export interface InboxJobOptions {
  /** a service-role client */
  db: SupabaseClient;
  /** the household's Gmail and its app password */
  gmail: { user: string; pass: string };
  /** how many days back to look (messages already handled are skipped) */
  days?: number;
  /**
   * Try again the bank statements that were not read. By default only in the first scheduled run of the day (inbox-seen.ts); the
   * site sets it when Check bank mail now was pressed, and a run by hand sets it too.
   */
  retryStatements?: boolean;
  log: (line: string) => void;
}

/** At most this many message IDs in one look-up of what is on record (they go in the request's address). */
const ID_BATCH = 100;
/** At most this many messages in one fetch from the mailbox. */
const FETCH_BATCH = 200;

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

const stripHtml = (h: string) =>
  h
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

export async function runInboxJob(o: InboxJobOptions): Promise<{
  ok: boolean;
  seen: number;
  applied: number;
  errors: number;
  /** whether the run wrote anything that the fund and statement follow-ups read: a balance, a statement line, a deposit paid back */
  changed: boolean;
}> {
  const { db, log } = o;
  const today = new Date().toISOString().slice(0, 10);
  const retry = {
    retryStatements:
      o.retryStatements ??
      retryStatementsNow({
        byHand: false,
        now: new Date(),
        firstRunHourUtc: RUN_HOURS_UTC[0],
        nextRunHourUtc: RUN_HOURS_UTC[1],
      }),
  };
  const logAiFailure = (a: AiAttempt) => log(`AI: ${a.brief}${a.detail ? ` - ${a.detail}` : ''}`);
  const hh = await onlyHousehold(db);
  const settings = must(
    await db
      .from('integration_settings')
      .select('inbox_label')
      .eq('household_id', hh)
      .maybeSingle(),
    'settings',
  ) as { inbox_label: string } | null;
  const label = settings?.inbox_label ?? 'FWOS/Inbox';
  // the AI keys that are switched on, first choice first: when one fails the next is asked, and a key that was refused is not
  // asked again in this run. Each key's model is checked when it is first needed (providers retire models without notice).
  const ai = await aiChainFor(db, hh, 'service', { onFailure: logAiFailure });
  log(
    ai.paused
      ? 'AI: paused by the server-time guard (statements and unfamiliar e-mails are not read until the month starts again).'
      : ai.empty
        ? 'AI: no key is switched on (statements and unfamiliar e-mails are not read).'
        : `AI keys, in order: ${ai.keys.map((k) => PROVIDER_SHORT[k.provider]).join(', ')}.`,
  );

  let alertLines = 0;
  let settledDeposits = 0;
  const io: InboxIo = {
    async accounts() {
      const assets = must(
        await db
          .from('assets')
          .select('id, type, currency, identifier_last4, institution_id, owner_id')
          .eq('household_id', hh)
          .in('type', ['bank_account', 'third_party_held']),
        'assets',
      );
      const inst = new Map(
        must(
          await db.from('institutions').select('id, name').eq('household_id', hh),
          'institutions',
        ).map((i) => [i.id as string, i.name as string]),
      );
      return assets.map((a): KnownAccount => ({
        assetId: a.id as string,
        institution: inst.get(a.institution_id as string) ?? '',
        last4: (a.identifier_last4 as string | null) ?? null,
        currency: a.currency as string,
        type: a.type as string,
        ownerId: a.owner_id as string,
      }));
    },
    // a deposit the bank says it paid back is settled here: the movement into the account and the status "matured"
    deposits: () => loadOpenDeposits(db, hh),
    async settleDeposit({ depositId, accountId, on, amount, note }) {
      const r = await settleDepositPayout(db, hh, {
        depositId,
        accountId,
        on,
        amount,
        source: 'email',
        note,
      });
      if (r === 'settled') settledDeposits++;
      return r;
    },
    async latestObservation(assetId) {
      const r = must(
        await db
          .from('observations')
          .select('amount, as_of, source, received_at')
          .eq('asset_id', assetId)
          .is('superseded_by', null)
          .order('as_of', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(1),
        'latest observation',
      );
      return r[0]
        ? {
            amount: Number(r[0].amount),
            asOf: r[0].as_of as string,
            source: (r[0].source as string | null) ?? null,
            receivedAt: (r[0].received_at as string | null) ?? null,
          }
        : null;
    },
    async alreadySeen(messageId) {
      const r = await db
        .from('inbox_messages')
        .select('outcome, reason, subject, reading, resolved_at')
        .eq('household_id', hh)
        .eq('message_id', messageId)
        .limit(1);
      if (r.error) throw new Error(`seen check: ${r.error.message}`);
      const row = (r.data ?? [])[0] as MessageOnRecord | undefined;
      // the kinds read again (a balance no account matched, a deposit's payout, a statement not read): inbox-seen.ts
      return row ? handledOnRecord(row, retry) : false;
    },
    async bankStatementImport(m) {
      const r = await importBankStatementMail(db, hh, {
        messageId: m.messageId,
        receivedOn: m.receivedOn,
        from: m.from,
        ...(m.to ? { to: m.to } : {}),
        attachments: m.attachments.filter(
          (a) => /\.pdf$/i.test(a.filename) || /\.(csv|xlsx?)$/i.test(a.filename),
        ),
      });
      alertLines += r.lines;
      return {
        outcome: r.outcome,
        reason:
          r.outcome === 'failed'
            ? r.reason
            : `Bank statement: ${r.accounts} account${r.accounts === 1 ? '' : 's'}, ${r.lines} new line${r.lines === 1 ? '' : 's'}${r.reason ? ` (${r.reason})` : ''}`,
        ...(r.layout ? { layout: r.layout } : {}),
      };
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
            // a statement not read keeps its layout (digits masked) to make a format from; read again, it is cleared
            layout_text: row.layoutText ?? null,
            rescan_requested_at: null,
          },
          { onConflict: 'household_id,message_id' },
        ),
        'log message',
      );
    },
    // payouts that no single deposit fitted, still waiting: added up with this run's (a bank pays a deposit back in several credits)
    async pendingPayouts() {
      const rows = must(
        await db
          .from('inbox_messages')
          .select('message_id, subject, body_text, from_domain, received_on')
          .eq('household_id', hh)
          .eq('outcome', 'needs_review')
          .is('resolved_at', null)
          .like('reason', 'a deposit paid back%')
          .gte('received_on', addDaysIso(today, -60))
          .limit(500),
        'waiting payouts',
      );
      return rows.map((r) => ({
        messageId: r.message_id as string,
        subject: (r.subject as string | null) ?? '',
        text: (r.body_text as string | null) ?? '',
        fromDomain: (r.from_domain as string | null) ?? '',
        receivedOn: r.received_on as string,
      }));
    },
    async updateRow(messageId, row) {
      must(
        await db
          .from('inbox_messages')
          .update({
            outcome: row.outcome,
            reason: row.reason.slice(0, 500),
            asset_id: row.assetId,
            resolved_at: row.outcome === 'applied' ? new Date().toISOString() : null,
          })
          .eq('household_id', hh)
          .eq('message_id', messageId),
        'update message',
      );
    },
    // the movement an alert reports, as a statement line of the account (a later statement takes its place)
    async addAlertLine({ assetId, date, amount, balance, words, messageId }) {
      if (await saveAlertLine(db, hh, { assetId, date, amount, balance, words, messageId }))
        alertLines++;
    },
    async apply({ assetId, reading, messageId, source, receivedAt, replaceSameDay }) {
      let fx: number | null = null;
      if (reading.currency !== 'INR') {
        const r = must(
          await db
            .from('fx_rates')
            .select('inr_per_unit')
            .eq('currency', reading.currency)
            .lte('rate_date', reading.asOf)
            .order('rate_date', { ascending: false })
            .limit(1),
          'fx rate',
        );
        fx = r[0] ? Number(r[0].inr_per_unit) : null;
        if (!fx)
          throw new Error(
            `No ${reading.currency} exchange rate on record yet; run the market-data job first`,
          );
      }
      const added = must(
        await db
          .from('observations')
          .insert({
            household_id: hh,
            asset_id: assetId,
            kind: 'balance',
            amount: reading.amount,
            currency: reading.currency,
            fx_rate: fx,
            as_of: reading.asOf,
            // when the email arrived, so two alerts of one day can be told apart
            received_at: receivedAt ?? new Date().toISOString(),
            source,
            source_ref: messageId.slice(0, 200),
            confidence: reading.source === 'rule' ? 'verified' : 'imported_unverified',
            note:
              reading.source === 'ai'
                ? 'Read from a statement by an AI service'
                : 'Read from a bank balance alert',
          })
          .select('id'),
        'record balance',
      );
      // a later alert of the same day: the earlier value of that day from an email stays in the history, marked as replaced
      if (replaceSameDay && added[0])
        must(
          await db
            .from('observations')
            .update({ superseded_by: added[0].id as string })
            .eq('asset_id', assetId)
            .eq('as_of', reading.asOf)
            .eq('source', 'email')
            .is('superseded_by', null)
            .neq('id', added[0].id as string),
          'replace the earlier value of the day',
        );
    },
    async casImport(m) {
      // shared with the Gmail statements scan (packages/data/src/cas.ts)
      const r = await importCasAttachments(db, hh, m, today);
      return { outcome: r.outcome, reason: r.reason };
    },
    async taxImport(m) {
      const owners = must(
        await db.from('owners').select('id, dob, pan_last4').eq('household_id', hh),
        'people',
      ) as { id: string; dob: string | null; pan_last4: string | null }[];
      const pans = new Map(
        (
          must(
            await db.from('owner_pan').select('owner_id, pan').eq('household_id', hh),
            'saved PANs',
          ) as { owner_id: string; pan: string }[]
        ).map((p) => [p.owner_id, p.pan]),
      );
      let lastReason = 'no attachment could be read';
      for (const a of m.attachments) {
        for (const o of owners) {
          const dob = o.dob
            ? `${o.dob.slice(8, 10)}${o.dob.slice(5, 7)}${o.dob.slice(0, 4)}`
            : null;
          const pan = pans.get(o.id) ?? null;
          const passwords = [
            ...(dob ? [dob] : []),
            ...(dob && pan ? [pan.toLowerCase() + dob, pan + dob] : []),
          ];
          const res = await importTaxFile(db, hh, { id: o.id, panLast4: o.pan_last4 }, a.content, {
            passwords,
            ai,
          });
          if (res.ok) return { outcome: 'imported', reason: res.message };
          lastReason = res.message;
          if (!/does not match|password/i.test(res.message)) break;
        }
      }
      return { outcome: 'failed', reason: lastReason };
    },
    async pdfText(content) {
      const pdf = await getDocumentProxy(new Uint8Array(content));
      const { text } = await extractText(pdf, { mergePages: true });
      return text;
    },
  };

  // your own mailboxes that forward the banks' mail: the addresses listed in Settings and every household member's login address
  const members = must(
    await db.from('household_members').select('user_id').eq('household_id', hh),
    'members',
  );
  const inboxSettings = (await loadSettings(db, hh)).config.inbox;
  const trustedForwarders = new Set<string>(inboxSettings.trustedForwarders);
  for (const m of members) {
    const u = await db.auth.admin.getUserById(m.user_id as string);
    if (u.data.user?.email) trustedForwarders.add(u.data.user.email.toLowerCase());
  }

  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: o.gmail.user, pass: o.gmail.pass },
    logger: false,
  });
  const messages: InboxMessage[] = [];
  // already handled messages are skipped, so a longer look-back is safe and catches mail labelled late
  const since = new Date(Date.now() - (o.days ?? 35) * 86_400_000);
  const toMessage = async (
    source: Buffer,
    uid: number,
    box: string,
    labels?: Set<string>,
  ): Promise<InboxMessage> => {
    const p = await simpleParser(source);
    return {
      // Gmail's own check of the sender, and where Gmail filed it (Spam and Trash are never read): inbox-run.ts, mail-trust.ts
      authResults: p.headerLines
        .filter((h) => h.key.toLowerCase() === 'authentication-results')
        .map((h) => h.line),
      gmailLabels: [...(labels ?? [])],
      messageId: p.messageId ?? `uid-${uid}@${box}`,
      from: p.from?.text ?? '',
      // whose mailbox it came to: the To and Delivered-To headers, and a forward's own "To:" line
      to: [
        ...(Array.isArray(p.to) ? p.to.map((x) => x.text) : p.to ? [p.to.text] : []),
        String(p.headers.get('delivered-to') ?? ''),
        ...((p.text ?? '').match(/^\s*To:\s*.+$/gim) ?? []).slice(0, 3),
      ]
        .filter(Boolean)
        .join(' ; '),
      subject: p.subject ?? '',
      text: p.text ?? (typeof p.html === 'string' ? stripHtml(p.html) : ''),
      receivedOn: (p.date ?? new Date()).toISOString().slice(0, 10),
      receivedAt: (p.date ?? new Date()).toISOString(),
      attachments: p.attachments
        .filter((a) => /\.pdf$/i.test(a.filename ?? '') || a.contentType === 'application/pdf')
        .map((a) => ({
          filename: a.filename ?? 'attachment.pdf',
          content: new Uint8Array(a.content),
        })),
    };
  };
  let foundAnywhere = 0;
  // which mailbox is read, masked (the first two letters and the domain), so a log can tell it from your other Gmail accounts
  const [user0, domain0] = o.gmail.user.split('@');
  log(`Reading the Gmail account ${(user0 ?? '').slice(0, 2)}…@${domain0 ?? ''}.`);
  // every message under the label, by its ID, whether this run reads it or not (the search by the banks' addresses below leaves
  // these to the label)
  const underLabel = new Set<string>();
  await client.connect();
  try {
    const lock = await client.getMailboxLock(label);
    try {
      const uids = (await client.search({ since }, { uid: true })) || [];
      // Only the envelope and Gmail's labels first, a few hundred bytes a message. A message is downloaded only when this run reads
      // it: new to the app, Read again pressed on it, or one of the kinds read again (inbox-seen.ts). What is done with is never
      // downloaded and decoded again, which was most of a run's work.
      const heads: LabelHead[] = [];
      for (let i = 0; i < uids.length; i += FETCH_BATCH)
        for await (const m of client.fetch(
          uids.slice(i, i + FETCH_BATCH),
          { envelope: true, uid: true, labels: true },
          { uid: true },
        )) {
          const messageId = messageIdOf(m.envelope?.messageId, m.uid, label);
          underLabel.add(messageId);
          heads.push({ uid: m.uid, messageId, labels: m.labels ?? null });
        }
      const onRecord = new Map<string, MessageOnRecord>();
      const ids = [...underLabel];
      let unchecked = 0;
      for (let i = 0; i < ids.length; i += ID_BATCH) {
        const r = await db
          .from('inbox_messages')
          .select('message_id, outcome, reason, subject, reading, resolved_at, rescan_requested_at')
          .eq('household_id', hh)
          .in('message_id', ids.slice(i, i + ID_BATCH));
        // a look-up that fails (an ID the request cannot carry) only costs downloads: those messages are read and checked one by
        // one, as every downloaded message is
        if (r.error) {
          unchecked += Math.min(ID_BATCH, ids.length - i);
          continue;
        }
        for (const row of (r.data ?? []) as (MessageOnRecord & { message_id: string })[])
          onRecord.set(row.message_id, row);
      }
      if (unchecked > 0)
        log(
          `Messages on record: ${unchecked} could not be looked up at once; they are read in full.`,
        );
      const plan = splitLabel(heads, onRecord, retry);
      log(
        `Label ${label}: ${heads.length} messages in the last ${o.days ?? 35} days; ${plan.read.length} to read, ${plan.done} already handled (not downloaded), ${plan.spam} in Spam or Trash (not read)${retry.retryStatements ? '; statements not read are tried again in this run' : ''}.`,
      );
      const want = plan.read.map((h) => h.uid);
      for (let i = 0; i < want.length; i += FETCH_BATCH)
        for await (const m of client.fetch(
          want.slice(i, i + FETCH_BATCH),
          { source: true, uid: true, labels: true },
          { uid: true },
        )) {
          if (!m.source) continue;
          const msg = await toMessage(m.source, m.uid, label, m.labels);
          underLabel.add(msg.messageId);
          messages.push(msg);
        }
    } finally {
      lock.release();
    }
    // Mail from a bank's own address that has no label (a forwarding rule in your own mailbox, no Gmail filter): found in All Mail by
    // searching for the banks' addresses only. Opened read only (EXAMINE); only search and fetch are called, so nothing is moved,
    // labelled or marked read. Only the envelope is fetched first; the whole message only for a bank's address that is not yet handled.
    if (inboxSettings.findBankMailAnywhere) {
      const boxes = await client.list();
      const all = boxes.find((b) => b.specialUse === '\\All')?.path ?? '[Gmail]/All Mail';
      const seen = new Set(underLabel);
      const lockAll = await client.getMailboxLock(all, { readOnly: true });
      try {
        const uids = new Set<number>();
        // Gmail's own search (X-GM-RAW), as in Gmail's search box: "from:hdfcbank.bank.in" finds every address at that domain. The
        // plain IMAP "FROM" search is kept as well; on Gmail it matched nothing (it does not treat the text as part of an address).
        const terms = bankSearchTerms();
        let byGmail = 0;
        for (let i = 0; i < terms.length; i += 10) {
          const q = `from:(${terms.slice(i, i + 10).join(' OR ')}) -in:spam -in:trash`;
          for (const u of (await client.search({ gmraw: q, since }, { uid: true })) || []) {
            if (!uids.has(u)) byGmail++;
            uids.add(u);
          }
        }
        let byImap = 0;
        for (const term of terms)
          for (const u of (await client.search({ from: term, since }, { uid: true })) || []) {
            if (!uids.has(u)) byImap++;
            uids.add(u);
          }
        log(
          `Bank-address search: ${byGmail} found by Gmail's search, ${byImap} more by the plain search, over the last ${o.days ?? 35} days.`,
        );
        const heads: { uid: number; messageId: string }[] = [];
        // what the search found, by bank and why each was or was not taken (counts only, for the log)
        const why = new Map<string, number>();
        if (uids.size > 0)
          for await (const m of client.fetch(
            [...uids],
            { envelope: true, uid: true, headers: ['authentication-results'] },
            { uid: true },
          )) {
            const address = m.envelope?.from?.[0]?.address ?? '';
            const auth = m.headers?.toString('utf8') ?? '';
            // written as the mail reader writes it, so it matches the label's IDs and what is on record
            const id = m.envelope?.messageId ? messageIdOf(m.envelope.messageId, m.uid, all) : '';
            // the bank's address itself (never the name shown), and not marked by Gmail as failing the bank's own checks
            const bank = bankSenderOf(address);
            const reason = !id
              ? 'no message id'
              : !bank
                ? 'not a bank address'
                : /dmarc=fail/i.test(auth)
                  ? `${bank}: failed Gmail's check`
                  : seen.has(id)
                    ? `${bank}: under the label`
                    : `${bank}: unlabelled`;
            why.set(reason, (why.get(reason) ?? 0) + 1);
            if (!id || !bank || /dmarc=fail/i.test(auth) || seen.has(id)) continue;
            heads.push({ uid: m.uid, messageId: id });
          }
        // what the app already has on record is not downloaded again (a "Read again" request still is)
        const known = new Set<string>();
        for (let i = 0; i < heads.length; i += 200) {
          const rows = must(
            await db
              .from('inbox_messages')
              .select('message_id, rescan_requested_at')
              .eq('household_id', hh)
              .in(
                'message_id',
                heads.slice(i, i + 200).map((h) => h.messageId),
              ),
            'messages on record',
          );
          for (const r of rows)
            if (r.rescan_requested_at === null) known.add(r.message_id as string);
        }
        log(
          `Bank-address search, by bank: ${[...why].map(([k, n]) => `${k} ${n}`).join('; ') || 'nothing'}.`,
        );
        const fresh = heads.filter((h) => !known.has(h.messageId));
        log(
          `Bank-address search: ${uids.size} messages, ${heads.length} from a bank's own address and not under the label, ${heads.length - fresh.length} already on record.`,
        );
        if (fresh.length > 0)
          for await (const m of client.fetch(
            fresh.map((h) => h.uid),
            { source: true, uid: true, labels: true },
            { uid: true },
          )) {
            if (!m.source) continue;
            const msg = {
              ...(await toMessage(m.source, m.uid, all, m.labels)),
              foundBySender: true,
            };
            if (seen.has(msg.messageId)) continue;
            seen.add(msg.messageId);
            messages.push(msg);
            foundAnywhere++;
          }
      } finally {
        lockAll.release();
      }
    }
  } finally {
    await client.logout();
  }
  if (inboxSettings.findBankMailAnywhere)
    log(`Bank mail without the label, found by the banks' addresses: ${foundAnywhere} new.`);
  // messages you pressed "Read again" on (they had no kept copy): read once more, even though they were seen before
  const again = new Set(
    must(
      await db
        .from('inbox_messages')
        .select('message_id')
        .eq('household_id', hh)
        .not('rescan_requested_at', 'is', null),
      'read-again requests',
    ).map((r) => r.message_id as string),
  );
  for (const m of messages) if (again.has(m.messageId)) m.reread = true;
  // the bank alert formats in force: the built-ins with your changes (Settings > Bank alert formats)
  const templates = await loadAlertTemplates(db, hh);
  const changed = templates.filter((t) => !t.builtIn).length;
  if (changed > 0) log(`Bank alert formats: ${changed} of yours in force.`);
  const report = await runInbox(messages, io, {
    today,
    ai,
    templates,
    trustedForwarders: [...trustedForwarders],
    forwardUtcOffsetHours: inboxSettings.forwardUtcOffsetHours,
  });
  log(
    `Inbox: ${report.seen} messages (${report.skipped} already handled, ${report.passedOver} bank offers or notices passed over, ${report.spam} in Spam or Trash not read): applied ${report.applied}, to review ${report.needsReview} (${report.held} held: sender not confirmed by Gmail), ignored ${report.ignored} (${report.blocked} blocked as fake), errors ${report.errors}`,
  );
  for (const l of report.lines) log(` - ${l}`);
  // lines from alerts are sorted at once by the rules, so the trail and the figures follow them today
  if (settledDeposits > 0) log(`Deposits paid back and marked matured: ${settledDeposits}.`);
  // the movements follow every statement and alert taken in (a statement may only correct lines already on file)
  if (alertLines > 0 || settledDeposits > 0 || report.applied > 0) {
    const rb = await rebuildStatementMoves(db, hh);
    log(
      `New statement lines from bank e-mails: ${alertLines}. Movements: ${rb.added} added, ${rb.removed} replaced. Lines to answer: ${rb.toAnswer}.`,
    );
    const fs = rb.fundSales;
    if (fs.changed || fs.asked > 0 || fs.errors.length > 0)
      log(
        `Fund sales seen in the bank: ${fs.recorded} recorded as estimates, ${fs.setAside} replaced by a fund statement, ${fs.undone} undone, ${fs.asked} to answer${fs.errors.length ? `; ${fs.errors.length} not saved: ${fs.errors[0]}` : ''}.`,
      );
  }
  // a balance or a statement taken in can change past days too (a statement's month-end balances): the net-worth history is rebuilt
  // from what is on file, so Home, Reports and every chart follow it today, not only when someone presses Rebuild on Import
  if (report.applied > 0 || alertLines > 0 || settledDeposits > 0) {
    try {
      const h = await rebuildSnapshots(db, hh);
      log(
        h.ok
          ? `Net-worth history rebuilt: ${h.written} month ends.`
          : `History not rebuilt: ${h.error}`,
      );
    } catch (e) {
      log(`History not rebuilt: ${(e as Error).message}`);
    }
  }
  return {
    ok: report.errors === 0,
    seen: report.seen,
    applied: report.applied,
    errors: report.errors,
    changed: report.applied > 0 || alertLines > 0 || settledDeposits > 0,
  };
}
