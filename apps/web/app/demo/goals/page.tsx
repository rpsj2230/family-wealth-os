import type { Metadata } from 'next';
import Link from '@/components/Link';
import {
  DEFAULT_GOAL_ASSUMPTIONS,
  goalOutlook,
  historyChange,
  moneyIdeas,
  splitBudget,
  projectGoal,
  returnFor,
  type CategoryKey,
  type GoalPlan,
} from '@fwos/core';
import {
  GoalsView,
  parseGoalTab,
  type FreeHolding,
  type SipCheck,
} from '@/app/(app)/goals/GoalsView';
import type { GoalModel } from '@/app/(app)/goals/Parts';

export const metadata: Metadata = {
  title: 'Sample: Goals',
  robots: { index: false, follow: false },
};

const TODAY = '2026-10-26';

/** An invented fund's record and swing for the sample: what its published prices would show. */
interface SampleTrack {
  /** the person's own return so far and the months it covers */
  own: { rate: number; months: number };
  /** the scheme's yearly return over its record and the years it covers */
  record: { rate: number; years: number };
  vol: number;
  category: CategoryKey;
  /** invented whole-month returns, for the simulation */
  monthly?: Record<string, number>;
  /** paid over this many years from the date */
  payoutYears?: number;
}

/** Five years of invented monthly returns: a steady climb with ups and downs and one sharp fall, like a real equity fund. */
function sampleMonths(scale: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (let k = 0; k < 60; k++) {
    const d = new Date(Date.UTC(2021, 9 + k, 1));
    const r = k === 29 ? -0.2 : k === 30 ? 0.09 : 0.011 + 0.045 * Math.sin(k * 1.7) * scale;
    out[d.toISOString().slice(0, 7)] = r;
  }
  return out;
}

const goal = (
  id: string,
  name: string,
  kind: string,
  target: number | null,
  date: string | null,
  infl: number,
  allocated: number,
  monthly: number,
  funds: GoalModel['funds'],
  track: SampleTrack | null = null,
): GoalModel => {
  const years = date ? (Date.parse(date) - Date.parse(TODAY)) / (365.25 * 86_400_000) : 0;
  const anchorPlan: GoalPlan = {
    targetToday: target,
    targetDate: date,
    inflation: infl,
    allocatedNow: allocated,
    monthlyContribution: monthly,
    annualReturn: returnFor(years),
    ...(track?.payoutYears ? { payoutYears: track.payoutYears } : {}),
    today: TODAY,
  };
  // the same arithmetic as the signed-in page: the expected return from the fund's record, the own return and the market anchor
  const started = new Date(`${TODAY}T00:00:00Z`);
  if (track) started.setUTCMonth(started.getUTCMonth() - track.own.months);
  // the sample's funds are one holding, under the first fund's id so the card can name it
  const sampleId = funds[0]?.assetId ?? 'sample';
  const o = goalOutlook(
    anchorPlan,
    [
      {
        assetId: sampleId,
        share: allocated,
        sipMonthly: monthly,
        name: funds[0]?.name ?? 'A fund',
      },
    ],
    track
      ? new Map([
          [
            sampleId,
            {
              xirr: track.own.rate,
              startedOn: started.toISOString().slice(0, 10),
              record: track.record,
              monthly: track.monthly ?? null,
              vol: track.vol,
              category: track.category,
              costRatio: 0.8,
            },
          ],
        ])
      : new Map(),
    DEFAULT_GOAL_ASSUMPTIONS,
    {},
    { id, name },
  );
  return {
    id,
    name,
    kind,
    targetToday: target,
    targetDate: date,
    inflationPct: '',
    defaultInflationPct: (infl * 100).toFixed(1),
    yearsLeft: date ? years : null,
    returnPct: (o.plan.annualReturn * 100).toFixed(1),
    inflation: infl,
    allocated,
    monthly,
    funds,
    proj: projectGoal(o.plan),
    pace: o.pace,
    whatIf: o.whatIf,
    own: o.own,
    forecast: o.forecast,
    chance: o.chance,
    chanceNear: o.chanceNear ?? null,
    nearShare: DEFAULT_GOAL_ASSUMPTIONS.nearShare,
    verdict: o.verdict ?? null,
    ifAtFlag: o.ifAtFlag ?? null,
    forecastShort: DEFAULT_GOAL_ASSUMPTIONS.returnShort,
    suitability: o.suitability,
    glide: o.glide,
    path: o.path,
    glideYears: DEFAULT_GOAL_ASSUMPTIONS.glideYears,
    glideEndShare: DEFAULT_GOAL_ASSUMPTIONS.glideEndShare,
    plan: o.plan,
    vol: o.forecast.vol,
    spread: DEFAULT_GOAL_ASSUMPTIONS.scenarioSpread,
    // three invented monthly readings, this month's being the live figure
    ...(track && o.chance !== null
      ? sampleHistory(o.chance, o.plan, TODAY)
      : { history: [], trend: null }),
    // an invented deposit maturing soon, put to this goal when it is behind
    sim: o.sim,
    simInput: o.simInput,
    payoutYears: track?.payoutYears ?? 1,
    ideas:
      track && projectGoal(o.plan).status === 'shortfall'
        ? moneyIdeas(
            [
              {
                key: 'fd-sample',
                label: 'Sample Jan Bank FD-5521, maturing 12 Jan 2027',
                amount: 520_000,
                on: '2027-01-12',
                href: '/demo/deposits',
              },
            ],
            [{ id, name, plan: o.plan, vol: o.forecast.vol, behind: true, sim: o.simInput }],
          )
        : [],
  };
};

/** Three months of invented readings ending with today's, and the change since the month before. */
function sampleHistory(chance: number, plan: GoalPlan, today: string) {
  const pct = projectGoal(plan).fundedPct ?? 0;
  const ms = [-2, -1, 0].map((k) => {
    const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + k);
    return d.toISOString().slice(0, 7);
  });
  const history = [
    {
      m: ms[0]!,
      chance: Math.max(0, chance - 0.06),
      pct: pct - 0.03,
      saved: plan.allocatedNow * 0.95,
    },
    {
      m: ms[1]!,
      chance: Math.max(0, chance - 0.04),
      pct: pct - 0.02,
      saved: plan.allocatedNow * 0.97,
    },
    { m: ms[2]!, chance, pct, saved: plan.allocatedNow },
  ];
  return { history, trend: historyChange(history, today) };
}

const GOALS: GoalModel[] = [
  goal(
    'g1',
    'Sample overseas education',
    'education',
    6_000_000,
    '2036-08-01',
    0.09,
    2_500_000,
    35_000,
    [
      { assetId: 'a1', name: 'Sample Flexi Cap Fund', pct: 60, share: 1_500_000 },
      { assetId: 'a2', name: 'Sample Index Fund', pct: 50, share: 1_000_000 },
    ],
    {
      own: { rate: 0.134, months: 14 },
      record: { rate: 0.142, years: 5 },
      vol: 0.16,
      category: 'flexi',
      monthly: sampleMonths(1),
      payoutYears: 4,
    },
  ),
  goal('g2', 'Sample wedding', 'marriage', 2_500_000, '2031-02-01', 0.07, 2_300_000, 8_000, [
    { assetId: 'a3', name: 'Sample Jan Bank FD-2091', pct: 100, share: 2_300_000 },
  ]),
  goal('g3', 'Sample new flat', 'property', null, null, 0.06, 0, 0, []),
  goal('g4', 'Sample car', 'other', 1_200_000, '2028-06-01', 0.05, 1_150_000, 5_000, [
    { assetId: 'a5', name: 'Sample Liquid Fund', pct: 100, share: 1_150_000 },
  ]),
  goal(
    'g5',
    'Sample school fees',
    'education',
    2_400_000,
    '2030-04-01',
    0.1,
    1_600_000,
    25_000,
    [{ assetId: 'a6', name: 'Sample Small Cap Fund', pct: 40, share: 1_600_000 }],
    {
      own: { rate: 0.21, months: 30 },
      record: { rate: 0.19, years: 5 },
      vol: 0.24,
      category: 'small',
    },
  ),
];
const SIP_CHECK: SipCheck = {
  total: 87_000,
  toGoals: 73_000,
  untagged: [{ assetId: 'a8', name: 'Sample Mid Cap Fund', monthly: 14_000 }],
};

const CHOICES: FreeHolding[] = [
  { id: 'a1', name: 'Sample Flexi Cap Fund', value: 1_500_000, freePct: 40, freeValue: 600_000 },
  { id: 'a2', name: 'Sample Index Fund', value: 1_100_000, freePct: 50, freeValue: 550_000 },
  {
    id: 'a4',
    name: 'Sample Equity Bank savings',
    value: 420_000,
    freePct: 100,
    freeValue: 420_000,
  },
  { id: 'a3', name: 'Sample Jan Bank FD-2091', value: 2_300_000, freePct: 0, freeValue: 0 },
];

/** Public preview of Goals with invented goals and holdings. Nothing is stored. */
export default async function DemoGoals({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab } = await searchParams;
  return (
    <main className="content">
      <p>
        <Link href="/login">← Sign in</Link>
      </p>
      <p className="notice warn" role="note">
        Invented goals and holdings, to show the page. Nothing here is your data.
      </p>
      <GoalsView
        goals={GOALS}
        choices={CHOICES}
        tab={parseGoalTab(tab)}
        base="/demo/goals"
        title="Goals (sample)"
        sipCheck={SIP_CHECK}
        budget={{
          split: splitBudget(
            SIP_CHECK.toGoals,
            GOALS.filter((g) => g.plan).map((g) => ({
              id: g.id,
              name: g.name,
              priority:
                g.kind === 'education' ? 'essential' : g.kind === 'marriage' ? 'important' : 'nice',
              plan: g.plan!,
              vol: g.vol ?? null,
              sim: g.simInput ?? null,
            })),
          ),
          saved: false,
          priorities: { g1: 'essential', g5: 'essential', g2: 'important' },
        }}
      />
    </main>
  );
}
