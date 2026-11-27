/**
 * Guidance on a goal beyond its projection, the same on the Goals page, Home and the daily e-mail:
 *  - suitability: whether each holding suits how far away the goal is (an equity fund for money needed soon, a small-cap fund for a
 *    goal a few years away, a debt fund for a goal decades away);
 *  - the glide: how much of the goal's money is in growth funds now against the share the glide wants for the time left, and how
 *    much to move into safer funds;
 *  - alerts for the Needs-you list: a low chance of hitting, money to move into safer funds, holdings that do not suit, and the
 *    yearly SIP raise when it falls due;
 *  - the path for the chart: the money year by year to the date with its likely band, against the cost rising.
 * The thresholds are Settings (goals). Pure.
 */
import { formatInr, formatInrCompact } from './money';
import { CATEGORY_LABEL, type CategoryKey } from './fund-category';
import {
  glideShare,
  goalCostAt,
  goalGrossValues,
  projectGoal,
  type GoalGlide,
  type GoalPlan,
} from './goals';

export interface SuitSettings {
  suitShortYears: number;
  suitVolatileYears: number;
  suitCautiousYears: number;
}

/** How much of a fund behaves like growth (equity): debt none, hybrid and gold half, equity all; unknown counts as growth. */
export function growthWeight(c: CategoryKey | null | undefined): number {
  if (c === 'debt') return 0;
  if (c === 'hybrid' || c === 'gold') return 0.5;
  return 1;
}

export interface GoalGuideHolding {
  assetId: string;
  name: string;
  /** what the goal holds of it today */
  share: number;
  /** the fund's kind; null for a holding that is not a fund (a deposit, an account) */
  category: CategoryKey | null;
  isFund: boolean;
}

export interface SuitNote {
  /** the holding; '' for a note on the goal as a whole */
  assetId: string;
  kind: 'too_risky' | 'volatile' | 'too_cautious';
  text: string;
}

const yearsWords = (y: number) =>
  y < 1 ? 'under a year' : `${Math.round(y)} year${Math.round(y) === 1 ? '' : 's'}`;

/** The holdings of a goal that do not suit how far away it is, with what to consider instead. */
export function goalSuitability(
  holdings: readonly GoalGuideHolding[],
  yearsLeft: number,
  s: SuitSettings,
): SuitNote[] {
  const out: SuitNote[] = [];
  const away = yearsWords(yearsLeft);
  const total = holdings.reduce((a, h) => a + Math.max(0, h.share), 0);
  for (const h of holdings) {
    if (!(h.share > 0) || !h.isFund) continue;
    const kind = h.category ?? 'unknown';
    if (yearsLeft < s.suitShortYears && growthWeight(kind) >= 0.5)
      out.push({
        assetId: h.assetId,
        kind: 'too_risky',
        text: `${h.name} is a growth fund for money needed in ${away}: a fall just before the date may not recover in time. A debt or liquid fund suits money needed this soon.`,
      });
    else if (
      yearsLeft < s.suitVolatileYears &&
      (kind === 'small' || kind === 'mid' || kind === 'sector')
    )
      out.push({
        assetId: h.assetId,
        kind: 'volatile',
        text: `${h.name} (${CATEGORY_LABEL[kind]}) swings sharply; for a goal ${away} away a large-cap, flexi-cap or index fund is steadier.`,
      });
    else if (yearsLeft >= s.suitCautiousYears && kind === 'debt')
      out.push({
        assetId: h.assetId,
        kind: 'too_cautious',
        text: `${h.name} is a debt fund for a goal ${away} away: it is likely to lag the goal's cost rising. Equity funds usually suit a horizon this long.`,
      });
  }
  const safe = holdings.filter((h) => !h.isFund).reduce((a, h) => a + Math.max(0, h.share), 0);
  if (total > 0 && yearsLeft >= s.suitCautiousYears && safe / total > 0.5)
    out.push({
      assetId: '',
      kind: 'too_cautious',
      text: `${Math.round((safe / total) * 100)}% of this goal's money is in deposits or accounts for a goal ${away} away; it is likely to lag the goal's cost rising.`,
    });
  return out;
}

export interface GlideCheck {
  /** the share of the goal's money in growth funds today */
  growthNow: number;
  /** the share the glide wants for the time left */
  target: number;
  /** rupees to move from growth into safer funds to be on the glide (0 when on it or below) */
  toMove: number;
  /** the day the move into safer funds begins; null without a glide or a date */
  startsOn: string | null;
}

/** How much of the goal's money is in growth funds against the glide's share for the time left. */
export function glideCheck(
  holdings: readonly GoalGuideHolding[],
  yearsLeft: number,
  targetDate: string | null,
  glide: GoalGlide | null,
): GlideCheck {
  const total = holdings.reduce((a, h) => a + Math.max(0, h.share), 0);
  const growth = holdings.reduce(
    (a, h) => a + (h.isFund ? Math.max(0, h.share) * growthWeight(h.category) : 0),
    0,
  );
  const growthNow = total > 0 ? growth / total : 0;
  const target = glideShare(yearsLeft, glide);
  let startsOn: string | null = null;
  if (glide && targetDate) {
    const d = new Date(`${targetDate}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - Math.round(glide.startYears * 12));
    startsOn = d.toISOString().slice(0, 10);
  }
  return {
    growthNow,
    target,
    toMove: Math.max(0, (growthNow - target) * total),
    startsOn,
  };
}

export interface GoalAlert {
  key: string;
  tone: 'warn' | 'info';
  text: string;
  /** the goal's card on the Goals page */
  href: string;
}

export interface GoalAlertSettings {
  chanceAlert: number;
  glideTolerance: number;
}

const monthYear = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** The alerts one goal raises for the Needs-you list. */
export function goalAlertsFor(
  g: {
    id: string;
    name: string;
    targetDate: string | null;
    behind: boolean;
    chance: number | null;
    glide: GlideCheck | null;
    yearsLeft: number;
    suitability: readonly SuitNote[];
  },
  s: GoalAlertSettings,
): GoalAlert[] {
  const href = `/goals#goal-${g.id}`;
  const out: GoalAlert[] = [];
  if (g.behind && g.chance !== null && g.chance < s.chanceAlert && g.targetDate)
    out.push({
      key: `goal-chance-${g.id}`,
      tone: 'warn',
      text: `${g.name}: ${Math.round(g.chance * 100)}% chance to hit by ${monthYear(g.targetDate)}. See the ways to close the gap.`,
      href,
    });
  if (g.glide && g.glide.growthNow - g.glide.target > s.glideTolerance && g.glide.toMove > 0)
    out.push({
      key: `goal-glide-${g.id}`,
      tone: 'warn',
      text: `${g.name}: ${yearsWords(g.yearsLeft)} to go and ${Math.round(g.glide.growthNow * 100)}% is in growth funds; move about ${formatInrCompact(g.glide.toMove)} into safer funds (the plan keeps ${Math.round(g.glide.target * 100)}% in growth now).`,
      href,
    });
  if (g.suitability.length > 0)
    out.push({
      key: `goal-suit-${g.id}`,
      tone: 'info',
      text: `${g.name}: ${g.suitability.length === 1 ? 'a holding may not suit' : `${g.suitability.length} holdings may not suit`} a goal ${yearsWords(g.yearsLeft)} away.`,
      href,
    });
  return out;
}

/** The household's yearly SIP raise, in the month it falls due (Settings), when the goals assume one. */
export function stepUpAlert(
  s: { sipStepUp: number; stepUpMonth: number },
  today: string,
  sipMonthly: number,
): GoalAlert | null {
  if (!(s.sipStepUp > 0) || Number(today.slice(5, 7)) !== s.stepUpMonth) return null;
  const pct = Math.round(s.sipStepUp * 1000) / 10;
  return {
    key: 'goal-stepup',
    tone: 'info',
    text:
      sipMonthly > 0
        ? `Raise every SIP by ${pct}% this month (about ${formatInr(Math.round(sipMonthly * s.sipStepUp))} more a month in all): the goals assume a yearly raise.`
        : `Raise every SIP by ${pct}% this month: the goals assume a yearly raise.`,
    href: '/goals',
  };
}

export interface GoalPathPoint {
  date: string;
  /** the middle of the likely value then, before tax */
  value: number;
  /** the cautious and hopeful edges (1 in 10 below and above) */
  low: number;
  high: number;
  /** what the goal costs then */
  cost: number;
}

/**
 * The goal's money year by year from today to its date (and the date itself): the middle path at the expected return with the SIP
 * and the glide, and a band from the funds' swing that widens with time (narrowed by the glide's share in growth funds), against
 * the cost rising at the goal's inflation. Without a known swing the band is the middle path.
 */
export function goalPath(plan: GoalPlan, vol: number | null): GoalPathPoint[] {
  if (!plan.targetDate || !plan.targetToday) return [];
  const years = (Date.parse(plan.targetDate) - Date.parse(plan.today)) / (365.25 * 86_400_000);
  if (years <= 0) return [];
  const months = Math.round(years * 12);
  const gross = goalGrossValues(plan, months);
  const stops = [
    ...new Set([...Array.from({ length: Math.floor(months / 12) + 1 }, (_, k) => k * 12), months]),
  ];
  const z = 1.2815515655446004;
  // the last point is the goal's own date, with the same money (after tax, when tax is taken off) and cost as the headline
  const proj = projectGoal(plan);
  // the swing builds up month by month at the growth share of each month, so moving into safer funds stops the band widening
  // but never narrows what has already built up
  const spread: number[] = [0];
  for (let m = 0; m < months; m++) {
    const share = glideShare(years - m / 12, plan.glide);
    spread.push(spread[m]! + (share * share) / 12);
  }
  return stops.map((m) => {
    const t = m / 12;
    // the money is invested for about this long on average by then: what is set aside now for all of it, each instalment for half
    const sip = plan.monthlyContribution * m;
    const lump = plan.allocatedNow;
    const teff = lump + sip > 0 ? (lump * t + sip * (t / 2)) / (lump + sip) : t;
    const sd = vol === null || t <= 0 ? 0 : vol * Math.sqrt(spread[m]! * (teff / t));
    const d = new Date(`${plan.today}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + m);
    const last = m === months;
    const v = last ? (proj.projectedValue ?? gross[m]!) : gross[m]!;
    return {
      date: last ? plan.targetDate! : d.toISOString().slice(0, 10),
      value: v,
      low: v * Math.exp(-z * sd),
      high: v * Math.exp(z * sd),
      cost: last ? (proj.futureCost ?? goalCostAt(plan, years)) : goalCostAt(plan, t),
    };
  });
}
