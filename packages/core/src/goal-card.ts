/**
 * The figures on one goal's progress card, in words a person can read at a glance. Pure; the numbers come from projectGoal.
 */
import type { GoalProjection } from './goals';
import { formatInr } from './money';

export interface GoalCardInput {
  proj: GoalProjection;
  /** worth today of the money earmarked for the goal */
  allocated: number;
}

export interface GoalCardFigures {
  state: GoalProjection['status'];
  /** 0..100: how much of the cost then the projection covers (capped for the bar) */
  fundedPct: number | null;
  /** 0..100: how much of the cost then is already earmarked today */
  earmarkedPct: number | null;
  /** extra to put in each month to close the gap; 0 when on track */
  topUp: number;
  headline: string;
}

export function goalCardFigures(i: GoalCardInput): GoalCardFigures {
  const { proj } = i;
  if (proj.status === 'no_target' || proj.status === 'past_due')
    return {
      state: proj.status,
      fundedPct: null,
      earmarkedPct: null,
      topUp: 0,
      headline:
        proj.status === 'no_target'
          ? 'Set a target and a date to see if this goal is funded.'
          : 'The target date has passed. Move the date or leave the goal as it is.',
    };
  // a goal may go past its target: the percentages keep counting past 100
  const funded = Math.max(0, (proj.fundedPct ?? 0) * 100);
  const earmarked =
    proj.futureCost && proj.futureCost > 0
      ? Math.max(0, (i.allocated / proj.futureCost) * 100)
      : null;
  const topUp = Math.max(0, Math.round(proj.requiredMonthlyExtra ?? 0));
  return {
    state: proj.status,
    fundedPct: Math.round(funded),
    earmarkedPct: earmarked === null ? null : Math.round(earmarked),
    topUp,
    headline:
      proj.status === 'on_track'
        ? 'On track under these assumptions.'
        : `Short of the target under these assumptions. About ${formatInr(topUp)} more each month closes it.`,
  };
}

/** Where one goal stands today and where its pace takes it, in the figures the Goals page shows. Pure. */
export interface GoalProgress {
  /**
   * the goal: what it will cost on its target date (the target typed in today's rupees, grown at the goal's cost inflation);
   * the typed target itself when there is no date or the date has passed; null when no target is set
   */
  target: number | null;
  /** true when target is the cost on the target date; false when it is the typed figure (no date, or the date has passed) */
  targetIsThen: boolean;
  /** the target as typed, in today's rupees */
  targetToday: number | null;
  /** worth today of the money set aside for the goal */
  collected: number;
  /** target − collected, never below 0; null when no target */
  left: number | null;
  /** collected ÷ target, in percent (may pass 100); null when no target */
  achievedPct: number | null;
  /** 'hit' / 'miss' at the current pace; 'none' with no target or date; 'past' when the date has gone */
  verdict: 'hit' | 'miss' | 'none' | 'past';
  /** the cost on the target date (the target grown at the goal's inflation) */
  costThen: number | null;
  /** the money projected on the target date at the current pace */
  projected: number | null;
  /** projected ÷ cost then, in percent (may pass 100) */
  projectedPct: number | null;
  /** projected − cost then: positive = to spare, negative = short (rupees of the target date) */
  margin: number | null;
  /** the same margin in today's rupees */
  marginToday: number | null;
}

export function goalProgress(i: {
  targetToday: number | null;
  allocated: number;
  proj: GoalProjection;
}): GoalProgress {
  const targetToday = i.targetToday && i.targetToday > 0 ? i.targetToday : null;
  const p = i.proj;
  const then = targetToday !== null && p.futureCost !== null && p.futureCost > 0;
  const target = then ? p.futureCost : targetToday;
  const verdict: GoalProgress['verdict'] =
    p.status === 'on_track'
      ? 'hit'
      : p.status === 'shortfall'
        ? 'miss'
        : p.status === 'past_due'
          ? 'past'
          : 'none';
  const live = verdict === 'hit' || verdict === 'miss';
  return {
    target,
    targetIsThen: then,
    targetToday,
    collected: i.allocated,
    left: target === null ? null : Math.max(0, target - i.allocated),
    achievedPct: target === null ? null : (i.allocated / target) * 100,
    verdict,
    costThen: live ? p.futureCost : null,
    projected: live ? p.projectedValue : null,
    projectedPct: live && p.fundedPct !== null ? p.fundedPct * 100 : null,
    margin: live && p.gap !== null ? -p.gap : null,
    marginToday: live && p.gapToday !== null ? -p.gapToday : null,
  };
}

/** All goals together: the totals across goals that have a target (each at its own date), and how many will be hit at the current pace. Pure. */
export function goalsOverview(rows: GoalProgress[]): {
  target: number;
  collected: number;
  left: number;
  achievedPct: number | null;
  hit: number;
  miss: number;
  unset: number;
} {
  const withTarget = rows.filter((r) => r.target !== null);
  const target = withTarget.reduce((s, r) => s + (r.target ?? 0), 0);
  // a goal collected past its target does not lower what the others still need
  const collected = withTarget.reduce((s, r) => s + Math.min(r.collected, r.target ?? 0), 0);
  return {
    target,
    collected,
    left: withTarget.reduce((s, r) => s + (r.left ?? 0), 0),
    achievedPct: target > 0 ? (collected / target) * 100 : null,
    hit: rows.filter((r) => r.verdict === 'hit').length,
    miss: rows.filter((r) => r.verdict === 'miss').length,
    unset: rows.filter((r) => r.verdict === 'none' || r.verdict === 'past').length,
  };
}
