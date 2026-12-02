/**
 * Which bank e-mails the mailbox run reads, decided before anything is downloaded (inbox.ts). The run lists the label by each
 * message's envelope (its Message-ID and Gmail's labels: a few hundred bytes), looks the IDs up in what is on record, and downloads
 * only the messages it will read. Reading a whole message is the costly part of the run: every attachment is decoded, and a bank
 * statement is opened with every saved password in turn. Pure, so it is tested without a mailbox (inbox-seen.test.ts).
 */
import { inSpamOrTrash, looksLikeDepositCredit } from '@fwos/ingest';

/** A message as `inbox_messages` keeps it: the columns that say whether it is done with. */
export interface MessageOnRecord {
  outcome: string;
  reason: string | null;
  subject: string | null;
  reading: { source?: string } | null;
  resolved_at: string | null;
  /** set by Read again: the next run reads the message again, whatever it is */
  rescan_requested_at?: string | null;
}

/** A bank statement that was not read: a password, an account's last four digits or a format the rules do not know yet. */
export function statementNotRead(row: MessageOnRecord): boolean {
  return (
    row.outcome === 'needs_review' &&
    /^Bank statement not read|saved passwords|No account ending/i.test(row.reason ?? '')
  );
}

/**
 * Whether a message on record is done with, so this run neither downloads nor reads it. Three kinds are read again, so they go in
 * by themselves once what they wait for is there:
 *  - a balance read by the rules that no account matched (its last four digits were not on record yet), on every run; the AI is
 *    never asked again for it, and one you ignored stays ignored;
 *  - a deposit's payout e-mail that was waiting for a balance before payouts were read, on every run;
 *  - a bank statement that was not read, only when `retryStatements` is set: once a day and when Check bank mail now is pressed
 *    (`retryStatements` in inbox.ts), because opening it tries every saved password and is the costliest thing a run does.
 */
export function handledOnRecord(row: MessageOnRecord, o: { retryStatements: boolean }): boolean {
  const review = row.outcome === 'needs_review';
  const reason = row.reason ?? '';
  if (
    review &&
    !row.resolved_at &&
    /no single account matches/i.test(reason) &&
    row.reading?.source !== 'ai'
  )
    return false;
  if (review && !/deposit paid back/i.test(reason) && looksLikeDepositCredit(row.subject ?? '', ''))
    return false;
  if (statementNotRead(row)) return !o.retryStatements;
  return true;
}

/** Whether this run downloads a message it found: new to the app, Read again pressed on it, or one of the kinds read again. */
export function needsReading(
  row: MessageOnRecord | undefined,
  o: { retryStatements: boolean },
): boolean {
  if (!row) return true;
  if (row.rescan_requested_at) return true;
  return !handledOnRecord(row, o);
}

/**
 * The Message-ID as the mail reader writes it (mailparser keeps the angle brackets and adds any that are missing), from the raw
 * value in the server's envelope; a message without one goes by its place in the mailbox, as the reader does. An ID that still
 * came out differently would only cost a download: the run checks every downloaded message against the record again.
 */
export function messageIdOf(raw: string | null | undefined, uid: number, box: string): string {
  const v = (raw ?? '').trim();
  if (!v) return `uid-${uid}@${box}`;
  return `${v.startsWith('<') ? '' : '<'}${v}${v.endsWith('>') ? '' : '>'}`;
}

/** A message under the label, by its envelope: what the run decides on before downloading it. */
export interface LabelHead {
  uid: number;
  messageId: string;
  labels?: Iterable<string> | null;
}

/**
 * Splits what the label holds: the messages Gmail has in Spam or Trash (never read, so never downloaded), those to read, and the
 * number already done with.
 */
export function splitLabel(
  heads: readonly LabelHead[],
  onRecord: ReadonlyMap<string, MessageOnRecord>,
  o: { retryStatements: boolean },
): { read: LabelHead[]; done: number; spam: number } {
  const read: LabelHead[] = [];
  let done = 0;
  let spam = 0;
  for (const h of heads) {
    if (inSpamOrTrash(h.labels)) spam++;
    else if (needsReading(onRecord.get(h.messageId), o)) read.push(h);
    else done++;
  }
  return { read, done, spam };
}

/**
 * Whether this run tries the bank statements that were not read: when someone pressed Check bank mail now (or ran the job by
 * hand), and in the first scheduled run of each day (UTC; the scheduler starts the job at 00:20, 04:20, … `RUN_HOURS_UTC`). The
 * other runs of the day leave them alone; a statement that is new to the app is always read.
 */
export function retryStatementsNow(o: {
  byHand: boolean;
  now: Date;
  firstRunHourUtc: number;
  nextRunHourUtc: number;
}): boolean {
  if (o.byHand) return true;
  const h = o.now.getUTCHours();
  return h >= o.firstRunHourUtc && h < o.nextRunHourUtc;
}
