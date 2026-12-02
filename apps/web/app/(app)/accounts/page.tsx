import type { ReactNode } from 'react';
import Link from '@/components/Link';
import {
  bankFiguresBy,
  bankOverview,
  buildBankBlocks,
  filterBlocksByOwner,
  formatInrCompact,
  personStyles,
  withoutHiddenDeposits,
} from '@fwos/core';
import { BankTable } from '@/components/BankTable';
import { GrandTotal } from '@/components/GrandTotal';
import { cashSplit } from '@/lib/cash-split';
import { HiddenDepositsNote } from '@/components/HiddenDepositsNote';
import { AddButton } from '@/components/QuickEdit';
import { QuickEditHost } from '@/components/QuickEditHost';
import { ListingTools } from '@/components/ListingTools';
import { ACCOUNT_FACETS } from '@/lib/account-facets';
import { PageHead } from '@/components/PageHead';
import { PersonFilter } from '@/components/Person';
import { Tabs } from '@/components/Tabs';
import { foreignLines } from '@/lib/accounts-summary';
import { loadContext } from '@/lib/data';
import { loadPortfolio } from '@/lib/portfolio-data';
import { cashRatesFor, loadOffers } from '@/lib/rates-view';
import { quickModel } from '@/lib/quick-edit';
import { maturedHref, showsMatured } from '@/lib/matured-list';
import { loadFxHint, loadJointHolders } from '@/lib/quick-edit-data';
import { loadTidyPlan } from '@/lib/tidy-notes';
import { loadHelplines, loadNominees, loadSettings } from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadBankGrowth, loadInflation } from '@/lib/bank-growth-data';
import { accountsExplain, bankBase } from '@/lib/explain-money';
import { BankOverviewPanel } from './BankOverview';
import { ForeignCard, ManageCards } from './Parts';
import { saveBankNote } from './actions';

export const dynamic = 'force-dynamic';

const TABS = ['overview', 'banks', 'manage'] as const;

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; tab?: string; edit?: string; matured?: string }>;
}) {
  const { p, tab: rawTab, edit, matured } = await searchParams;
  const showAll = showsMatured(matured);
  const tab = (TABS as readonly string[]).includes(rawTab ?? '')
    ? (rawTab as (typeof TABS)[number])
    : 'overview';
  const { supabase, householdId } = await loadContext();
  if (!householdId) return <p>Create your household on the dashboard first.</p>;
  const [loaded, inst, settings, offers, jointHolders, fxHint, inflation, nominees, helplines] =
    await Promise.all([
      loadPortfolio(supabase),
      supabase.from('institutions').select('id, name, notes, deposit_insured'),
      loadSettings(supabase as unknown as SupabaseClient),
      loadOffers(supabase),
      loadJointHolders(supabase as unknown as SupabaseClient),
      loadFxHint(supabase as unknown as SupabaseClient),
      loadInflation(supabase as unknown as SupabaseClient),
      loadNominees(supabase as unknown as SupabaseClient),
      loadHelplines(supabase as unknown as SupabaseClient),
    ]);
  const {
    today,
    assetRows,
    obsRows,
    fdRows,
    ownerName,
    portfolio,
    marketDates,
    hideMaturedAfterDays,
  } = loaded;
  const styles = personStyles([...ownerName.entries()].map(([id, name]) => ({ id, name })));
  const who = p && styles[p] ? p : null;
  const names = Object.fromEntries(
    (inst.data ?? []).map((i) => [i.id as string, i.name as string]),
  );
  const notes = Object.fromEntries(
    (inst.data ?? []).filter((i) => i.notes).map((i) => [i.id as string, i.notes as string]),
  );
  const all = buildBankBlocks({
    assets: assetRows,
    observations: obsRows,
    fds: fdRows,
    portfolio,
    institutionNames: names,
    today,
    hideMaturedAfterDays,
    moves: loaded.engine.moves,
  });
  // a deposit that matured long ago or is confirmed leaves the rows (never the totals: it is in none); ?matured=all lists it again, dimmed
  const { blocks, counts: hiddenCounts } = withoutHiddenDeposits(
    who ? filterBlocksByOwner(all, who) : all,
    showAll,
  );
  const cashRates = cashRatesFor(
    blocks.flatMap((b) =>
      b.sections.flatMap((sct) => sct.rows.map((r) => ({ ...r, bank: b.name }))),
    ),
    new Map(assetRows.map((a) => [a.id, a.interest_rate ?? null])),
    offers,
    settings.config.estimates.savingsRate,
  );
  const overview = bankOverview(blocks, {
    today,
    soonDays: settings.config.reminders.maturitySoonDays,
    savingsRates: Object.fromEntries(Object.entries(cashRates).map(([id, c]) => [id, c.rate])),
    defaultSavingsRate: settings.config.estimates.savingsRate,
    tdsRate: settings.config.estimates.interestTdsRate,
    insuranceLimit: settings.config.deposits.insuranceLimit,
    uninsuredBanks: new Set(
      (inst.data ?? []).filter((i) => i.deposit_insured === false).map((i) => i.id as string),
    ),
    jointHolders,
    fx: marketDates.fx,
  });
  const growth = await loadBankGrowth(
    supabase as unknown as SupabaseClient,
    loaded,
    settings.config,
    {
      owner: who,
      rows: blocks.flatMap((b) => b.sections.flatMap((sct) => sct.rows)),
      fdNow: overview.parts.fd.current,
      cashNow: overview.parts.cash.current,
    },
  );
  const exA = accountsExplain(
    overview,
    bankBase({
      today: today.toISOString().slice(0, 10),
      scope: who ? styles[who]!.name : null,
      blocks,
      rates: cashRates,
      savingsRate: settings.config.estimates.savingsRate,
      tdsRate: settings.config.estimates.interestTdsRate,
    }),
    false,
    growth,
  );
  const quick = quickModel({
    blocks: all,
    assets: assetRows,
    fds: fdRows,
    ownerNames: Object.fromEntries(ownerName),
    institutions: (inst.data ?? []).map((i) => ({ id: i.id as string, name: i.name as string })),
    jointHolders,
    nominees,
  });
  const todayIso = today.toISOString().slice(0, 10);
  const withEditor = (children: ReactNode) => (
    <QuickEditHost
      model={quick}
      styles={styles}
      today={todayIso}
      fxHint={fxHint}
      initialOpen={edit ?? null}
    >
      {children}
    </QuickEditHost>
  );
  const rows = withoutHiddenDeposits(all, showAll).blocks.flatMap((b) =>
    b.sections.flatMap((s) => s.rows),
  );
  const assumed = rows.filter((r) => r.kindInferred).length;
  const month = today.toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  // up to date: a balance to the last day of last month or later (a month's statement comes after it ends)
  const lastMonthEnd = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0),
  ).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  // each person's money in banks (the same rows the overview adds up), not their whole net worth
  const totals = Object.fromEntries(
    bankFiguresBy(all, 'owner', today.toISOString().slice(0, 10)).map((r) => [
      r.key,
      formatInrCompact(r.current),
    ]),
  );

  const pills = [
    overview.needsYou > 0
      ? {
          label: `${overview.needsYou} need${overview.needsYou === 1 ? 's' : ''} you`,
          tone: 'warn' as const,
        }
      : { label: 'Nothing waiting', tone: 'ok' as const },
    {
      label: `${overview.banksDone} of ${overview.banks} banks up to date (to ${lastMonthEnd} or later)`,
      tone: 'info' as const,
    },
  ];
  const head = (
    <PageHead
      title="Accounts"
      subtitle={
        <>
          Every bank in your sheet&rsquo;s order, with each person&rsquo;s savings and deposits.
          Press Edit on a line to change it.{' '}
          <Link href="/import#history-coverage">Balance history</Link>
        </>
      }
      pills={pills}
      actions={
        <>
          <Link className="btn primary" href="/monthly">
            Update balances
          </Link>
          <AddButton label="Add an account" />
          <Link className="btn" href="/accounts?tab=manage">
            Manage
          </Link>
        </>
      }
    />
  );

  const tabs = (
    <Tabs
      base="/accounts"
      current={tab}
      tabs={tabList(assumed)}
      {...(who ? { keep: { p: who } } : {})}
    />
  );
  const people = (
    <PersonFilter
      people={Object.values(styles)}
      basePath="/accounts"
      current={who}
      totals={totals}
      keep={{ tab }}
    />
  );

  if (tab === 'manage') {
    const tidy = await loadTidyPlan(supabase);
    return withEditor(
      <>
        {head}
        {tabs}
        <p className="lead muted">
          Tools for many accounts at once, and for the order of the list. To change one account,
          press Edit on its line under Banks.
        </p>
        <ManageCards
          facts={{
            assumedTypes: assumed,
            notesToMove: tidy.plan.assets.length,
            banks: all.length,
            accounts: rows.length,
          }}
        />
      </>,
    );
  }

  if (tab === 'overview')
    return withEditor(
      <>
        {head}
        {tabs}
        {people}
        <BankOverviewPanel
          ex={exA}
          growth={growth}
          inflation={inflation}
          byBank={bankFiguresBy(blocks, 'bank', todayIso)}
          byPerson={bankFiguresBy(blocks, 'owner', todayIso, Object.fromEntries(ownerName))}
          o={overview}
          styles={styles}
          month={month}
          scope={who ? styles[who]!.name : null}
        />
      </>,
    );

  const foreign = foreignLines(
    who ? assetRows.filter((a) => a.owner_id === who) : assetRows,
    obsRows,
    new Map(portfolio.valued.map((v) => [v.assetId, v.estimate?.estimatedAmount ?? null])),
    marketDates.fx,
  );

  return withEditor(
    <>
      {head}
      {tabs}
      {people}
      <ListingTools name="accounts" facets={ACCOUNT_FACETS}>
        <BankTable
          blocks={blocks}
          styles={styles}
          soonDays={settings.config.reminders.maturitySoonDays}
          notes={notes}
          helplines={helplines}
          saveNote={saveBankNote}
          cashRates={cashRates}
        />
        <GrandTotal
          invested={overview.invested}
          maturity={overview.maturity}
          current={overview.current}
          lines={overview.accounts + overview.deposits}
          scope={who ? styles[who]!.name : null}
          why={exA['accounts.grand']}
          cash={cashSplit(blocks)}
        />
      </ListingTools>
      <HiddenDepositsNote
        counts={hiddenCounts}
        showAll={showAll}
        showHref={maturedHref('/accounts', { tab: 'banks', p: who }, true)}
        hideHref={maturedHref('/accounts', { tab: 'banks', p: who }, false)}
      />
      <ForeignCard lines={foreign} styles={styles} />
      <details className="disclose">
        <summary>How these values are worked out</summary>
        <ul className="list small muted">
          <li>
            A fixed deposit is valued from its rate and start date, and equals the full amount on
            the maturity date. Today&apos;s wealth uses these values.
          </li>
          <li>
            Savings show the last balance recorded, moved forward at the bank&apos;s rate when the
            balance is old. The Updated column says who recorded it and when.
          </li>
          <li>
            A deposit past its maturity date is counted once, at what it paid out, until you say
            where the money went (<Link href="/reconcile">Explain movements</Link>); if a new
            deposit or a later balance already holds it, it is not counted twice. Press Confirm
            matured once it has been paid out. It stays on this list for the number of days set in{' '}
            <Link href="/settings#limits">Settings</Link>, then it is hidden (Show matured brings it
            back).
          </li>
        </ul>
      </details>
    </>,
  );
}

function tabList(assumed: number) {
  return [
    { key: 'overview', label: 'Overview' },
    { key: 'banks', label: 'Banks' },
    { key: 'manage', label: 'Manage', badge: assumed },
  ];
}
