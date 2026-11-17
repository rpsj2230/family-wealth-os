import { describe, expect, it } from 'vitest';
import { fundChangeStory, type StoryItem } from '../src/fund-change-words';

const base = (over: Partial<StoryItem>): StoryItem => ({
  ownerId: 'r',
  name: 'Edelweiss Mid Cap',
  kind: 'update',
  why: null,
  units: null,
  invested: null,
  startedOn: null,
  sip: null,
  closed: false,
  lines: { newCount: 0, newLines: [] },
  ...over,
});
const who = (id: string) => (id === 'r' ? 'Ragini' : 'Rupash');

describe('a fund statement in plain words', () => {
  it('names new funds with when they were first bought, sold funds, new transactions and corrections', () => {
    const s = fundChangeStory(
      [
        base({
          ownerId: 'u',
          name: 'Motilal Midcap',
          kind: 'new',
          startedOn: { before: null, after: '2026-11-04' },
          units: { before: null, after: 10234.5 },
          invested: { before: null, after: 1_100_000 },
          lines: {
            newCount: 1,
            newLines: [{ date: '2026-11-04', kind: 'purchase', amount: 1_100_000, units: 10234.5 }],
          },
        }),
        base({
          name: 'Bandhan Small Cap',
          kind: 'sold',
          lines: {
            newCount: 1,
            newLines: [{ date: '2026-11-10', kind: 'redeem', amount: -203_010, units: -1000 }],
          },
        }),
        base({
          lines: {
            newCount: 4,
            newLines: [
              { date: '2026-08-05', kind: 'sip', amount: 5000, units: 50 },
              { date: '2026-09-05', kind: 'sip', amount: 5000, units: 50 },
              { date: '2026-10-05', kind: 'sip', amount: 5000, units: 49 },
              { date: '2026-11-05', kind: 'sip', amount: 5000, units: 48 },
            ],
          },
          units: { before: 1000, after: 1197 },
        }),
        base({ name: 'Franklin Build India' }),
        base({ name: 'Two folios', kind: 'review', why: 'two funds on file could be this one' }),
      ],
      who,
    );
    expect(s.added).toEqual([
      'Motilal Midcap (Rupash) is new to the app: first bought on 4 Nov 2026, 10,234.5 units, ₹11,00,000 invested.',
    ]);
    expect(s.sold).toEqual(['Bandhan Small Cap (Ragini) was sold on 10 Nov 2026 for ₹2,03,010.']);
    // the newest three, oldest first, and how many more
    expect(s.transactions[0]).toBe(
      'Edelweiss Mid Cap (Ragini): 4 new transactions: SIP instalment of ₹5,000 on 5 Sept 2026; SIP instalment of ₹5,000 on 5 Oct 2026; SIP instalment of ₹5,000 on 5 Nov 2026; and 1 more.',
    );
    expect(s.corrected).toEqual([
      'Edelweiss Mid Cap (Ragini): units on file 1,000 → 1,197 as the statement shows.',
    ]);
    expect(s.review).toEqual(['Two folios (Ragini): two funds on file could be this one.']);
    expect(s.unchanged).toBe(1);
    expect(s.newTransactions).toBe(6);
    expect(s.headline).toBe(
      '1 new fund, 1 sold, 6 new transactions in 3 funds, 1 correction, 1 to decide',
    );
  });

  it('a SIP change comes with its reason; a SIP already stopped or running as recorded says nothing', () => {
    const sip = (kind: string, before: number | null, after: number | null, why: string) =>
      ({
        kind,
        before,
        after,
        effectiveOn: '2026-12-04',
        lastInstalmentOn: '2026-11-04',
        why,
        write: [],
        verdict: null,
        basis: null,
      }) as unknown as StoryItem['sip'];
    const s = fundChangeStory(
      [
        base({
          name: 'Midcap 150',
          sip: sip('stopped', 75_000, 0, 'The statement says the SIP was cancelled.'),
        }),
        base({
          name: 'Axis',
          sip: sip('unchanged', 0, null, 'Stopped on file, and no new instalments.'),
        }),
        base({
          name: 'Flexi',
          sip: sip('changed', 10_000, 15_000, 'Instalments are ₹15,000 since 5 Dec.'),
        }),
      ],
      who,
    );
    expect(s.sips).toEqual([
      'Midcap 150 (Ragini): SIP of ₹75,000 a month marked as stopped from 4 Dec 2026. Why: The statement says the SIP was cancelled.',
      'Flexi (Ragini): SIP ₹10,000 a month → ₹15,000 a month from 4 Dec 2026. Why: Instalments are ₹15,000 since 5 Dec.',
    ]);
    expect(s.sipStops).toBe(1);
    expect(s.corrected).toEqual([]);
    expect(s.unchanged).toBe(1);
    expect(s.headline).toBe('2 SIP changes');
  });

  it('says plainly when nothing is new', () => {
    const s = fundChangeStory([base({}), base({ kind: 'unchanged' })], who);
    expect(s.headline).toBe('Nothing new');
    expect(s.unchanged).toBe(2);
  });
});
