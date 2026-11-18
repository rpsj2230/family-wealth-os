/**
 * A fund's split between goals, as the fund's edit panel shows it: each goal with its share of the fund (a percentage, or a fixed
 * amount in rupees) and, optionally, how much of the fund's monthly SIP goes to it. The shares are stored as goal allocations (the
 * same rows the Goals page edits); the SIP amounts are kept in Settings (config goalSips). Pure: checks and comparisons only.
 */
/** A number typed with commas, rupee signs or spaces; null when empty, NaN when it is not a number. */
function typed(v: string): number | null {
  const t = v.replace(/[,\s₹%]/g, '');
  if (t === '') return null;
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

export interface GoalShare {
  goalId: string;
  method: 'percent' | 'amount';
  value: number;
  /** rupees a month of the fund's SIP for this goal; null when not set */
  sip: number | null;
}

/** One goal row as typed. */
export interface GoalShareDraft {
  goalId: string;
  method: 'percent' | 'amount';
  value: string;
  sip: string;
}

const plain = (n: number) => String(Number(n.toFixed(2)));

/**
 * The rows as the panel shows them. A goal is either a percentage of the fund (its SIP is that share of the fund's SIP, shown, not
 * typed) or rupees (its SIP is typed in rupees).
 */
export function goalDrafts(
  shares: readonly GoalShare[],
  sipMonthly: number | null = null,
): GoalShareDraft[] {
  return shares.map((s) => {
    const auto = s.method === 'percent' ? sipFromShare(sipMonthly, String(s.value)) : null;
    return {
      goalId: s.goalId,
      method: s.method,
      value: plain(s.value),
      sip:
        s.method === 'percent'
          ? auto === null
            ? ''
            : String(auto)
          : s.sip === null
            ? ''
            : plain(s.sip),
    };
  });
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/**
 * The rows as they will be saved, and what stops them. A single goal with no share given takes all of the fund (100%). Shares may
 * not exceed the fund (100%, or its value for amounts); the SIP split may not exceed the fund's SIP.
 */
export function checkGoalShares(
  rows: readonly GoalShareDraft[],
  fund: { value: number; sipMonthly: number | null; sipStopped: boolean },
): { shares: GoalShare[]; problems: string[] } {
  const problems: string[] = [];
  const used = rows.filter((r) => r.goalId !== '' || r.value.trim() !== '' || r.sip.trim() !== '');
  const shares: GoalShare[] = [];
  const seen = new Set<string>();
  for (const r of used) {
    if (r.goalId === '') {
      problems.push('choose the goal on every row (or clear the row)');
      continue;
    }
    if (seen.has(r.goalId)) {
      problems.push('a goal is listed twice');
      continue;
    }
    seen.add(r.goalId);
    let value = typed(r.value);
    if (value === null && used.length === 1) value = r.method === 'percent' ? 100 : fund.value;
    if (value === null || Number.isNaN(value) || value <= 0) {
      problems.push('give each goal its share of the fund (more than 0)');
      continue;
    }
    if (r.method === 'percent' && value > 100) {
      problems.push('a percentage share cannot be more than 100%');
      continue;
    }
    const sip = typed(r.sip);
    if (sip !== null && (Number.isNaN(sip) || sip < 0)) {
      problems.push('the SIP for a goal must be an amount of 0 or more');
      continue;
    }
    shares.push({
      goalId: r.goalId,
      method: r.method,
      value,
      // a percentage goal's SIP is always its share of the fund's SIP (nothing to save); a rupee goal's is what was typed
      sip: r.method === 'percent' || sip === null || sip === 0 ? null : sip,
    });
  }
  const pct = shares.filter((s) => s.method === 'percent').reduce((a, s) => a + s.value, 0);
  const amt = shares.filter((s) => s.method === 'amount').reduce((a, s) => a + s.value, 0);
  if (pct > 100.0001)
    problems.push(`the percentages add up to ${Number(pct.toFixed(2))}%, more than 100%`);
  else if (fund.value > 0 && (fund.value * pct) / 100 + amt > fund.value + 1)
    problems.push(
      `the shares add up to ${inr((fund.value * pct) / 100 + amt)}, more than the fund's ${inr(fund.value)}`,
    );
  const sipNowAll = fund.sipStopped ? 0 : (fund.sipMonthly ?? 0);
  const sipTotal = shares.reduce(
    (a, s) =>
      a + (s.sip ?? (s.method === 'percent' && sipNowAll > 0 ? (sipNowAll * s.value) / 100 : 0)),
    0,
  );
  if (sipTotal > 0) {
    const sip = fund.sipStopped ? 0 : (fund.sipMonthly ?? 0);
    if (sip <= 0) problems.push('this fund has no running SIP to split between goals');
    else if (sipTotal > sip + 0.5)
      problems.push(
        `the SIP split adds up to ${inr(sipTotal)}, more than the fund's SIP of ${inr(sip)} a month`,
      );
  }
  return { shares, problems: [...new Set(problems)] };
}

/** Whether two splits say the same (order does not matter). */
export function sameShares(a: readonly GoalShare[], b: readonly GoalShare[]): boolean {
  if (a.length !== b.length) return false;
  const key = (s: GoalShare) =>
    `${s.goalId}|${s.method}|${s.value.toFixed(2)}|${(s.sip ?? 0).toFixed(2)}`;
  const A = a.map(key).sort();
  const B = b.map(key).sort();
  return A.every((k, i) => k === B[i]);
}

/** A goal's part of the fund's SIP from its percentage share, in whole rupees; null when either is not a usable number. */
export function sipFromShare(sipMonthly: number | null, pct: string): number | null {
  const p = typed(pct);
  if (sipMonthly === null || !(sipMonthly > 0) || p === null || Number.isNaN(p) || p < 0)
    return null;
  return Math.round((sipMonthly * p) / 100);
}

/** The rows after the fund's SIP changed: a percentage goal's SIP follows the new SIP; a rupee goal's stays as typed. */
export function resyncGoalSips(
  rows: readonly GoalShareDraft[],
  _oldSip: number | null,
  newSip: number | null,
): GoalShareDraft[] {
  return rows.map((r) => {
    if (r.method !== 'percent') return r;
    const now = sipFromShare(newSip, r.value);
    return { ...r, sip: now === null ? '' : String(now) };
  });
}

/** The rows' totals for the line under them: the percentage set aside, the rupees, and the SIP split. */
export function goalTotals(rows: readonly GoalShareDraft[]): {
  pct: number;
  amount: number;
  sip: number;
} {
  const n = (v: string) => {
    const x = typed(v);
    return x === null || Number.isNaN(x) ? 0 : x;
  };
  const used = rows.filter((r) => r.goalId !== '' || r.value.trim() !== '');
  return {
    pct: used.filter((r) => r.method === 'percent').reduce((a, r) => a + n(r.value), 0),
    amount: used.filter((r) => r.method === 'amount').reduce((a, r) => a + n(r.value), 0),
    sip: used.reduce((a, r) => a + n(r.sip), 0),
  };
}
