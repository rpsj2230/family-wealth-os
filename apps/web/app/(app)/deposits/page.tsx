import Link from '@/components/Link';
import {
  bankOverview,
  coverCounts,
  depositInterestThisFy,
  depositsVsBest,
  rateOfferFromRow,
  runningDeposits,
  withinReach,
  buildBankBlocks,
  depositsByBank,
  filterBlocksByOwner,
  fixedDepositBlocks,
  maturityLadder,
  personStyles,
} from '@fwos/core';
import { loadSettings } from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { HiddenDepositsNote } from '@/components/HiddenDepositsNote';
import { ListingTools } from '@/components/ListingTools';
import { PageHead } from '@/components/PageHead';
import { PersonFilter } from '@/components/Person';
import { ParamTabs } from '@/components/ParamTabs';
import { Tabs } from '@/components/Tabs';
import { loadContext } from '@/lib/data';
import { buildDeposits, type DepositAsset } from '@/lib/deposits';
import { groupByMonth, summariseDeposits } from '@/lib/deposits-summary';
import { bankBase, depositsExplain } from '@/lib/explain-money';
import { maturedHref, showsMatured } from '@/lib/matured-list';
import { loadBankGrowth } from '@/lib/bank-growth-data';
import { loadPortfolio } from '@/lib/portfolio-data';
import { saveForeignBanks } from './actions';
import { DepositOverviewPanel } from './Overview';
import { CoverTab, MaturitiesTab, RegisterTab, liveLinks } from './Parts';

export const dynamic = 'force-dynamic';

const TABS = ['overview', 'deposits', 'maturities', 'cover'] as const;

export default async function DepositsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; p?: string; g?: string; matured?: string }>;
}) {
  const sp = await searchParams;
  const showAll = showsMatured(sp.matured);
  const tab = (TABS as readonly string[]).includes(sp.tab ?? '')
    ? (sp.tab as (typeof TABS)[number])
    : 'overview';
  const { supabase, householdId } = await loadContext();
  if (!householdId) return <p>Create your household on the dashboard first.</p>;
  const [loaded, assets, banks, settings] = await Promise.all([
    loadPortfolio(supabase),
    supabase
      .from('assets')
      .select(
        'id, owner_id, institution_id, type, status, nickname, account_kind, is_joint, joint_holder_id',
      ),
    supabase.from('institutions').select('id, name, deposit_insured'),
    loadSettings(supabase as unknown as SupabaseClient),
  ]);
  const { today, assetRows, obsRows, fdRows, portfolio, ownerName, hideMaturedAfterDays } = loaded;
  const depositAssets: DepositAsset[] = (assets.data ?? []).map((a) => ({
    id: a.id as string,
    ownerId: a.owner_id as string,
    institutionId: (a.institution_id as string | null) ?? null,
    type: a.type as string,
    status: a.status as string,
    nickname: a.nickname as string,
    accountKind: (a.account_kind as string | null) ?? null,
    isJoint: !!a.is_joint,
    jointHolderId: (a.joint_holder_id as string | null) ?? null,
  }));
  const bankName = new Map((banks.data ?? []).map((b) => [b.id as string, b.name as string]));
  const v = buildDeposits(
    depositAssets,
    portfolio.valued,
    fdRows,
    bankName,
    ownerName,
    today,
    settings.config.deposits.insuranceLimit,
    new Set(
      (banks.data ?? []).filter((b) => b.deposit_insured === false).map((b) => b.id as string),
    ),
    hideMaturedAfterDays,
  );
  const styles = personStyles([...ownerName.entries()].map(([id, name]) => ({ id, name })));
  const who = sp.p && styles[sp.p] ? sp.p : null;
  const group = sp.g === 'bank' || sp.g === 'owner' ? sp.g : 'none';
  const windowDays = Math.max(...settings.config.deposits.maturityAlertDays);
  // the person filter narrows the lists and the figures; insurance cover is always the whole household
  const shown = tab === 'cover' || !who ? v.fds : v.fds.filter((f) => f.ownerId === who);
  const s = summariseDeposits(shown, windowDays);
  // the register leaves out deposits that matured long ago or are confirmed (they are in no total); ?matured=all lists them, dimmed
  const hiddenFds = shown.filter((f) => f.listState === 'hidden');
  const registerFds = showAll ? shown : shown.filter((f) => f.listState !== 'hidden');
  const hiddenCounts = {
    hidden: hiddenFds.length,
    confirmed: hiddenFds.filter((f) => ['matured', 'renewed', 'closed'].includes(f.status)).length,
    // the Deposits page lists deposits only
    closedAccounts: 0,
  };
  const keepQuery = {
    tab,
    p: who,
    g: group === 'none' ? null : group,
  };
  const blocks = fixedDepositBlocks(
    buildBankBlocks({
      assets: assetRows,
      observations: obsRows,
      fds: fdRows,
      portfolio,
      institutionNames: Object.fromEntries(bankName),
      today,
      hideMaturedAfterDays,
    }),
  );
  const scoped = who && tab !== 'cover' ? filterBlocksByOwner(blocks, who) : blocks;
  const overview = bankOverview(scoped, {
    today,
    soonDays: settings.config.reminders.maturitySoonDays,
    defaultSavingsRate: settings.config.estimates.savingsRate,
    tdsRate: settings.config.estimates.interestTdsRate,
  });
  const todayIso = today.toISOString().slice(0, 10);
  const overBanks = Object.values(v.cover.byBank).filter((b) => b.uninsured > 0).length;
  const depBanks = depositsByBank(scoped, todayIso);
  const depLadder = maturityLadder(scoped);
  // "Also on this page" (money words v6): this FY's interest, and each deposit against today's best offer for its term
  const running = runningDeposits(scoped);
  const offerRows = await supabase
    .from('rate_offers')
    .select(
      'id, bank, product, account_kind, tenure_from_months, tenure_to_months, rate, conditions, source_kind, checked_on, balance_from, balance_to, tenure_days, source_note, source_url',
    );
  const offers = withinReach(
    ((offerRows.data ?? []) as unknown as Record<string, unknown>[]).map(rateOfferFromRow),
    settings.config.rates.maxAmount,
  );
  const fyInterest = depositInterestThisFy(running, todayIso);
  const vsBest = depositsVsBest(running, offers, settings.config.rates.nroTaxRate);
  const growth = await loadBankGrowth(
    supabase as unknown as SupabaseClient,
    loaded,
    settings.config,
    {
      owner: who && tab !== 'cover' ? who : null,
      rows: scoped.flatMap((b) => b.sections.flatMap((sct) => sct.rows)),
      fdNow: overview.parts.fd.current,
      cashNow: 0,
    },
  );
  const exD = depositsExplain(
    overview,
    bankBase({
      today: todayIso,
      scope: who ? (styles[who]?.name ?? null) : null,
      blocks: scoped,
      savingsRate: settings.config.estimates.savingsRate,
      tdsRate: settings.config.estimates.interestTdsRate,
    }),
    false,
    {
      cover: { limit: v.cover.limit, uninsured: v.cover.uninsured, ...coverCounts(v.cover) },
      toConfirm: s.confirm.length,
      banks: depBanks,
      ladder: depLadder,
      growth,
    },
  );

  return (
    <>
      <PageHead
        title="Deposits"
        subtitle={
          <>
            Every fixed deposit, when it matures and what comes back, and how much of your money the
            deposit insurance covers. <Link href="/import#history-coverage">Balance history</Link>
          </>
        }
        pills={[
          s.confirm.length > 0
            ? { label: `${s.confirm.length} to confirm`, tone: 'warn' }
            : { label: 'Nothing to confirm', tone: 'ok' },
          ...(v.cover.uninsured > 0
            ? [{ label: 'money above the insured limit', tone: 'warn' as const }]
            : []),
        ]}
        actions={
          <>
            <Link className="btn primary" href="/monthly">
              Update deposits
            </Link>
            <Link className="btn" href="/accounts">
              Accounts
            </Link>
          </>
        }
      />
      <Tabs
        base="/deposits"
        current={tab}
        keep={who ? { p: who } : {}}
        tabs={[
          { key: 'overview', label: 'Overview' },
          { key: 'deposits', label: 'Deposits', badge: s.runningCount },
          { key: 'maturities', label: 'Maturities', badge: s.confirm.length },
          { key: 'cover', label: 'Insurance cover', badge: overBanks },
        ]}
      />
      {tab !== 'cover' && (
        <PersonFilter
          people={Object.values(styles)}
          basePath="/deposits"
          current={who}
          keep={{ tab }}
        />
      )}
      {tab === 'overview' && (
        <DepositOverviewPanel
          ex={exD}
          growth={growth}
          fyInterest={fyInterest}
          vsBest={vsBest}
          o={overview}
          banks={depBanks}
          ladder={depLadder}
          cover={{ limit: v.cover.limit, uninsured: v.cover.uninsured, ...coverCounts(v.cover) }}
          toConfirm={s.confirm.length}
          styles={styles}
          scope={who ? (styles[who]?.name ?? null) : null}
        />
      )}
      {tab !== 'overview' && (
        <ListingTools name={`deposits-${tab}`}>
          {tab === 'deposits' && (
            <>
              <ParamTabs
                base="/deposits"
                param="g"
                label="Group the deposits"
                current={group}
                keep={{ tab, p: who ?? undefined }}
                tabs={[
                  { key: 'none', label: 'One list' },
                  { key: 'bank', label: 'By bank' },
                  { key: 'owner', label: 'By person' },
                ]}
              />
              <RegisterTab
                fds={registerFds}
                styles={styles}
                links={liveLinks}
                group={group}
                allHidden={hiddenCounts.hidden > 0}
              />
              <HiddenDepositsNote
                counts={hiddenCounts}
                showAll={showAll}
                showHref={maturedHref('/deposits', keepQuery, true)}
                hideHref={maturedHref('/deposits', keepQuery, false)}
              />
            </>
          )}
          {tab === 'maturities' && (
            <MaturitiesTab
              s={s}
              months={groupByMonth(shown)}
              windowDays={windowDays}
              windows={settings.config.deposits.maturityAlertDays}
              today={todayIso}
              links={liveLinks}
              styles={styles}
            />
          )}
          {tab === 'cover' && (
            <CoverTab
              v={v}
              links={liveLinks}
              banks={(banks.data ?? [])
                .map((b) => ({
                  id: b.id as string,
                  name: b.name as string,
                  outside: b.deposit_insured === false,
                }))
                .sort((a, b) => a.name.localeCompare(b.name))}
              saveForeign={saveForeignBanks}
            />
          )}
        </ListingTools>
      )}
    </>
  );
}
