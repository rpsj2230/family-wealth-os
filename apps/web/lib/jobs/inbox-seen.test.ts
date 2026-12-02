import { simpleParser } from 'mailparser';
import { describe, expect, it } from 'vitest';
import {
  handledOnRecord,
  messageIdOf,
  needsReading,
  retryStatementsNow,
  splitLabel,
  statementNotRead,
  type MessageOnRecord,
} from './inbox-seen';

const row = (over: Partial<MessageOnRecord> = {}): MessageOnRecord => ({
  outcome: 'applied',
  reason: 'Balance recorded',
  subject: 'Balance alert',
  reading: { source: 'rule' },
  resolved_at: null,
  rescan_requested_at: null,
  ...over,
});
const daily = { retryStatements: true };
const between = { retryStatements: false };

describe('handledOnRecord: the kinds read again', () => {
  it('leaves an applied, ignored or reviewed message alone', () => {
    expect(handledOnRecord(row(), between)).toBe(true);
    expect(handledOnRecord(row({ outcome: 'ignored', reason: 'A bank offer' }), between)).toBe(
      true,
    );
    expect(
      handledOnRecord(row({ outcome: 'needs_review', reason: 'Check the amount' }), between),
    ).toBe(true);
  });

  it('reads again, on every run, a balance the rules read that no account matched', () => {
    const r = row({
      outcome: 'needs_review',
      reason: 'No single account matches the last four digits 1234',
    });
    expect(handledOnRecord(r, between)).toBe(false);
    // the AI is never asked again for it, and one you ignored (resolved) stays ignored
    expect(handledOnRecord({ ...r, reading: { source: 'ai' } }, between)).toBe(true);
    expect(handledOnRecord({ ...r, resolved_at: '2026-11-30T10:00:00Z' }, between)).toBe(true);
  });

  it("reads again, on every run, a deposit's payout e-mail that waited for a balance", () => {
    const r = row({
      outcome: 'needs_review',
      reason: 'Waiting for the balance',
      subject: 'Your fixed deposit has matured and the proceeds credited',
    });
    expect(handledOnRecord(r, between)).toBe(false);
    // once it is read as a payout it is done with
    expect(
      handledOnRecord({ ...r, reason: 'a deposit paid back: two deposits fit' }, between),
    ).toBe(true);
  });

  it('tries a statement that was not read only in the runs that retry statements', () => {
    for (const reason of [
      'Bank statement not read: statement.pdf: no saved password opens it',
      'None of the saved passwords opens it',
      'No account ending 4321 is on record',
    ]) {
      const r = row({ outcome: 'needs_review', reason });
      expect(statementNotRead(r)).toBe(true);
      expect(handledOnRecord(r, daily)).toBe(false);
      expect(handledOnRecord(r, between)).toBe(true);
    }
    expect(statementNotRead(row({ reason: 'Bank statement: 1 account, 3 new lines' }))).toBe(false);
  });
});

describe('needsReading', () => {
  it('reads a message new to the app, and one with Read again pressed', () => {
    expect(needsReading(undefined, between)).toBe(true);
    expect(needsReading(row({ rescan_requested_at: '2026-12-01T00:00:00Z' }), between)).toBe(true);
    expect(needsReading(row(), between)).toBe(false);
  });
});

describe('messageIdOf', () => {
  it('writes the ID as the mail reader does', async () => {
    for (const header of ['<abc.123@bank.example>', 'abc.123@bank.example', ' <x@y> ']) {
      const parsed = await simpleParser(
        `Message-ID: ${header}\r\nFrom: alerts@bank.example\r\nSubject: Balance\r\n\r\nYour balance is Rs 10.\r\n`,
      );
      expect(messageIdOf(header, 7, 'FWOS/Inbox')).toBe(parsed.messageId);
    }
  });

  it('goes by the place in the mailbox when there is no ID', () => {
    expect(messageIdOf(undefined, 7, 'FWOS/Inbox')).toBe('uid-7@FWOS/Inbox');
    expect(messageIdOf('  ', 7, 'FWOS/Inbox')).toBe('uid-7@FWOS/Inbox');
  });
});

describe('splitLabel', () => {
  it('downloads only what the run reads, and never what Gmail has in Spam or Trash', () => {
    const onRecord = new Map<string, MessageOnRecord>([
      ['<old@b>', row()],
      ['<stmt@b>', row({ outcome: 'needs_review', reason: 'Bank statement not read: x.pdf' })],
      ['<again@b>', row({ rescan_requested_at: '2026-12-01T00:00:00Z' })],
    ]);
    const heads = [
      { uid: 1, messageId: '<old@b>', labels: ['FWOS/Inbox'] },
      { uid: 2, messageId: '<new@b>', labels: ['FWOS/Inbox'] },
      { uid: 3, messageId: '<stmt@b>' },
      { uid: 4, messageId: '<again@b>' },
      { uid: 5, messageId: '<junk@b>', labels: ['\\Spam'] },
      { uid: 6, messageId: '<bin@b>', labels: ['[Gmail]/Trash'] },
    ];
    const between4h = splitLabel(heads, onRecord, between);
    expect(between4h.read.map((h) => h.uid)).toEqual([2, 4]);
    expect(between4h).toMatchObject({ done: 2, spam: 2 });
    const firstOfDay = splitLabel(heads, onRecord, daily);
    expect(firstOfDay.read.map((h) => h.uid)).toEqual([2, 3, 4]);
    expect(firstOfDay).toMatchObject({ done: 1, spam: 2 });
  });
});

describe('retryStatementsNow', () => {
  const at = (iso: string, byHand = false) =>
    retryStatementsNow({ byHand, now: new Date(iso), firstRunHourUtc: 0, nextRunHourUtc: 4 });
  it('retries in the first scheduled run of the day and whenever started by hand', () => {
    expect(at('2026-12-02T00:20:05Z')).toBe(true);
    expect(at('2026-12-02T03:59:00Z')).toBe(true);
    expect(at('2026-12-02T04:20:05Z')).toBe(false);
    expect(at('2026-12-02T20:20:05Z')).toBe(false);
    expect(at('2026-12-02T12:01:00Z', true)).toBe(true);
  });
});
