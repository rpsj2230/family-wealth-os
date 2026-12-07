import {
  DEFAULT_CONFIG,
  buildBankBlocks,
  buildSources,
  personStyles,
  reconcileQueue,
  receivableStatus,
  settingsFromJson,
  type HomeRange,
  type MovementKey,
  type FundForRaise,
} from '@fwos/core';
import {
  capitalDays,
  capitalStart,
  ledgerMovesFor,
  ledgerPositionFor,
  linesSince,
  loadCpuGuard,
  loadLineAmounts,
  loadStatementEnds,
  loadPositionInput,
  loadSettings,
  pageAll,
  unpricedFunds,
} from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Ctx } from './data';
import { bankOverviewOptions } from './bank-overview-options';
import { buildDeposits } from './deposits';
import { fundReturnsOf, loadGoalSummaries } from './goals-view';
import { buildHome, type HomeInput, type HomeModel } from './home';
import { marketDay } from '@fwos/core';
import { fundPace, loadInvestmentView } from './investments';
import { loadPortfolio } from './portfolio-data';
import { versioned } from './versioned';

type Supabase = Ctx['supabase'];

/** How many of the latest recorded values the "latest updates" list keeps. */
const RECENT = 6;

/**
 * Reads everything Home needs for the signed-in household and builds the page model. Row Level Security limits every read to the
 * household. Returns null while nothing has been recorded yet. The portfolio is loaded once and shared by the fund, goal and bank views.
 */
export function loadHome(
  supabase: Supabase,
  range: HomeRange,
  movement?: { key: MovementKey; custom?: { from?: string; to?: string } },
): Promise<HomeModel | null> {
  // read again only when something in the database changed since the last view of the same period
  return versioned('home', [range, movement ?? null, marketDay()], () =>
    readHome(supabase, range, movement),
  );
}

/**
 * Home's model for the daily summary as the app shows it (the e-mail preview, the WhatsApp text): with the week's and the month's
 * "earned in the last N days" (Settings: digest), reused while nothing in the database changed, like Home.
 */
export async function loadHomeForDigest(supabase: Supabase): Promise<HomeModel | null> {
  const dig =
    (await loadSettings(supabase as unknown as SupabaseClient).catch(() => null))?.config.digest ??
    DEFAULT_CONFIG.digest;
  const days = [dig.weekDays, dig.monthDays];
  return versioned('home-digest', [...days, marketDay()], () =>
    readHome(supabase, '1Y', undefined, { earnedDays: days }),
  );
}

/**
 * Home's model read straight from the database, with no page cache: for a job outside a signed-in page (the daily e-mail), which has
 * its own database client and no browser session. `earnedDays` adds "earned in the last N days" figures.
 */
export async function readHome(
  supabase: Supabase,
  range: HomeRange,
  movement?: { key: MovementKey; custom?: { from?: string; to?: string } },
  opts: { earnedDays?: number[] } = {},
): Promise<HomeModel | null> {
  const loaded = await loadPortfolio(supabase);
  const { today, assetRows, obsRows, fdRows, ownerName, portfolio, marketDates } = loaded;
  if (assetRows.length === 0) return null;
  const todayIso = today.toISOString().slice(0, 10);
  // the goals read each fund's own return off the Investments view
  const invLoad = loadInvestmentView(supabase, loaded);
  const [
    settings,
    inv,
    goals,
    snaps,
    insts,
    pols,
    tasks,
    recv,
    pays,
    assetsFull,
    plan,
    inbox,
    serverTime,
  ] = await Promise.all([
    loadSettings(supabase as unknown as SupabaseClient),
    invLoad,
    invLoad.then((v) => loadGoalSummaries(supabase, loaded, fundReturnsOf(v))),
    pageAll<{
      taken_on: string;
      total: number;
      by_type: Record<string, number> | null;
      by_owner: Record<string, number> | null;
      source: string;
    }>((from, to) =>
      supabase
        .from('snapshots')
        .select('taken_on, total, by_type, by_owner, source')
        .order('taken_on', { ascending: true })
        .range(from, to),
    ),
    supabase.from('institutions').select('id, name, deposit_insured'),
    supabase.from('policies').select('id, insurer, renewal_on, expires_on'),
    supabase.from('tasks').select('id, title, due_on').eq('status', 'open'),
    supabase.from('receivables').select('asset_id, counterparty, lent, expected_on'),
    supabase.from('receivable_payments').select('asset_id, amount'),
    supabase
      .from('assets')
      .select(
        'id, owner_id, institution_id, type, status, nickname, account_kind, is_joint, joint_holder_id',
      ),
    supabase.from('plan_settings').select('settings').maybeSingle(),
    supabase
      .from('inbox_messages')
      .select('id', { count: 'exact', head: true })
      .eq('outcome', 'needs_review')
      .is('resolved_at', null),
    // the server-time guard (null when it cannot be read: then Home says nothing about it)
    loadCpuGuard(supabase as unknown as SupabaseClient),
  ]);

  const styles = personStyles([...ownerName.entries()].map(([id, name]) => ({ id, name })));
  const bankNames = Object.fromEntries(
    (insts.data ?? []).map((x) => [x.id as string, x.name as string]),
  );
  const blocks = buildBankBlocks({
    assets: assetRows,
    observations: obsRows,
    fds: fdRows,
    portfolio,
    institutionNames: bankNames,
    today,
    hideMaturedAfterDays: settings.config.deposits.hideMaturedAfterDays,
  });
  const overview = await bankOverviewOptions({
    supabase,
    blocks,
    assetRows,
    institutions: (insts.data ?? []).map((x) => ({
      id: x.id as string,
      deposit_insured: x.deposit_insured as boolean | null,
    })),
    config: settings.config,
    today,
    fx: marketDates.fx,
  });
  const cover = buildDeposits(
    (assetsFull.data ?? []).map((a) => ({
      id: a.id as string,
      ownerId: a.owner_id as string,
      institutionId: (a.institution_id as string | null) ?? null,
      type: a.type as string,
      status: a.status as string,
      nickname: a.nickname as string,
      accountKind: (a.account_kind as string | null) ?? null,
      isJoint: !!a.is_joint,
      jointHolderId: (a.joint_holder_id as string | null) ?? null,
    })),
    portfolio.valued,
    fdRows,
    new Map(Object.entries(bankNames)),
    ownerName,
    today,
    settings.config.deposits.insuranceLimit,
    overview.uninsuredBanks ?? new Set(),
  ).cover;

  const funds: FundForRaise[] = inv.groups.flatMap((g) =>
    g.funds.map((f) => ({
      assetId: f.assetId,
      invested: f.invested,
      startedOn: f.startedOn,
      sipActive: !!f.sipMonthly && !f.sipStopped,
    })),
  );
  const sources = buildSources({
    valued: portfolio.valued,
    assetRows,
    fds: fdRows,
    funds,
    today: todayIso,
    institutionNames: bankNames,
    rules: settings.rules,
    config: settings.config.liquidity,
    nri: settings.config.harvest.nri,
  });

  const paid = new Map<string, number>();
  for (const x of pays.data ?? [])
    paid.set(x.asset_id as string, (paid.get(x.asset_id as string) ?? 0) + Number(x.amount));
  const gifted = new Set(assetRows.filter((a) => a.status === 'gifted').map((a) => a.id));
  const receivables = (recv.data ?? [])
    .filter((r) => !gifted.has(r.asset_id as string))
    .map((r) => {
      const id = r.asset_id as string;
      const s = receivableStatus(
        {
          id,
          lent: Number(r.lent),
          repayments: paid.has(id) ? [{ amount: paid.get(id)!, on: today }] : [],
          expectedOn: r.expected_on ? new Date(`${r.expected_on as string}T00:00:00Z`) : null,
        },
        today,
      );
      return {
        id,
        name: r.counterparty as string,
        outstanding: s.outstanding,
        daysOverdue: s.daysOverdue,
        expectedOn: (r.expected_on as string | null) ?? null,
        settled: s.status === 'settled' || s.status === 'overpaid',
      };
    });

  const names = new Map(assetRows.map((a) => [a.id, a.nickname]));
  const recent = obsRows
    .filter((o) => !o.superseded_by)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, RECENT)
    .map((o) => ({
      id: o.id,
      assetId: o.asset_id,
      name: names.get(o.asset_id) ?? 'Account',
      amount: o.amount * (o.fx_rate ?? 1),
      asOf: o.as_of,
      source: o.source,
    }));
  const planned = settingsFromJson(plan.data?.settings);
  // the prices around the days the period figures look at and around every month boundary of the capital ledger, read once
  // balances abroad entered months apart are spread across those months (Settings: capital.spreadAbroadGaps)
  const position = ledgerPositionFor(
    await loadPositionInput(supabase as unknown as SupabaseClient, loaded, {
      config: settings.config,
      days: capitalDays(
        capitalStart(loaded, settings.config),
        todayIso,
        settings.config.home.changeDays,
      ),
    }),
    loaded.engine.moves,
    settings.config,
  );

  const input: HomeInput = {
    moves: ledgerMovesFor(loaded.engine.moves, position, settings.config),
    abroad: loaded.engine.moves
      .filter((m) => {
        const from = m.fromAssetId ? assetRows.find((a) => a.id === m.fromAssetId) : undefined;
        const to = m.toAssetId ? assetRows.find((a) => a.id === m.toAssetId) : undefined;
        return (
          m.status === 'confirmed' &&
          m.kind === 'transfer' &&
          !!from &&
          !!to &&
          from.currency !== 'INR' &&
          to.currency === 'INR'
        );
      })
      .map((m) => ({ date: m.movedOn, amount: m.amount })),
    ...(movement ? { movement } : {}),
    today: todayIso,
    range,
    styles,
    portfolio,
    blocks,
    overview,
    currencyOf: Object.fromEntries(assetRows.map((a) => [a.id, a.currency])),
    snapshots: snaps.map((s) => ({
      date: s.taken_on,
      total: Number(s.total),
      byType: s.by_type ?? {},
      byOwner: s.by_owner ?? {},
      source: s.source,
    })),
    inv,
    pace: inv.household.funds > 0 ? fundPace(inv) : null,
    goals,
    sipMonthly: inv.household.sipMonthly,
    config: settings.config,
    cover,
    sources,
    receivables,
    policies: (pols.data ?? []).map((p) => ({
      id: p.id as string,
      insurer: p.insurer as string,
      renewalOn: (p.renewal_on as string | null) ?? null,
      expiresOn: (p.expires_on as string | null) ?? null,
    })),
    tasks: (tasks.data ?? [])
      .filter((t) => t.due_on)
      .map((t) => ({ id: t.id as string, title: t.title as string, dueOn: t.due_on as string })),
    openTasks: (tasks.data ?? []).length,
    inboxReview: inbox.count ?? 0,
    serverTime,
    toExplain: await (async () => {
      // the same queue as the Explain movements page, with the bank's own lines
      const sinceDays = Math.max(settings.config.deposits.hideMaturedAfterDays, 120);
      const q = reconcileQueue({
        lines: await loadLineAmounts(
          supabase as unknown as SupabaseClient,
          linesSince(todayIso, sinceDays),
        ),
        position,
        moves: loaded.engine.moves,
        tolerance: settings.config.estimates.unexplainedTolerance,
        sinceDays,
        pairDays: settings.config.estimates.transferPairDays,
        statementsTo: await loadStatementEnds(supabase as unknown as SupabaseClient),
        dueDays: settings.config.statements.dueDays,
      });
      return {
        balances: q.balances.length,
        unexplained: q.balances.reduce((a, b) => a + Math.abs(b.difference), 0),
        funding: q.funding.length,
      };
    })(),
    fundsNoPrice: (await unpricedFunds(supabase as unknown as SupabaseClient, assetRows)).waiting
      .length,
    position,
    monthlySpending: planned.monthlySpendingToday,
    inflation: planned.assumptions.inflation,
    recent,
    newestRecorded: obsRows.reduce<string | null>(
      (m, o) => (!m || o.as_of > m ? o.as_of : m),
      null,
    ),
  };
  const withDay = { ...input, priceDay: marketDay() };
  return buildHome(opts.earnedDays ? { ...withDay, earnedDays: opts.earnedDays } : withDay);
}
