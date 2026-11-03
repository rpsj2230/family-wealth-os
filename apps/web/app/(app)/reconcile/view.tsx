import { redirect } from 'next/navigation';
import {
  categoryLabel,
  interestCheck,
  LINE_CLASS_LABEL,
  balanceEvidence,
  disagreements,
  positionInputFrom,
  reconcileQueue,
  statementCoverage,
  lastDueMonthEnd,
} from '@fwos/core';
import {
  ALERTS_FILE,
  capitalStart,
  linesSince,
  loadFeedStatus,
  loadLineAmounts,
  loadStatementEnds,
  loadSettings,
} from '@fwos/data';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PageHead } from '@/components/PageHead';
import { Tabs } from '@/components/Tabs';
import { loadHistoryReview } from '@/lib/history-data';
import { holdingLabels } from '@/lib/holding-label';
import { loadReportedInterest } from '@/lib/interest-data';
import { loadStatements, statementPicture, type StoredBankStatement } from '@fwos/data';
import { positionFor } from '@fwos/data';
import { loadAccess, loadContext } from '@/lib/data';
import { loadPortfolio } from '@/lib/portfolio-data';
import { confirmProceeds, explainBalance, recordFunding } from './actions';
import { AllLines } from './AllLines';
import { Feed } from './Feed';
import { History } from './History';
import { Interest, type InterestAnswer } from './Interest';
import { Statements, type CoveredMove } from './Statements';
import { TrailCheck } from './TrailCheck';
import { accountsOrder } from '@/lib/accounts-order';
import { Recent, type StatementLineView } from './Recent';
import './reconcile.css';

/** The tabs of each page: Explain movements is what needs you; Transactions is every line, to look up and check. */
export const ACTION_TABS = ['recent', 'history'] as const;
export const TRANSACTION_TABS = ['lines', 'statements', 'interest', 'feed'] as const;
type Tab = (typeof ACTION_TABS)[number] | (typeof TRANSACTION_TABS)[number];

/**
 * Two pages from one view. Explain movements: the few answers that make own money and profit exact; each item comes with the
 * likeliest answer chosen and the reason, nothing is assigned until a person saves it, and saving the same answer twice changes
 * nothing. Transactions: every bank line with what it counts as and its tag, the statements on file, the interest the banks
 * reported, and the bank feed.
 */
export async function MovementsView({
  section,
  searchParams,
}: {
  section: 'actions' | 'transactions';
  searchParams: Promise<{ msg?: string; tab?: string; tag?: string }>;
}) {
  const { msg, tab: tabParam, tag: tagParam } = await searchParams;
  const allowed: readonly string[] = section === 'actions' ? ACTION_TABS : TRANSACTION_TABS;
  const tab = (
    allowed.includes(tabParam ?? '') ? tabParam : section === 'actions' ? 'recent' : 'lines'
  ) as Tab;
  if ((await loadAccess()).role === 'emergency_viewer') redirect('/emergency');
  const { supabase } = await loadContext();
  const loaded = await loadPortfolio(supabase);
  const { config } = await loadSettings(supabase as unknown as SupabaseClient);
  const today = loaded.today.toISOString().slice(0, 10);
  const position = positionInputFrom({
    assets: loaded.assetRows,
    observations: [...loaded.obsRows, ...loaded.sheetObs],
    fds: loaded.fdRows,
    config,
    today,
    ...(loaded.engine.extras.moves ? { moves: loaded.engine.extras.moves } : {}),
    ...(loaded.engine.extras.rates ? { rates: loaded.engine.extras.rates } : {}),
    ...(loaded.engine.extras.placements ? { placements: loaded.engine.extras.placements } : {}),
    ...(loaded.bank ? { bank: loaded.bank } : {}),
  });
  const recentDays = Math.max(config.deposits.hideMaturedAfterDays, 120);
  // the bank's lines from a year before the window: the balance before the first one in it may be months older
  const lineAmounts = await loadLineAmounts(
    supabase as unknown as SupabaseClient,
    linesSince(today, recentDays),
  );
  const statementsTo = await loadStatementEnds(supabase as unknown as SupabaseClient);
  const q = reconcileQueue({
    lines: lineAmounts,
    statementsTo,
    dueDays: config.statements.dueDays,
    position,
    moves: loaded.engine.moves,
    tolerance: config.estimates.unexplainedTolerance,
    sinceDays: recentDays,
    pairDays: config.estimates.transferPairDays,
  });
  const owner = (id: string) => loaded.ownerName.get(id) ?? '';
  const accounts = loaded.assetRows.filter(
    (a) => a.type === 'bank_account' && a.status !== 'gifted',
  );
  const deposits = loaded.assetRows.filter(
    (a) => a.type === 'fixed_deposit' && a.status !== 'gifted',
  );
  const history =
    tab === 'history'
      ? await loadHistoryReview(supabase as unknown as SupabaseClient, loaded, config, recentDays)
      : null;
  // what tells holdings apart in a list: bank, name, last digits, a deposit's amount and maturity, and whose it is
  const banks = await supabase.from('institutions').select('id, name');
  const bankName = new Map(
    ((banks.data ?? []) as { id: string; name: string }[]).map((b) => [b.id, b.name]),
  );
  const fdOf = new Map(loaded.fdRows.map((f) => [f.asset_id, f]));
  const labels = holdingLabels(
    loaded.assetRows.map((a) => {
      const f = fdOf.get(a.id);
      return {
        id: a.id,
        nickname: a.label || a.nickname,
        owner: owner(a.owner_id),
        bank: a.institution_id ? (bankName.get(a.institution_id) ?? null) : null,
        last4: a.identifier_last4 ?? null,
        fd: f ? { principal: Number(f.principal), maturityOn: f.maturity_on } : null,
      };
    }),
  );
  const holdings = loaded.assetRows
    .filter((a) => a.status !== 'gifted')
    .map((a) => ({ id: a.id, label: labels[a.id]! }))
    .sort((x, y) => x.label.localeCompare(y.label));
  const interest = tab === 'interest' ? await interestTab() : null;
  const statements = tab === 'statements' || tab === 'lines' ? await statementsTab() : null;
  const { householdId } = await loadContext();
  const feed =
    tab === 'feed' && householdId
      ? await loadFeedStatus(supabase as unknown as SupabaseClient, householdId)
      : null;
  const recentLines = tab === 'recent' && q.balances.length ? await linesForBalances() : {};

  /**
   * Recent: for each balance that changed more than expected, the account's own statement lines between the two balances, with
   * what the rules make of each, so the difference can be explained from what the bank wrote.
   */
  async function linesForBalances(): Promise<Record<string, StatementLineView[]>> {
    const stored = await loadStatements(supabase as unknown as SupabaseClient);
    const picture = statementPicture(stored, loaded, config, positionFor(loaded, config, true));
    const cls = new Map(picture.classified.map((c) => [c.id, c]));
    const out: Record<string, StatementLineView[]> = {};
    for (const b of q.balances)
      out[b.key] = picture.lines
        .filter((l) => l.assetId === b.assetId && l.date > b.from.date && l.date <= b.to.date)
        .sort((x, y) => x.date.localeCompare(y.date))
        .map((l) => ({
          id: l.id,
          date: l.date,
          amount: l.amount,
          narration: l.narration,
          // the kind, and what it was spent on or came in as when known ("Spending · Flights")
          what: [
            LINE_CLASS_LABEL[cls.get(l.id)?.cls ?? 'ask_in'],
            cls.get(l.id)?.category ? categoryLabel(cls.get(l.id)!.category!) : null,
          ]
            .filter(Boolean)
            .join(' · '),
          why: cls.get(l.id)?.reason ?? '',
        }));
    return out;
  }

  /** Bank statements: every line sorted, and the answers given by hand that the statements now cover. */
  async function statementsTab() {
    const stored = await loadStatements(supabase as unknown as SupabaseClient);
    const picture = statementPicture(stored, loaded, config, positionFor(loaded, config, true));
    const covered: CoveredMove[] = loaded.engine.moves
      .filter(
        (m) =>
          m.status === 'confirmed' &&
          m.source !== 'statement' &&
          !/^(stmt|ais):/.test(m.idemKey ?? '') &&
          (m.fromAssetId === null) !== (m.toAssetId === null),
      )
      .map((m) => ({
        id: m.id,
        on: m.movedOn,
        amount: m.amount,
        kind: m.kind,
        assetId: (m.toAssetId ?? m.fromAssetId)!,
        into: m.fromAssetId === null,
      }))
      .filter((m) =>
        stored.statements.some(
          (s) => s.asset_id === m.assetId && m.on >= s.from_on && m.on <= s.to_on,
        ),
      );
    return { stored, picture, covered };
  }

  /** Interest: each stored AIS or Form 26AS against the estimate for the same person's taxable accounts, and the years already settled. */
  async function interestTab() {
    const nre = new Set(loaded.assetRows.filter((a) => a.account_kind === 'NRE').map((a) => a.id));
    const ownerOf = new Map(loaded.assetRows.map((a) => [a.id, a.owner_id]));
    // interest already put right from bank statements, by person and year (taxable accounts only: the AIS leaves NRE out)
    const fromStatements = new Map<string, number>();
    for (const m of loaded.engine.moves) {
      const k = /^stmt:([^:]+):int:(\d{4}-\d{2})$/.exec(m.idemKey ?? '');
      if (!k || m.status !== 'confirmed' || nre.has(k[1]!)) continue;
      const key = `${ownerOf.get(k[1]!) ?? ''}|${k[2]}`;
      fromStatements.set(
        key,
        (fromStatements.get(key) ?? 0) + (m.fromAssetId === null ? m.amount : -m.amount),
      );
    }
    const rows = interestCheck({
      position: positionFor(loaded, config, true),
      recorded: (ownerId, fy) => fromStatements.get(`${ownerId}|${fy}`) ?? 0,
      statements: await loadReportedInterest(supabase as unknown as SupabaseClient),
      taxable: (id) => !nre.has(id),
      tolerance: {
        rupees: config.estimates.unexplainedTolerance,
        share: config.estimates.reconcileTolerance,
      },
      coveredFrom: capitalStart(loaded, config),
    });
    const answers: InterestAnswer[] = loaded.engine.moves
      .filter((m) => m.status === 'confirmed' && /^ais:[^:]+:\d{4}-\d{2}$/.test(m.idemKey ?? ''))
      .map((m) => {
        const [, ownerId = '', fy = ''] = m.idemKey!.split(':');
        return {
          key: m.idemKey!,
          ownerId,
          fy,
          amount: m.fromAssetId === null ? m.amount : -m.amount,
          assetId: m.toAssetId ?? m.fromAssetId,
        };
      });
    const accountsOf: Record<string, { id: string; label: string }[]> = {};
    for (const a of accounts)
      (accountsOf[a.owner_id] ??= []).push({ id: a.id, label: labels[a.id]! });
    for (const list of Object.values(accountsOf))
      list.sort((x, y) => x.label.localeCompare(y.label));
    return { rows, answers, accountsOf };
  }

  return (
    <>
      {section === 'actions' ? (
        <PageHead
          title="Explain movements"
          subtitle="Only what needs you: where matured money went, what a balance change was, and where a new deposit's money came from, each with the likeliest answer already chosen. Every bank line is on Transactions."
          pills={[
            q.count === 0
              ? { label: 'Nothing to explain', tone: 'ok' }
              : { label: `${q.count} to explain`, tone: 'warn' },
          ]}
        />
      ) : (
        <PageHead
          title="Transactions"
          subtitle="Every bank line of every account, with what it counts as and its tag, given by themselves; the statements on file, the interest your banks reported, and whether each account's bank e-mails are complete. Nothing here needs you."
        />
      )}
      {msg && (
        <p className="notice ok" role="status">
          {msg}
        </p>
      )}
      <Tabs
        base={section === 'actions' ? '/reconcile' : '/transactions'}
        current={tab}
        tabs={
          section === 'actions'
            ? [
                { key: 'recent', label: 'Recent', badge: q.count || null },
                { key: 'history', label: 'Earlier months' },
              ]
            : [
                { key: 'lines', label: 'All transactions' },
                { key: 'statements', label: 'Bank statements' },
                { key: 'interest', label: 'Interest (AIS)' },
                { key: 'feed', label: 'Bank feed' },
              ]
        }
      />
      {tab === 'lines' && statements ? (
        <AllLines
          rows={(() => {
            const cls = new Map(statements.picture.classified.map((c) => [c.id, c]));
            // a line with no balance (a bank alert that gives none) takes the balance before it plus its amount
            const worked = new Map<string, number>();
            const last = new Map<string, number>();
            for (const l of [...statements.stored.lines]
              .map((l, i) => ({ l, i }))
              .sort((a, b) => a.l.txn_on.localeCompare(b.l.txn_on) || a.i - b.i)
              .map((x) => x.l)) {
              if (l.balance !== null) last.set(l.asset_id, Number(l.balance));
              else if (last.has(l.asset_id)) {
                const b = Math.round((last.get(l.asset_id)! + Number(l.amount)) * 100) / 100;
                worked.set(l.id, b);
                last.set(l.asset_id, b);
              }
            }
            return statements.stored.lines.map((l) => {
              const c = cls.get(l.id);
              return {
                id: l.id,
                date: l.txn_on,
                amount: Number(l.amount),
                balance: l.balance === null ? (worked.get(l.id) ?? null) : Number(l.balance),
                balanceWorked: l.balance === null && worked.has(l.id),
                narration: l.narration,
                kind: c ? LINE_CLASS_LABEL[c.cls] : 'Not sorted yet',
                tag: c?.category ? categoryLabel(c.category) : null,
                bestGuess: !!c?.reason.startsWith('Best guess'),
                account: labels[l.asset_id] ?? 'An account',
                assetId: l.asset_id,
                toAnswer: !c || c.cls === 'ask_in' || c.cls === 'ask_out',
              };
            });
          })()}
          tag={tagParam ? categoryLabel(tagParam) : ''}
        />
      ) : feed ? (
        <Feed rows={feed.rows} mail={feed.mail} />
      ) : statements ? (
        <>
          <Statements
            statements={statements.stored.statements}
            lines={statements.picture.lines}
            classified={statements.picture.classified}
            interest={statements.picture.interest}
            labels={labels}
            covered={statements.covered}
            rules={statements.stored.rules}
            holdings={loaded.assetRows
              .filter((a) => a.status !== 'gifted' && a.status !== 'merged')
              .map((a) => ({ id: a.id, label: labels[a.id]!, type: a.type }))
              .sort((x, y) => x.label.localeCompare(y.label))}
            ownNames={[...loaded.ownerName.values()]}
            shelf={
              loaded.bank
                ? {
                    ...coverageOf(
                      loaded,
                      statements.stored.statements,
                      today,
                      config.statements.dueDays,
                    ),
                    ...accountsOrder(loaded.assetRows, (id) => bankName.get(id)),
                    closed: loaded.assetRows
                      .filter((a) => a.status !== 'active' && a.status !== 'stopped')
                      .map((a) => a.id),
                  }
                : undefined
            }
            today={today}
            dueDays={config.statements.dueDays}
          />
          <TrailCheck
            lines={statements.picture.lines}
            classified={statements.picture.classified}
            labels={labels}
            ownNames={[...loaded.ownerName.values()]}
            ownerNames={Object.fromEntries(loaded.ownerName)}
            borrowers={loaded.assetRows
              .filter((a) => a.type === 'receivable')
              .map((a) => a.nickname.replace(/^(loan|money lent|gift)\s+to\s+/i, ''))}
            minimum={config.statements.reviewAbove}
          />
        </>
      ) : interest ? (
        <Interest
          rows={interest.rows}
          answers={interest.answers}
          ownerName={Object.fromEntries(loaded.ownerName)}
          accountsOf={interest.accountsOf}
        />
      ) : history ? (
        <History
          review={history.review}
          answers={history.answers}
          holdings={holdings}
          opening={history.opening}
          minimum={config.capital.reviewMinimum}
          minimumPct={config.capital.reviewMinimumPct}
        />
      ) : (
        <Recent
          q={q}
          accounts={accounts}
          deposits={deposits}
          ownerName={Object.fromEntries(loaded.ownerName)}
          labels={labels}
          today={today}
          tolerance={config.estimates.unexplainedTolerance}
          act={{ confirmProceeds, explainBalance, recordFunding }}
          linesFor={recentLines}
        />
      )}
    </>
  );
}

/**
 * The coverage map's figures: every rupee bank account from its first record or first statement (whichever is earlier) to today, or
 * to its last record when it is no longer held, against its statements (with their opening and closing balances, for the chain);
 * and the typed balances inside covered periods that are not the bank's.
 */
function coverageOf(
  loaded: Awaited<ReturnType<typeof loadPortfolio>>,
  stmts: StoredBankStatement[],
  today: string,
  dueDays: number,
) {
  const bank = loaded.bank!;
  const recs = new Map<string, string[]>();
  // the account's first record: a balance a statement proved (its opening, on the day before it starts) is not one
  for (const o of loaded.obsRows.filter((x) => x.source !== 'statement'))
    recs.set(o.asset_id, [...(recs.get(o.asset_id) ?? []), o.as_of]);
  const accounts = loaded.assetRows
    .filter(
      (a) =>
        a.type === 'bank_account' &&
        a.currency === 'INR' &&
        a.status !== 'gifted' &&
        a.status !== 'merged',
    )
    .flatMap((a) => {
      const ds = [...(recs.get(a.id) ?? []), ...(bank.spans[a.id] ?? []).map((s) => s.from)].sort();
      const held = a.status === 'active' || a.status === 'stopped';
      return ds.length
        ? [
            {
              assetId: a.id,
              from: ds[0]!,
              to: held ? lastDueMonthEnd(today, dueDays) : ds[ds.length - 1]!,
            },
          ]
        : [];
    });
  return {
    coverage: statementCoverage(
      accounts,
      stmts
        .filter((s) => s.file_label !== ALERTS_FILE)
        .map((s) => ({
          assetId: s.asset_id,
          from: s.from_on,
          to: s.to_on,
          opening: s.opening === null ? null : Number(s.opening),
          closing: s.closing === null ? null : Number(s.closing),
        })),
      balanceEvidence(loaded.obsRows, bank.alerts),
    ),
    untrusted: bank.untrusted ?? [],
    disagreements: disagreements(
      loaded.obsRows.map((o) => ({ assetId: o.asset_id, date: o.as_of, amount: Number(o.amount) })),
      bank,
      1,
    ),
  };
}
