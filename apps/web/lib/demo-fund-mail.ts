import type { StoredChanges } from '@/app/(app)/monthly/RecentStatements';

/** The sample's people and two statements applied lately, with invented funds and amounts. */
export const DEMO_NAMES = new Map([
  ['p1', 'Asha'],
  ['p2', 'Ravi'],
]);

const item = (
  over: Partial<NonNullable<StoredChanges['items']>[number]>,
): NonNullable<StoredChanges['items']>[number] => ({
  ownerId: 'p1',
  name: 'Sample Mid Cap Fund',
  kind: 'update',
  why: null,
  units: null,
  invested: null,
  startedOn: null,
  sip: null,
  closed: false,
  lines: { newCount: 0, newLines: [] },
  applied: true,
  ...over,
});

export const DEMO_STATEMENTS = [
  {
    id: 's1',
    owner: 'Asha',
    receivedOn: '2026-10-20',
    appliedAt: '2026-10-20T04:20:00Z',
    changes: {
      items: [
        item({
          kind: 'new',
          name: 'Sample Small Cap Fund',
          startedOn: { before: null, after: '2026-10-06' },
          units: { before: null, after: 812.4 },
          invested: { before: null, after: 50_000 },
          lines: {
            newCount: 1,
            newLines: [{ date: '2026-10-06', kind: 'purchase', amount: 50_000, units: 812.4 }],
          },
        }),
        item({
          lines: {
            newCount: 2,
            newLines: [
              { date: '2026-09-05', kind: 'sip', amount: 5_000, units: 52.1 },
              { date: '2026-10-05', kind: 'sip', amount: 5_000, units: 51.3 },
            ],
          },
        }),
        item({ name: 'Sample Index Fund' }),
      ],
    },
  },
  {
    id: 's2',
    owner: 'Ravi',
    receivedOn: '2026-10-02',
    appliedAt: '2026-10-02T08:20:00Z',
    changes: {
      items: [
        item({
          ownerId: 'p2',
          kind: 'sold',
          name: 'Sample Value Fund',
          lines: {
            newCount: 1,
            newLines: [{ date: '2026-09-25', kind: 'redeem', amount: -1_20_000, units: -900 }],
          },
        }),
      ],
    },
  },
];
