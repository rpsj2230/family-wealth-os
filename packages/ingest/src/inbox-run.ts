/**
 * Processes forwarded bank emails into balance readings. All side effects go through `InboxIo`, so the rules are
 * tested without a mailbox, a database or an AI service.
 *
 * What is applied automatically (and recorded as a new observation):
 *   - the sender domain belongs to the bank named in the reading,
 *   - exactly one of your accounts matches that bank, currency and last four digits,
 *   - the reading is newer than the value on record,
 *   - an AI-read amount is within a plausible range of the current value (0.1x to 10x).
 * Everything else is logged for review with the reason. A failure on one message never stops the others.
 *
 * The AI is a chain of keys (see `ai-chain`): when one fails the next is asked, and a key refused earlier in the run is not asked again.
 */
import { alertMovement, isPayeeConfirmation } from './alert-line';
import { answeredBy, callAi, type AiChain } from './ai-chain';
import type { AiPurpose } from './ai-usage';
import {
  aiJson,
  bankDisplayName,
  bankNamesMatch,
  buildAiRequest,
  matchAccount,
  parseAiResponse,
  mentionsBalance,
  movementAlertAccount,
  bankForDomain,
  parseBankEmail,
  senderDomain,
  senderMatchesBank,
  type BalanceReading,
  type KnownAccount,
} from './bank-email';
import { looksLikeCas } from './cas';
import type { AlertTemplate } from './alert-template';
import {
  buildDepositCreditAi,
  looksLikeDepositCredit,
  matchDepositCredit,
  matchPayoutGroups,
  parseDepositCredit,
  parseDepositCreditAi,
  readPayoutTemplate,
  type DepositCredit,
  type KnownDeposit,
  type PendingPayout,
} from './deposit-credit';
import { emailExcerpt } from './email-excerpt';
import { senderAddress, unwrapForward } from './forwarded';
import { inSpamOrTrash, readAuthResults, senderTrust } from './mail-trust';
import { looksLikeTaxFile } from './taxfiles';

export interface InboxMessage {
  messageId: string;
  from: string;
  /** the recipients (To, Delivered-To, and the To line of a forwarded mail): whose mailbox it came to */
  to?: string;
  subject: string;
  text: string;
  receivedOn: string; // YYYY-MM-DD
  /** when the email arrived (ISO); for a forward, the original's time is read from the forward header instead */
  receivedAt?: string | null;
  attachments: { filename: string; content: Uint8Array }[];
  /**
   * You asked for this one to be read again: it is read even if it was seen before, the AI looks at it whether or not it mentions a
   * balance, the sender is taken as the bank's, and a reading is applied at once (you can correct the number afterwards).
   */
  reread?: boolean;
  /**
   * Found by the bank's address outside the label (a forwarding rule with no Gmail filter): read only when it looks like an alert or a
   * statement (`bankMailWorthReading`); a bank's offers and newsletters are passed over without a record, and never shown to the AI.
   */
  foundBySender?: boolean;
  /**
   * Gmail's Authentication-Results header lines. When given, the sender must pass Gmail's own check (mail-trust.ts): a message that
   * fails it is blocked, one Gmail could not check is held for you ("Read again" reads it).
   */
  authResults?: string[];
  /** Gmail's labels for the message (X-GM-LABELS): one in Spam or Trash is not read at all */
  gmailLabels?: string[];
}

/** A masked account number as alerts write it: "XX1234", "**1234", "A/c no. ...1234", "ending 1234". */
const MASKED_ACCOUNT =
  /(?:[x*]{2,}\s?\d{3,6}|\.{2,}\s?\d{3,6}|a\/c\s*(?:no\.?)?\s*[x*.\d]*\d{3,6}|ending(?:\s+with)?\s+\d{3,6})/i;

/**
 * Whether a message from a bank's address that did not come under the label is one the app reads: a balance alert or a statement the
 * rules know, a movement alert ("debited for INR …"), a deposit paid back, or a balance with a masked account number. Offers,
 * newsletters, OTPs and service notices are not.
 */
export function bankMailWorthReading(m: InboxMessage, templates?: AlertTemplate[]): boolean {
  const parsed = parseBankEmail(
    {
      from: m.from,
      subject: m.subject,
      text: m.text,
      attachments: m.attachments.map((a) => a.filename),
      receivedOn: m.receivedOn,
    },
    templates,
  );
  if (parsed.kind !== 'unknown') return true;
  if (alertMovement(m.text) && MASKED_ACCOUNT.test(`${m.subject} ${m.text}`)) return true;
  if (looksLikeDepositCredit(m.subject, m.text)) return true;
  return mentionsBalance(m.subject, m.text) && MASKED_ACCOUNT.test(`${m.subject} ${m.text}`);
}

export interface InboxRow {
  messageId: string;
  receivedOn: string;
  fromDomain: string;
  subject: string;
  outcome: 'applied' | 'needs_review' | 'ignored' | 'error';
  reason: string | null;
  reading: BalanceReading | null;
  assetId: string | null;
  /** the kept copy of the email text (see email-excerpt.ts) */
  bodyText: string;
  /** a statement that could not be read: its layout with every digit masked, to make a format from */
  layoutText?: string | null;
}

export interface InboxIo {
  accounts(): Promise<KnownAccount[]>;
  /** the value now on record: its amount, its date and where it came from (email, statement, workbook, manual, ...) */
  latestObservation(assetId: string): Promise<{
    amount: number;
    asOf: string;
    source?: string | null;
    /** when the email or file behind it arrived (ISO), when known */
    receivedAt?: string | null;
  } | null>;
  alreadySeen(messageId: string): Promise<boolean>;
  record(row: InboxRow): Promise<void>;
  apply(args: {
    assetId: string;
    reading: BalanceReading;
    messageId: string;
    source: 'email' | 'statement';
    /** you asked for this reading, and a value you typed or imported has a later date: the reading replaces it and becomes the current balance */
    replaceNewer?: boolean;
    /** when the email arrived (ISO), kept with the value so two alerts of one day can be told apart */
    receivedAt?: string | null;
    /** a later alert of the same day: the earlier same-day value from an email stops counting (it stays in the history, as replaced) */
    replaceSameDay?: boolean;
  }): Promise<void>;
  /** Imports a fund statement (CAS) attached to the message; absent when this run cannot do it. */
  casImport?(
    m: InboxMessage,
  ): Promise<{ outcome: 'imported' | 'partial' | 'failed'; reason: string }>;
  /** Imports a Form 26AS or AIS attached to the message; absent when this run cannot do it. */
  taxImport?(m: InboxMessage): Promise<{ outcome: 'imported' | 'failed'; reason: string }>;
  /**
   * Imports a bank's account statement attached to the message, opened with the statement passwords saved per person, as lines of
   * the account it names; absent when this run cannot do it.
   */
  bankStatementImport?(
    m: InboxMessage,
  ): Promise<{ outcome: 'imported' | 'partial' | 'failed'; reason: string; layout?: string }>;
  /** Text of a PDF; throws if it is encrypted or unreadable. */
  pdfText(content: Uint8Array): Promise<string>;
  /** The household's deposits, for matching a payout e-mail to the deposit it pays back; absent when this run does not settle them. */
  deposits?(): Promise<KnownDeposit[]>;
  /**
   * A deposit paid back, read from the bank's own e-mail and matched to exactly one deposit: records where the money went (the account,
   * when known) and marks the deposit matured, the same as "Confirm matured" plus "where the money went". Returns "already" when it
   * was settled before (by you or an earlier run).
   */
  settleDeposit?(s: {
    depositId: string;
    accountId: string | null;
    on: string;
    amount: number;
    messageId: string;
    note: string;
  }): Promise<'settled' | 'already'>;
  /**
   * The deposit payouts read earlier that no single deposit fitted and are still waiting for review (the e-mail as kept), to be added up
   * with this run's; absent when this run does not add payouts up.
   */
  pendingPayouts?(): Promise<
    { messageId: string; subject: string; text: string; fromDomain: string; receivedOn: string }[]
  >;
  /** Changes what an e-mail already on the list did (a payout settled with others of its day, or what is still waited for). */
  updateRow?(
    messageId: string,
    row: { outcome: 'applied' | 'needs_review'; reason: string; assetId: string | null },
  ): Promise<void>;
  /** Saves the movement a bank alert reports as a statement line of the account; absent when this run does not keep lines. */
  addAlertLine?(line: {
    assetId: string;
    date: string;
    /** + in, − out */
    amount: number;
    /** the balance after it, from the same alert; null when the alert gives none */
    balance: number | null;
    words: string;
    messageId: string;
  }): Promise<void>;
}

export interface InboxReport {
  seen: number;
  skipped: number;
  applied: number;
  needsReview: number;
  ignored: number;
  errors: number;
  /** mail found by a bank's address that is not an alert or a statement (offers, newsletters): passed over, no record kept */
  passedOver: number;
  /** mail Gmail put in Spam or Trash: not read, no record kept */
  spam: number;
  /** mail that is not really from the sender it shows (Gmail's check failed): not read, recorded as blocked */
  blocked: number;
  /** mail Gmail could not check: held for you, not read until you press Read again */
  held: number;
  lines: string[];
}

/** Where a value came from when the bank itself said it: such a value is only replaced by a newer one from the bank. */
const BANK_SOURCES = new Set(['email', 'statement', 'cas', 'api']);

/** Every statement e-mail's reason starts with "Bank statement", so the statements report can list them all, read or not. */
export const STATEMENT_NOT_READ = 'Bank statement not read: ';
/** A statement whose layout the rules do not know, read by the AI for its balance only (the lines wait for a rule). */
export const STATEMENT_BY_AI = 'Bank statement read by AI (layout not known to the rules): ';
/** Reasons a statement waits for you rather than for a rule or the AI: a password, or an account to place it on. */
const WAITS_FOR_YOU =
  /password|protected|No account ending|no account at|not on record|is not the account/i;
export function statementReason(r: {
  outcome: 'imported' | 'partial' | 'failed';
  reason: string;
}): string {
  if (r.outcome === 'failed') return `${STATEMENT_NOT_READ}${r.reason || 'no reason given'}`;
  return /^Bank statement/.test(r.reason) ? r.reason : `Bank statement: ${r.reason || 'imported'}`;
}

export async function runInbox(
  messages: InboxMessage[],
  io: InboxIo,
  cfg: {
    today: string;
    ai: AiChain | null;
    /**
     * Your own mailboxes (the ones that forward the bank's mail to the app): a message from one of them is a forward, and the bank is
     * recognised by the original sender written inside it. A message from any other address is judged by its own sender.
     */
    trustedForwarders?: string[];
    /** Settings: the time zone, in hours from UTC, that a forward header's Date line is written in */
    forwardUtcOffsetHours?: number;
    /** the bank alert formats in force (Settings > Bank alert formats); the built-ins when not given */
    templates?: AlertTemplate[];
  },
): Promise<InboxReport> {
  const report: InboxReport = {
    seen: 0,
    skipped: 0,
    applied: 0,
    needsReview: 0,
    ignored: 0,
    errors: 0,
    passedOver: 0,
    spam: 0,
    blocked: 0,
    held: 0,
    lines: [],
  };
  const accounts = await io.accounts();
  const chain = cfg.ai && !cfg.ai.empty ? cfg.ai : null;
  /** The AI's readings of one message's text; throws with every key's reason when none could answer. */
  const readWithAi = async (
    ai: AiChain,
    text: string,
    domain: string,
    purpose: AiPurpose,
    youAsked = false,
  ) => {
    const res = await callAi(ai, {
      purpose,
      build: (provider, key, model) => buildAiRequest(provider, key, text, model),
      parse: (provider, json) =>
        aiJson(provider, json) === null
          ? null
          : parseAiResponse(provider, json, { today: cfg.today }),
    });
    if (!res.ok) throw new Error(`AI service: ${res.brief}`);
    report.lines.push(`ai: ${answeredBy(res)}`);
    // an email you asked to be read again is taken as the bank's own
    return res.value.map((r) => ({
      ...r,
      senderVerified: youAsked || senderMatchesBank(domain, r.bank),
    }));
  };

  /**
   * A deposit paid back, from the bank's e-mail: read by rule (the AI only when the rule cannot), matched to one deposit, and settled
   * when that is safe. `handled` is false when the e-mail turns out not to be one (it then goes on to the balance readers).
   */
  let depositsCache: KnownDeposit[] | null = null;
  /** this run's payouts that no single deposit fitted: added up with the earlier ones at the end of the run */
  const unsettled: PendingPayout[] = [];
  const settleFromEmail = async (
    m: InboxMessage,
    from: string,
    domain: string,
    hasBalance: boolean,
    /**
     * the bank's ordinary credit alert, read by its own format (no deposit words): settled only when it plainly is a deposit's payout;
     * anything else is left alone (not a payout, nothing to ask)
     */
    plain: DepositCredit | null = null,
    /** the account the bank's own format says was credited, for a payout e-mail that names only the deposit */
    alertLast4: string | null = null,
  ): Promise<
    | { handled: false }
    | {
        handled: true;
        row: Omit<InboxRow, 'messageId' | 'receivedOn' | 'fromDomain' | 'subject' | 'bodyText'>;
      }
  > => {
    const bank = bankForDomain(domain);
    const verified = !!bank || !!m.reread;
    let credit: DepositCredit | null =
      plain ??
      parseDepositCredit(
        {
          bank,
          subject: m.subject,
          text: m.text,
          receivedOn: m.receivedOn,
        },
        cfg.templates,
      );
    if (!credit && !plain && chain && bank) {
      const res = await callAi(chain, {
        purpose: 'inbox_email',
        build: (provider, key, model) =>
          buildDepositCreditAi(provider, key, `${m.subject}\n${m.text}`, model),
        parse: (provider, json) => {
          const v = parseDepositCreditAi(provider, json, {
            bank,
            senderVerified: verified,
            today: cfg.today,
          });
          return v === undefined ? null : { credit: v };
        },
      });
      if (res.ok) {
        report.lines.push(`ai: ${answeredBy(res)}`);
        credit = res.value.credit;
      }
    }
    if (!credit) return { handled: false };
    if (!credit.accountLast4 && alertLast4) credit = { ...credit, accountLast4: alertLast4 };
    const bankName =
      accounts.find((a) => a.institution && senderMatchesBank(domain, a.institution))
        ?.institution ?? bankDisplayName(credit.bank);
    depositsCache ??= await io.deposits!();
    const savings = accounts
      .filter((a) => a.type === 'bank_account')
      .map((a) => ({
        assetId: a.assetId,
        institution: a.institution,
        ownerId: a.ownerId ?? '',
        last4: a.last4,
        currency: a.currency,
      }));
    const match = matchDepositCredit(credit, depositsCache, savings, bankName, {
      plainCredit: !!plain,
    });
    // an ordinary credit that is not plainly a payout: nothing to say about it
    if (plain && (match.status !== 'matched' || !match.autoSettle)) return { handled: false };
    const amountText = `₹${credit.amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    if (match.status !== 'matched') unsettled.push({ messageId: m.messageId, credit, hasBalance });
    if (match.status !== 'matched')
      return {
        handled: true,
        row: {
          outcome: 'needs_review',
          reason:
            match.status === 'ambiguous'
              ? `a deposit paid back ${amountText} on ${credit.on}, but ${match.candidates.length} deposits fit; confirm which one matured`
              : `a deposit paid back ${amountText} on ${credit.on}, but ${match.reason}`,
          reading: null,
          assetId: null,
        },
      };
    if (!match.autoSettle)
      return {
        handled: true,
        row: {
          outcome: 'needs_review',
          reason: `deposit paid back ${amountText} on ${credit.on}: ${match.hold}`,
          reading: null,
          assetId: match.depositId,
        },
      };
    const note = `Paid back ${amountText} on ${credit.on}${credit.depositLast4 ? ` (deposit …${credit.depositLast4})` : ''}, from the bank's e-mail`;
    const done = await io.settleDeposit!({
      depositId: match.depositId,
      accountId: match.accountId,
      on: credit.on,
      amount: credit.amount,
      messageId: m.messageId,
      note,
    });
    // the money into the account, as a line of it (an alert that also gives a balance makes its own line)
    if (done === 'settled' && match.accountId && io.addAlertLine && !hasBalance && !plain)
      await io.addAlertLine({
        assetId: match.accountId,
        date: credit.on,
        amount: credit.amount,
        balance: null,
        words: `Deposit${credit.depositLast4 ? ` …${credit.depositLast4}` : ''} paid back`,
        messageId: m.messageId,
      });
    return {
      handled: true,
      row: {
        outcome: 'applied',
        reason:
          done === 'already'
            ? `deposit paid back ${amountText} on ${credit.on}: already marked matured`
            : `deposit paid back ${amountText} on ${credit.on}: marked matured${match.accountId ? ' and the money placed in the account it was paid into' : '; say which account it went into on Explain movements'}`,
        reading: null,
        assetId: match.depositId,
      },
    };
  };

  // oldest first, so of two alerts of one day the later one is applied last and is the balance that counts
  const own0 = (cfg.trustedForwarders ?? []).map((a) => a.toLowerCase());
  const timeOf = (m: InboxMessage): string | null => {
    const fw0 = own0.includes(senderAddress(m.from))
      ? unwrapForward(m.subject, m.text, cfg.forwardUtcOffsetHours ?? 0)
      : null;
    return (fw0?.found ? fw0.originalAt : null) ?? m.receivedAt ?? null;
  };
  const ordered = messages
    .map((m, i) => ({ m, i, at: timeOf(m) }))
    .sort((a, b) => (a.at ?? '').localeCompare(b.at ?? '') || a.i - b.i);

  for (const { m, at } of ordered) {
    report.seen++;
    // Gmail put it in Spam or Trash: never read, whatever it says (not even when asked to read it again)
    if (inSpamOrTrash(m.gmailLabels)) {
      report.spam++;
      continue;
    }
    try {
      if (!m.reread && (await io.alreadySeen(m.messageId))) {
        report.skipped++;
        continue;
      }
      if (m.foundBySender && !m.reread && !bankMailWorthReading(m, cfg.templates)) {
        report.passedOver++;
        continue;
      }
      // a forward from one of your own mailboxes: judge the bank by the original sender inside it
      const fw = own0.includes(senderAddress(m.from))
        ? unwrapForward(m.subject, m.text, cfg.forwardUtcOffsetHours ?? 0)
        : null;
      const from = fw?.found && fw.originalFrom ? fw.originalFrom : m.from;
      const domain = senderDomain(from);
      const base = {
        messageId: m.messageId,
        receivedOn: m.receivedOn,
        fromDomain: domain,
        subject: m.subject.slice(0, 300),
        bodyText: emailExcerpt(m.text),
      };
      // what a deposit payout in this e-mail did, kept with whatever else the e-mail's line says
      let depositNote: string | null = null;
      // a statement the rules could not read and the AI read for its balance: said first on its line, so the statements report lists it
      let statementNote: string | null = null;
      let statementLayout: string | null = null;
      const log = async (row0: Omit<InboxRow, keyof typeof base>) => {
        const row1 =
          depositNote && row0.reason !== depositNote
            ? { ...row0, reason: row0.reason ? `${depositNote}; ${row0.reason}` : depositNote }
            : row0;
        const row = statementNote
          ? {
              ...row1,
              reason: (row1.reason ? `${statementNote}; ${row1.reason}` : statementNote).slice(
                0,
                300,
              ),
            }
          : row1;
        await io.record({
          ...base,
          ...row,
          ...(statementLayout && !row.layoutText ? { layoutText: statementLayout } : {}),
        });
        if (row.outcome === 'applied') report.applied++;
        else if (row.outcome === 'needs_review') report.needsReview++;
        else if (row.outcome === 'ignored') report.ignored++;
        else report.errors++;
        report.lines.push(
          `${row.outcome}: ${domain} "${base.subject}"${row.reason ? ` (${row.reason})` : ''}`,
        );
      };

      // Gmail's own check that the message comes from the address it shows (the outer sender: for a forward, your own mailbox, whose
      // forwarding Gmail does only for mail it did not mark as spam). A fake is blocked; one Gmail could not check waits for you.
      if (m.authResults) {
        const outer = senderDomain(m.from);
        const t = senderTrust(readAuthResults(m.authResults), outer);
        if (t.trust === 'fail') {
          report.blocked++;
          await log({
            outcome: 'ignored',
            reason: `Blocked: not really from ${outer}. ${t.why}; nothing was read from it.`,
            reading: null,
            assetId: null,
          });
          continue;
        }
        if (t.trust === 'unknown' && !m.reread) {
          report.held++;
          await log({
            outcome: 'needs_review',
            reason: `Held: ${t.why}. If you know it is genuine, press Read again.`,
            reading: null,
            assetId: null,
          });
          continue;
        }
      }

      if (io.casImport && m.attachments.length > 0 && looksLikeCas(m)) {
        const res = await io.casImport(m);
        await log({
          outcome: res.outcome === 'imported' ? 'applied' : 'needs_review',
          reason: res.reason.slice(0, 300) || null,
          reading: null,
          assetId: null,
        });
        continue;
      }

      if (io.taxImport && looksLikeTaxFile(m)) {
        const res = await io.taxImport(m);
        await log({
          outcome: res.outcome === 'imported' ? 'applied' : 'needs_review',
          reason: res.reason.slice(0, 300) || null,
          reading: null,
          assetId: null,
        });
        continue;
      }

      const parsed = parseBankEmail(
        {
          from,
          subject: m.subject,
          text: m.text,
          attachments: m.attachments.map((a) => a.filename),
          receivedOn: m.receivedOn,
        },
        cfg.templates,
      );

      // a deposit paid back ("YBL-TD Credit Alert", "FD closure proceeds credited"): the deposit is settled, so it is not asked about
      // the account the bank's own alert format names, and the money it says came in
      const ruleLast4 =
        parsed.kind === 'balance' && parsed.reading.source === 'rule' ? parsed.reading.last4 : null;
      if (
        io.deposits &&
        io.settleDeposit &&
        (looksLikeDepositCredit(m.subject, m.text) ||
          !!readPayoutTemplate(
            {
              bank: bankForDomain(domain),
              subject: m.subject,
              text: m.text,
              receivedOn: m.receivedOn,
            },
            cfg.templates,
          ))
      ) {
        const d = await settleFromEmail(
          m,
          from,
          domain,
          parsed.kind === 'balance',
          null,
          ruleLast4,
        );
        if (d.handled && parsed.kind !== 'balance') {
          await log(d.row);
          continue;
        }
        depositNote = d.handled ? d.row.reason : null;
      } else if (io.deposits && io.settleDeposit && bankForDomain(domain)) {
        // the bank's ordinary credit alert in its own format: a deposit's payout often comes as one, saying nothing about the deposit
        const mv = alertMovement(m.text);
        const at =
          parsed.kind === 'balance' && parsed.reading.source === 'rule'
            ? { last4: parsed.reading.last4, asOf: parsed.reading.asOf }
            : parsed.kind === 'unknown'
              ? movementAlertAccount({
                  from,
                  subject: m.subject,
                  text: m.text,
                  receivedOn: m.receivedOn,
                })
              : null;
        if (mv && mv.amount > 0 && at?.last4) {
          const d = await settleFromEmail(m, from, domain, true, {
            bank: bankForDomain(domain)!,
            depositLast4: null,
            accountLast4: at.last4,
            amount: mv.amount,
            on: at.asOf,
            source: 'rule',
            senderVerified: true,
          });
          if (d.handled) depositNote = d.row.reason;
        }
      }

      // a movement alert that gives no balance (many UPI and card alerts): the movement still becomes a line of the account, by rule
      // the bank telling you the person you paid has the money: no movement on your account (the debit has its own alert)
      if (parsed.kind === 'unknown' && bankForDomain(domain) && isPayeeConfirmation(m.text)) {
        await log({
          outcome: 'ignored',
          reason:
            'a note that your payment reached the person paid; the debit itself is read from its own alert',
          reading: null,
          assetId: null,
        });
        continue;
      }
      if (parsed.kind === 'unknown' && io.addAlertLine) {
        const mv = alertMovement(m.text);
        const at = mv
          ? movementAlertAccount({
              from,
              subject: m.subject,
              text: m.text,
              receivedOn: m.receivedOn,
            })
          : null;
        const match = at ? matchAccount(at, accounts) : null;
        if (mv && at && match?.status === 'matched' && match.autoApply) {
          await io.addAlertLine({
            assetId: match.assetId,
            date: at.asOf,
            amount: mv.amount,
            balance: null,
            words: mv.words,
            messageId: m.messageId,
          });
          await log({
            outcome: 'applied',
            reason: `money ${mv.amount < 0 ? 'out' : 'in'} saved as a line of the account (this alert gives no balance)`,
            reading: null,
            assetId: match.assetId,
          });
          continue;
        }
      }

      let readings: BalanceReading[] = [];
      let source: 'email' | 'statement' = 'email';
      let note: string | null = null;

      if (parsed.kind === 'balance') {
        readings = [parsed.reading];
      } else if (parsed.kind === 'statement') {
        // Rules first: opened with the saved passwords, placed on its account by the number it prints (or the sender's bank and the
        // holder's name), every line saved. Only when the rules do not know the statement's layout is the AI asked, for its balance;
        // it stays on the statements report ("read by AI") so a rule can be written for that layout. A statement that is locked or
        // fits no account waits for that instead: the AI cannot open a locked PDF either. One not read is tried again on every run.
        const res: { outcome: 'imported' | 'partial' | 'failed'; reason: string; layout?: string } =
          io.bankStatementImport
            ? // a forward from your own mailbox: the bank that sent it is the original sender
              await io.bankStatementImport({ ...m, from })
            : { outcome: 'failed', reason: 'this run does not import statements' };
        const layoutText = res.layout ? { layoutText: res.layout } : {};
        const layoutUnknown = res.outcome === 'failed' && !WAITS_FOR_YOU.test(res.reason);
        const pdf =
          m.attachments.find((a) => a.filename === parsed.hint) ??
          m.attachments.find((a) => /\.pdf$/i.test(a.filename));
        if (!layoutUnknown || !chain || !pdf) {
          await log({
            outcome: res.outcome === 'imported' ? 'applied' : 'needs_review',
            reason:
              `${statementReason(res)}${layoutUnknown && !chain ? (cfg.ai?.paused ? ' (AI reading is paused to save server time, so its balance was not read)' : ' (no AI key is on to read its balance)') : ''}`.slice(
                0,
                300,
              ),
            reading: null,
            assetId: null,
            ...layoutText,
          });
          continue;
        }
        source = 'statement';
        statementLayout = res.layout ?? null;
        statementNote = `${STATEMENT_BY_AI}${res.reason}`.slice(0, 200);
        try {
          readings = await readWithAi(
            chain,
            `${m.subject}\n${await io.pdfText(pdf.content)}`,
            domain,
            'inbox_statement',
          );
        } catch {
          readings = [];
        }
        if (readings.length === 0) note = 'the AI found no balance in it either';
      } else if (!chain) {
        // every email under the label is shown, never dropped: with no AI to read an unknown format, it waits for you to type the number
        await log({
          outcome: 'needs_review',
          reason: cfg.ai?.paused
            ? 'no rule knows this format, and AI reading is paused to save server time; type the balance in, or press Read again once it is back'
            : m.reread
              ? 'add an AI key (or switch one on) in Settings to read this email'
              : 'no rule knows this format; type the balance in, or add an AI key (or switch one on) to read it',
          reading: null,
          assetId: null,
        });
        continue;
      } else {
        // a format the rules do not know (or one a bank changed): the AI reads it, and what it finds is still checked like any other
        // reading (sender, account, size)
        readings = await readWithAi(
          chain,
          `${m.subject}
${m.text}`,
          domain,
          'inbox_email',
          !!m.reread,
        );
        if (readings.length === 0) {
          await log({
            outcome: 'needs_review',
            reason: mentionsBalance(m.subject, m.text)
              ? 'neither the rules nor the AI found a balance; type it in if this email has one'
              : 'this email does not seem to carry a balance; type it in if it does, or ignore it',
            reading: null,
            assetId: null,
          });
          continue;
        }
      }

      if (readings.length === 0) {
        await log({
          outcome: 'needs_review',
          reason: note ?? 'no balance found',
          reading: null,
          assetId: null,
        });
        continue;
      }

      for (const r of readings) {
        const match = matchAccount(r, accounts);
        if (match.status === 'none') {
          await log({
            outcome: 'needs_review',
            reason: 'no single account matches this bank and last four digits',
            reading: r,
            assetId: null,
          });
          continue;
        }
        if (match.status === 'ambiguous') {
          await log({
            outcome: 'needs_review',
            reason: 'more than one account matches',
            reading: r,
            assetId: null,
          });
          continue;
        }
        // the movement the alert reports becomes a statement line the day it arrives (a later statement takes its place): only from
        // the bank's own rule-read alert, matched to one account, never from an AI reading or a statement
        if (io.addAlertLine && r.source === 'rule' && match.autoApply && source === 'email') {
          const mv = alertMovement(m.text);
          if (mv)
            await io.addAlertLine({
              assetId: match.assetId,
              date: r.asOf,
              amount: mv.amount,
              balance: r.amount,
              words: mv.words,
              messageId: m.messageId,
            });
        }
        const latest = await io.latestObservation(match.assetId);
        // a value from the bank that is newer is never replaced; a value you typed or imported that is newer is replaced when you asked for this reading
        const newerFromBank = !!latest && BANK_SOURCES.has(latest.source ?? '');
        // two alerts of one day: the later email is the balance at the end of it. A value of that day that came from an email is
        // replaced by a later one; one you typed, imported or took from a statement is not.
        const sameDayLater =
          !!latest &&
          r.asOf === latest.asOf &&
          latest.source === 'email' &&
          !!at &&
          (!latest.receivedAt || at > latest.receivedAt);
        if (
          latest &&
          (m.reread
            ? r.asOf < latest.asOf && newerFromBank
            : r.asOf < latest.asOf || (r.asOf === latest.asOf && !sameDayLater))
        ) {
          await log({
            outcome: 'ignored',
            reason: `not newer than the value on record (${latest.asOf})`,
            reading: r,
            assetId: match.assetId,
          });
          continue;
        }
        if (!match.autoApply) {
          await log({
            outcome: 'needs_review',
            reason: 'sender is not confirmed as the bank',
            reading: r,
            assetId: match.assetId,
          });
          continue;
        }
        if (!m.reread && r.source === 'ai' && latest && latest.amount > 0) {
          const ratio = r.amount / latest.amount;
          if (ratio < 0.1 || ratio > 10) {
            await log({
              outcome: 'needs_review',
              reason: 'amount is far from the current value; please confirm',
              reading: r,
              assetId: match.assetId,
            });
            continue;
          }
        }
        await io.apply({
          assetId: match.assetId,
          reading: r,
          messageId: m.messageId,
          source,
          ...(m.reread && latest && r.asOf < latest.asOf ? { replaceNewer: true } : {}),
          receivedAt: at,
          ...(latest && r.asOf === latest.asOf && latest.source === 'email'
            ? { replaceSameDay: true }
            : {}),
        });
        await log({ outcome: 'applied', reason: null, reading: r, assetId: match.assetId });
      }
    } catch (e) {
      report.errors++;
      report.lines.push(`error: ${m.messageId}: ${(e as Error).message}`);
      try {
        await io.record({
          messageId: m.messageId,
          receivedOn: m.receivedOn,
          fromDomain: senderDomain(m.from),
          subject: m.subject.slice(0, 300),
          outcome: 'error',
          reason: (e as Error).message.slice(0, 400),
          reading: null,
          assetId: null,
          bodyText: emailExcerpt(m.text),
        });
      } catch {
        /* the log itself failed; the report above still carries the line */
      }
    }
  }
  try {
    await settlePayoutGroups(io, cfg, accounts, unsettled, report);
  } catch (e) {
    report.errors++;
    report.lines.push(`error: adding up deposit payouts (${(e as Error).message.slice(0, 200)})`);
  }
  return report;
}

const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * The payouts no single deposit fitted, this run's and the earlier ones still waiting, added up by bank, account and days
 * (matchPayoutGroups): a group whose total is what a set of the deposits due then pays is settled, every deposit of the set marked
 * matured with its share placed in the account, and each of its e-mails marked done; a group still short says how much of the
 * deposits due has come so far.
 */
async function settlePayoutGroups(
  io: InboxIo,
  cfg: { templates?: AlertTemplate[] },
  accounts: KnownAccount[],
  unsettled: PendingPayout[],
  report: InboxReport,
): Promise<void> {
  if (!io.deposits || !io.settleDeposit || !io.updateRow) return;
  const earlier = io.pendingPayouts ? await io.pendingPayouts() : [];
  const pending: PendingPayout[] = [...unsettled];
  for (const e of earlier) {
    if (pending.some((p) => p.messageId === e.messageId)) continue;
    const credit = parseDepositCredit(
      {
        bank: bankForDomain(e.fromDomain),
        subject: e.subject,
        text: e.text,
        receivedOn: e.receivedOn,
      },
      cfg.templates,
    );
    if (credit)
      pending.push({ messageId: e.messageId, credit, hasBalance: /balance/i.test(e.text) });
  }
  if (pending.length < 2) return;
  const savings = accounts
    .filter((a) => a.type === 'bank_account')
    .map((a) => ({
      assetId: a.assetId,
      institution: a.institution,
      ownerId: a.ownerId ?? '',
      last4: a.last4,
      currency: a.currency,
    }));
  const nameOf = (bank: string) =>
    accounts.find((a) => a.institution && bankNamesMatch(a.institution, bankDisplayName(bank)))
      ?.institution ?? bankDisplayName(bank);
  const groups = matchPayoutGroups(pending, await io.deposits(), savings, nameOf);
  for (const g of groups) {
    if (g.status === 'waiting') {
      if (g.messageIds.length < 2) continue;
      const share =
        g.due > 0
          ? ` (${Math.round((g.received / g.due) * 100)}% of the ${g.deposits} deposit${g.deposits === 1 ? '' : 's'} due then, ${rupees(g.due)})`
          : '';
      const reason = `a deposit paid back: ${g.messageIds.length} credits from ${g.bankName} add up to ${rupees(g.received)} by ${g.on}${share}; settled when they add up to the deposits due`;
      for (const id of g.messageIds)
        await io.updateRow(id, { outcome: 'needs_review', reason, assetId: null });
      report.lines.push(`waiting: ${reason}`);
      continue;
    }
    let settled = 0;
    for (const d of g.deposits) {
      const done = await io.settleDeposit({
        depositId: d.depositId,
        accountId: g.accountId,
        on: g.on,
        amount: d.amount,
        messageId: g.messageIds[0]!,
        note: `Paid back on ${g.on}, with ${g.deposits.length - 1} other deposit${g.deposits.length === 2 ? '' : 's'}, in ${g.credits.length} credits of ${rupees(g.total)} in all from the bank's e-mails`,
      });
      if (done === 'settled') settled++;
    }
    // the money into the account, one line per credit (an alert that also gives a balance makes its own line)
    if (g.accountId && io.addAlertLine)
      for (const c of g.credits)
        if (!c.hasBalance)
          await io.addAlertLine({
            assetId: g.accountId,
            date: c.credit.on,
            amount: c.credit.amount,
            balance: null,
            words: 'Deposit paid back',
            messageId: c.messageId,
          });
    const reason = `deposit paid back: ${g.credits.length} credits of ${rupees(g.total)} in all on ${g.on} are ${g.deposits.length === 1 ? 'the deposit' : `the ${g.deposits.length} deposits`} at ${g.bankName} due then; ${settled} marked matured${g.accountId ? ' and the money placed in the account it was paid into' : '; say which account it went into on Explain movements'}`;
    for (const id of g.messageIds)
      await io.updateRow(id, { outcome: 'applied', reason, assetId: g.deposits[0]!.depositId });
    report.applied += g.messageIds.length;
    report.needsReview = Math.max(
      0,
      report.needsReview -
        g.messageIds.filter((id) => unsettled.some((u) => u.messageId === id)).length,
    );
    report.lines.push(`applied: ${reason}`);
  }
}
