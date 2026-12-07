import { effectiveRules, fyBounds, fyOf, schedule112aCsv } from '@fwos/core';
import { loadSettings, loadTaxEstimate } from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadContext } from '@/lib/data';
import { loadPortfolio } from '@/lib/portfolio-data';
import { longTermLines } from '@/lib/tax-now';

export const dynamic = 'force-dynamic';

/**
 * One taxpayer's long-term sales of equity funds for a financial year, in the income-tax utility's CSV template for Schedule 112A
 * (a resident) or Schedule 115AD(1)(b)(iii) (a non-resident), a minor child's sales included with the parent's:
 * ?fy=2026-27&owner=<id>
 */
export async function GET(req: Request) {
  const { supabase, householdId } = await loadContext();
  if (!householdId) return new Response('Sign in first', { status: 401 });
  const url = new URL(req.url);
  const db = supabase as unknown as SupabaseClient;
  const [loaded, settings] = await Promise.all([loadPortfolio(supabase), loadSettings(db)]);
  const today = loaded.today.toISOString().slice(0, 10);
  let fy = url.searchParams.get('fy') ?? fyOf(today);
  try {
    fyBounds(fy);
  } catch {
    fy = fyOf(today);
  }
  const { estimate } = await loadTaxEstimate(db, {
    loaded,
    config: settings.config,
    rules: settings.rules,
    fy,
  });
  const p = estimate.people.find((x) => x.ownerId === url.searchParams.get('owner'));
  const end = fyBounds(fy).end;
  const rule = effectiveRules(today < end ? today : end, settings.rules)?.rules;
  if (!p || !rule)
    return new Response('Nothing to export for that person and year', { status: 404 });
  const out = schedule112aCsv(longTermLines(p, rule), fy);
  return new Response(out.csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="schedule-112a-115ad-${fy}.csv"`,
      'cache-control': 'no-store',
      'x-rows': String(out.rows),
      'x-left-out': String(out.leftOut),
    },
  });
}
