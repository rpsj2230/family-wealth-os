'use client';

import Link from '@/components/Link';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from 'react';
import { BUY_KINDS, formatInr, type PersonStyle } from '@fwos/core';
import {
  buildAddFund,
  buildFundSave,
  buildTxn,
  draftOf,
  EMPTY_FUND,
  savedMessage,
  SELL_KINDS,
  TXN_KINDS,
  txnToSend,
  typed,
  type AddFundDraft,
  type AddFundPayload,
  type FundDraft,
  type FundEditRow,
  type FundSavePayload,
  type TxnDraft,
} from '@/lib/fund-edit';
import type { FundLookup, LookupInput, TxnNav } from '@/lib/fund-lookup';
import type { SchemeHit } from '@/app/(app)/investments/match-actions';
import { Sheet } from '@/components/Sheet';
import { GoalSplit } from './GoalSplit';
import { resyncGoalSips } from '@/lib/fund-goals';

/** a typed number, or null when empty or not a number */
const num = (x: number | null) => (x === null || Number.isNaN(x) ? null : x);
import { niceMonth } from '@/lib/dates';
import '@/components/quickedit.css';
import './invest.css';

export interface EditResult {
  ok: boolean;
  message: string;
}
export interface FundEditActions {
  save: (p: FundSavePayload) => Promise<EditResult>;
  addFund: (p: AddFundPayload) => Promise<EditResult>;
  addTxn: (v: Record<string, string>) => Promise<EditResult>;
  /** the official scheme, price and figures for a fund being added (absent in the sample) */
  lookup?: (v: Omit<LookupInput, 'today'>) => Promise<FundLookup | null>;
  /** the official price a transaction on a day is at, matching the fund first when it has no scheme yet */
  navOn?: (assetId: string, date: string) => Promise<TxnNav>;
  /** match one fund to its official scheme now */
  matchNow?: (assetId: string) => Promise<EditResult>;
  /** schemes by what is typed, for when the suggestion is not the one */
  search?: (query: string) => Promise<SchemeHit[]>;
}

/** The lookups of the Add a fund and Add a transaction panels, which the public sample has without saving anything. */
export type FundLookups = Pick<FundEditActions, 'lookup' | 'navOn' | 'search'>;

interface Api {
  edit: (id: string) => void;
  addFund: () => void;
  addTxn: (assetId?: string) => void;
}
const Ctx = createContext<Api | null>(null);
export const useFundEdit = () => useContext(Ctx);

type Goal = { id: string; name: string };
type Owner = { id: string; name: string };

/**
 * The side panels of the Investments page: edit one fund, add a fund, add a transaction. Without `actions` (the public sample) they
 * work but say nothing is saved. Rows call the panels through <EditFundButton/> and friends, and the page can open one by address.
 */
export function FundEditProvider({
  rows,
  owners,
  goals,
  styles,
  today,
  actions,
  lookups,
  linkBase,
  initialOpen,
  nominees,
  children,
}: {
  rows: FundEditRow[];
  owners: Owner[];
  goals: Goal[];
  styles: Record<string, PersonStyle>;
  today: string;
  actions?: FundEditActions;
  /** the lookups on their own: the public sample has them without saving anything */
  lookups?: FundLookups | undefined;
  /** where the Match tab lives, and whether this is the public sample (its fund pages have another address) */
  linkBase: { match: string; demo: boolean };
  initialOpen?: string | null;
  /** nominee notes by fund (loadNominees); give them to offer the nominee in the panel */
  nominees?: Record<string, string> | undefined;
  children: ReactNode;
}) {
  const withNominee = useCallback(
    (r: FundEditRow): FundEditRow => (nominees ? { ...r, nominee: nominees[r.id] ?? '' } : r),
    [nominees],
  );
  const [stored, setStored] = useState<Record<string, FundEditRow>>(() =>
    Object.fromEntries(rows.map((r) => [r.id, withNominee(r)])),
  );
  useEffect(
    () => setStored(Object.fromEntries(rows.map((r) => [r.id, withNominee(r)]))),
    [rows, withNominee],
  );
  const [panel, setPanel] = useState<
    { kind: 'edit'; id: string } | { kind: 'fund' } | { kind: 'txn'; id: string | null } | null
  >(
    initialOpen && rows.some((r) => r.id === initialOpen)
      ? { kind: 'edit', id: initialOpen }
      : null,
  );
  const api = useMemo<Api>(
    () => ({
      edit: (id) => setPanel({ kind: 'edit', id }),
      addFund: () => setPanel({ kind: 'fund' }),
      addTxn: (id) => setPanel({ kind: 'txn', id: id ?? null }),
    }),
    [],
  );
  const close = () => setPanel(null);
  const look = { ...(actions ?? {}), ...(lookups ?? {}) };
  const row = panel?.kind === 'edit' ? stored[panel.id] : undefined;
  return (
    <Ctx.Provider value={api}>
      {children}
      {row && (
        <EditPanel
          key={row.id}
          was={row}
          goals={goals}
          style={styles[row.ownerId]}
          today={today}
          {...(actions ? { save: actions.save } : {})}
          {...(actions?.matchNow ? { matchNow: actions.matchNow } : {})}
          linkBase={linkBase}
          onSaved={(next) => setStored((s) => ({ ...s, [next.id]: next }))}
          onTxn={() => setPanel({ kind: 'txn', id: row.id })}
          onClose={close}
        />
      )}
      {panel?.kind === 'fund' && (
        <AddFundPanel
          owners={owners}
          goals={goals}
          styles={styles}
          today={today}
          {...(actions ? { add: actions.addFund } : {})}
          {...(look.lookup ? { lookup: look.lookup } : {})}
          {...(look.search ? { search: look.search } : {})}
          matchHref={linkBase.match}
          onClose={close}
        />
      )}
      {panel?.kind === 'txn' && (
        <TxnPanel
          funds={Object.values(stored).map((r) => ({
            id: r.id,
            name: r.label || r.name,
            owner: r.ownerName,
            sipMonthly: r.sipStopped ? null : r.sipMonthly,
          }))}
          start={panel.id}
          today={today}
          {...(actions ? { add: actions.addTxn } : {})}
          {...(look.navOn ? { navOn: look.navOn } : {})}
          onClose={close}
        />
      )}
    </Ctx.Provider>
  );
}

const PENCIL = (
  <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true">
    <path
      d="M3 14.5V17h2.5l7.4-7.4-2.5-2.5L3 14.5zm11.7-6.8a.7.7 0 0 0 0-1l-1.4-1.4a.7.7 0 0 0-1 0l-1.1 1.1 2.5 2.5 1-1.2z"
      fill="currentColor"
    />
  </svg>
);

/** The small "Edit" pill of a fund row (or a regular button in a page header). */
export function EditFundButton({
  id,
  name,
  button = false,
  label = 'Edit',
}: {
  id: string;
  name: string;
  button?: boolean;
  label?: string;
}) {
  const q = useContext(Ctx);
  if (!q) return null;
  return (
    <button
      type="button"
      className={button ? 'btn compact' : 'editbtn'}
      onClick={() => q.edit(id)}
      aria-label={`Edit ${name}`}
      title={`Edit ${name}`}
    >
      {!button && PENCIL}
      <span>{label}</span>
    </button>
  );
}

export function AddFundButton({
  className = 'btn',
  label = 'Add a fund',
}: {
  className?: string;
  label?: string;
}) {
  const q = useContext(Ctx);
  if (!q) return null;
  return (
    <button type="button" className={className} onClick={() => q.addFund()}>
      {label}
    </button>
  );
}

export function AddTxnButton({
  assetId,
  className = 'btn',
  label = 'Add a transaction',
}: {
  assetId?: string;
  className?: string;
  label?: string;
}) {
  const q = useContext(Ctx);
  if (!q) return null;
  return (
    <button type="button" className={className} onClick={() => q.addTxn(assetId)}>
      {label}
    </button>
  );
}

/* ------------------------------------------------------------------------------------------ shared */

function Footer({
  asking,
  setAsking,
  onClose,
  requestClose,
  result,
  idle,
  pending,
  canSave,
  saveLabel = 'Save',
}: {
  asking: boolean;
  setAsking: (v: boolean) => void;
  onClose: () => void;
  requestClose: () => void;
  result: EditResult | null;
  idle: string;
  pending: boolean;
  canSave: boolean;
  saveLabel?: string;
}) {
  return (
    <footer className="qe-foot">
      {asking ? (
        <div className="qe-ask" role="alertdialog" aria-label="Unsaved changes">
          <span>You have changes that are not saved.</span>
          <button type="button" className="btn compact" onClick={() => setAsking(false)}>
            Keep editing
          </button>
          <button type="button" className="btn compact" onClick={onClose}>
            Close without saving
          </button>
        </div>
      ) : (
        <>
          <span
            className={`qe-msg ${result ? (result.ok ? 'ok' : 'fail') : 'muted'}`}
            role={result && !result.ok ? 'alert' : 'status'}
            aria-live="polite"
          >
            {result ? (result.ok ? `✓ ${result.message}` : result.message) : idle}
          </span>
          <button type="button" className="btn" onClick={requestClose}>
            {result?.ok ? 'Done' : 'Cancel'}
          </button>
          <button type="submit" className="btn primary" disabled={pending || !canSave}>
            {pending ? 'Saving…' : saveLabel}
          </button>
        </>
      )}
    </footer>
  );
}

function Head({
  id,
  kicker,
  title,
  sub,
  colour,
  onClose,
}: {
  id: string;
  kicker: ReactNode;
  title: string;
  sub?: string | undefined;
  colour?: string | undefined;
  onClose: () => void;
}) {
  return (
    <header className="qe-head" style={{ ['--person' as string]: colour }}>
      <div>
        <p className="qe-kicker">{kicker}</p>
        <h2 id={id}>{title}</h2>
        {sub && <p className="muted small">{sub}</p>}
      </div>
      <button type="button" className="qe-x" onClick={onClose} aria-label="Close">
        <span aria-hidden>×</span>
      </button>
    </header>
  );
}

function Problems({ list }: { list: string[] }) {
  if (list.length === 0) return null;
  return (
    <ul className="qe-problems" role="alert">
      {list.map((p) => (
        <li key={p}>Please check: {p}.</li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------------------------------ edit a fund */

function EditPanel({
  was,
  goals,
  style,
  today,
  save,
  matchNow,
  linkBase,
  onSaved,
  onTxn,
  onClose,
}: {
  was: FundEditRow;
  goals: Goal[];
  style: PersonStyle | undefined;
  today: string;
  save?: FundEditActions['save'];
  matchNow?: FundEditActions['matchNow'];
  linkBase: { match: string; demo: boolean };
  onSaved: (next: FundEditRow) => void;
  onTxn: () => void;
  onClose: () => void;
}) {
  const [d, setD] = useState<FundDraft>(() => draftOf(was));
  const [result, setResult] = useState<EditResult | null>(null);
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const r = useMemo(() => buildFundSave(was, d, today), [was, d, today]);
  const dirty = r.changes.length > 0 || r.problems.length > 0;
  const set = (patch: Partial<FundDraft>) => {
    setResult(null);
    setD((x) => ({ ...x, ...patch }));
  };
  const requestClose = useCallback(() => {
    if (dirty && !result?.ok) setAsking(true);
    else onClose();
  }, [dirty, result, onClose]);
  const unitsNow = typed(d.units);
  const worked =
    was.nav !== null && unitsNow !== null && !Number.isNaN(unitsNow) ? unitsNow * was.nav : null;
  const unitsChanged =
    r.payload?.units !== undefined || (unitsNow !== null && unitsNow !== was.units);

  const doSave = () =>
    start(async () => {
      if (!r.payload) return;
      if (!save) {
        setResult({ ok: true, message: 'This is a sample: nothing is saved.' });
        return;
      }
      const res = await save(r.payload);
      if (!res.ok) {
        setResult(res);
        return;
      }
      setResult({ ok: true, message: savedMessage(r.changes) });
      const p = r.payload;
      onSaved({
        ...was,
        label: p.label !== undefined ? (p.label ?? '') : was.label,
        units: p.units ?? was.units,
        value: p.value ?? was.value,
        invested: p.invested ?? was.invested,
        sipMonthly: p.sipMonthly !== undefined ? p.sipMonthly : was.sipMonthly,
        sipStopped: p.sipStopped ?? (p.sipMonthly === null ? false : was.sipStopped),
        sipDay: p.sipDay !== undefined ? p.sipDay : (was.sipDay ?? null),
        startedOn: p.startedOn !== undefined ? (p.startedOn ?? '') : was.startedOn,
        goalIds: p.goals !== undefined ? p.goals.map((g) => g.goalId) : was.goalIds,
        ...(p.goals !== undefined
          ? { goalShares: p.goals }
          : was.goalShares
            ? { goalShares: was.goalShares }
            : {}),
        closed: p.status ? p.status === 'closed' : was.closed,
        plan: p.planType
          ? p.planType === 'regular_or_unknown'
            ? 'unknown'
            : p.planType
          : was.plan,
        exitLoadPct: p.exitLoadPct !== undefined ? p.exitLoadPct : was.exitLoadPct,
        exitLoadDays: p.exitLoadDays !== undefined ? p.exitLoadDays : was.exitLoadDays,
        ...(was.nominee !== undefined
          ? { nominee: p.nominee !== undefined ? (p.nominee ?? '') : was.nominee }
          : {}),
      });
      setD((x) => ({ ...x, value: '' }));
    });

  return (
    <Sheet labelId="fe-title" onRequestClose={requestClose} onClose={onClose}>
      <form
        className="qe-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (r.payload && !pending) doSave();
        }}
      >
        <Head
          id="fe-title"
          colour={style?.colour}
          kicker={
            <>
              Mutual fund
              {style && (
                <>
                  {' · '}
                  <span className="qe-who">
                    <span className="qe-dot" aria-hidden />
                    {style.name}
                  </span>
                </>
              )}
            </>
          }
          title={was.label || was.name}
          sub={was.label ? was.name : undefined}
          onClose={requestClose}
        />
        <div className="qe-body">
          <div className="qe-grid">
            <label className="qe-f qe-wide">
              <span>Name</span>
              <input
                value={d.label}
                onChange={(e) => set({ label: e.target.value })}
                placeholder={was.name}
                maxLength={120}
                autoComplete="off"
              />
              <small className="muted">
                How you want to see it. Leave empty for the statement&rsquo;s name.
              </small>
            </label>
            <label className="qe-f">
              <span>Units held</span>
              <input
                value={d.units}
                onChange={(e) => set({ units: e.target.value })}
                inputMode="decimal"
                autoComplete="off"
                placeholder="not recorded"
              />
              <small className="muted">
                {worked !== null && unitsChanged
                  ? `Worth ${formatInr(Math.round(worked))} at ₹${(was.nav ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 4 })}.`
                  : was.nav !== null
                    ? `Price now ₹${was.nav.toLocaleString('en-IN', { maximumFractionDigits: 4 })}.`
                    : 'No live price for this fund.'}
              </small>
            </label>
            <label className="qe-f">
              <span>Amount invested (₹)</span>
              <input
                value={d.invested}
                onChange={(e) => set({ invested: e.target.value })}
                inputMode="decimal"
                autoComplete="off"
              />
              <small className="muted">Cost of the units still held.</small>
            </label>
            {unitsChanged && was.nav === null && (
              <label className="qe-f qe-wide">
                <span>Current value (₹)</span>
                <input
                  value={d.value}
                  onChange={(e) => set({ value: e.target.value })}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="units × price from your fund app"
                />
                <small className="muted">Needed because this fund has no live price yet.</small>
              </label>
            )}
            <label className="qe-f">
              <span>SIP a month (₹)</span>
              <input
                value={d.sip}
                onChange={(e) =>
                  set({
                    sip: e.target.value,
                    goals: resyncGoalSips(d.goals, num(typed(d.sip)), num(typed(e.target.value))),
                  })
                }
                inputMode="decimal"
                autoComplete="off"
                placeholder="none"
              />
              {was.sipMonthly === null && was.sipSeen && (
                <small className="muted" data-testid="fe-sipseen">
                  {was.sipSeen.state === 'stopped'
                    ? `Its purchases came regularly until ${niceMonth(was.sipSeen.last)} and none since: tick Stopped.`
                    : `Its purchases show a SIP${was.sipSeen.amount ? ` of ${formatInr(was.sipSeen.amount)}` : ''} running.`}
                </small>
              )}
            </label>
            <div className="qe-f qe-check">
              <span>SIP</span>
              <label className="check">
                <input
                  type="checkbox"
                  checked={d.sipStopped}
                  onChange={(e) => set({ sipStopped: e.target.checked })}
                />{' '}
                Stopped
              </label>
            </div>
            <label className="qe-f">
              <span>SIP date (day of the month)</span>
              <input
                value={d.sipDay}
                onChange={(e) => set({ sipDay: e.target.value })}
                inputMode="numeric"
                autoComplete="off"
                placeholder={
                  d.startedOn
                    ? `${Number(d.startedOn.slice(8, 10))} (from the start date)`
                    : '1 to 31'
                }
                aria-describedby="fe-sipday-hint"
              />
              <small className="muted" id="fe-sipday-hint">
                The day your bank pays the SIP. Left empty, the start date&apos;s day is assumed.
              </small>
            </label>
            <label className="qe-f">
              <span>Started on</span>
              <input
                type="date"
                max={today}
                value={d.startedOn}
                onChange={(e) => set({ startedOn: e.target.value })}
              />
            </label>
            <GoalSplit
              rows={d.goals}
              goals={goals}
              onChange={(goals) => set({ goals })}
              hasSip={!d.sipStopped && (typed(d.sip) ?? 0) > 0}
              sipMonthly={typed(d.sip)}
            />
            {d.nominee !== undefined && (
              <label className="qe-f qe-wide">
                <span>Nominee</span>
                <input
                  value={d.nominee}
                  onChange={(e) => set({ nominee: e.target.value })}
                  maxLength={200}
                  autoComplete="off"
                  placeholder="Who is registered on the folio, e.g. Rachna, 100%"
                />
                <small className="muted">
                  Shown in the family handbook. Leave empty if you do not know.
                </small>
              </label>
            )}
            <div className="qe-f qe-wide qe-joint">
              <label className="check">
                <input
                  type="checkbox"
                  checked={d.closed}
                  onChange={(e) => set({ closed: e.target.checked })}
                />{' '}
                Sold or closed (no longer held)
              </label>
            </div>
          </div>
          <details className="qe-more">
            <summary>More details</summary>
            <div className="qe-grid">
              <label className="qe-f">
                <span>Plan</span>
                <select value={d.plan} onChange={(e) => set({ plan: e.target.value })}>
                  <option value="unknown">Not set</option>
                  <option value="direct">Direct</option>
                  <option value="regular">Regular</option>
                </select>
              </label>
              <div className="qe-f" aria-hidden="true" />
              <label className="qe-f">
                <span>Exit load (%)</span>
                <input
                  value={d.exitPct}
                  onChange={(e) => set({ exitPct: e.target.value })}
                  inputMode="decimal"
                  placeholder="default"
                />
              </label>
              <label className="qe-f">
                <span>Exit load days</span>
                <input
                  value={d.exitDays}
                  onChange={(e) => set({ exitDays: e.target.value })}
                  inputMode="numeric"
                  placeholder="default"
                />
              </label>
              <p className="qe-wide small muted">
                Leave both empty to use the default in Settings.
              </p>
            </div>
          </details>
          <p className="qe-links small">
            <button type="button" className="linkbtn" onClick={onTxn}>
              Add a transaction
            </button>
            {' · '}
            <Link href={linkBase.demo ? `/demo/asset?kind=fund&id=${was.id}` : `/asset/${was.id}`}>
              Open the fund page
            </Link>
            {!linkBase.demo && (
              <>
                {' · '}
                <Link href={`/asset/${was.id}?tab=sip`} data-testid="fe-siplink">
                  Change, pause or stop the SIP from a date
                </Link>
              </>
            )}
            {!was.amfiCode && (
              <>
                {' · '}
                {matchNow && (
                  <>
                    <button
                      type="button"
                      className="linkbtn"
                      data-testid="fe-matchnow"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          setResult(await matchNow(was.id));
                        })
                      }
                    >
                      Match it automatically
                    </button>
                    {' · '}
                  </>
                )}
                <Link href={linkBase.match}>Choose its scheme yourself</Link>
              </>
            )}
          </p>
          <Problems list={r.problems} />
        </div>
        <Footer
          asking={asking}
          setAsking={setAsking}
          onClose={onClose}
          requestClose={requestClose}
          result={result}
          idle={r.changes.length > 0 ? `Changed: ${r.changes.join(', ')}.` : 'No changes yet.'}
          pending={pending}
          canSave={!!r.payload}
        />
      </form>
    </Sheet>
  );
}

/* ------------------------------------------------------------------------------------------ add a fund */

const dayText = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
const priceText = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
const positive = (v: string): number | null => {
  const n = typed(v);
  return n !== null && !Number.isNaN(n) && n > 0 ? n : null;
};
/** The figures a lookup can fill in by itself, and which box each goes to. */
const AUTO_FIELDS = ['units', 'invested', 'value'] as const;

function AddFundPanel({
  owners,
  goals,
  styles,
  today,
  add,
  lookup,
  search,
  matchHref,
  onClose,
}: {
  owners: Owner[];
  goals: Goal[];
  styles: Record<string, PersonStyle>;
  today: string;
  add?: FundEditActions['addFund'];
  lookup?: FundEditActions['lookup'];
  search?: FundEditActions['search'];
  matchHref: string;
  onClose: () => void;
}) {
  const blank = useMemo<AddFundDraft>(
    () => ({ ...EMPTY_FUND, ownerId: owners.length === 1 ? owners[0]!.id : '' }),
    [owners],
  );
  const [d, setD] = useState<AddFundDraft>(blank);
  const [result, setResult] = useState<EditResult | null>(null);
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  /** what the person typed (as against what was filled in for them): only that is never overwritten */
  const [typedKeys, setTypedKeys] = useState<ReadonlySet<string>>(new Set());
  const auto = useRef(new Set<string>());
  const [found, setFound] = useState<{ key: string; res: FundLookup } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SchemeHit[]>([]);
  const turn = useRef(0);

  const set = (patch: Partial<AddFundDraft>) => {
    setResult(null);
    setTypedKeys((t) => {
      const n = new Set(t);
      for (const [k, v] of Object.entries(patch)) {
        if (v === '') n.delete(k);
        else n.add(k);
        auto.current.delete(k);
      }
      return n;
    });
    setD((x) => ({ ...x, ...patch }));
  };
  /** a figure filled in from the lookup: it does not count as typed */
  const fill = (patch: Partial<AddFundDraft>) => setD((x) => ({ ...x, ...patch }));

  // what is looked up: the name, the plan, the chosen scheme, and the figures the lookup works from (only the ones typed)
  const inputKey = JSON.stringify({
    name: d.name.trim(),
    plan: d.plan,
    code: picked,
    startedOn: d.startedOn,
    sip: positive(d.sip),
    units: typedKeys.has('units') ? positive(d.units) : null,
  });
  const live = found && found.key === inputKey ? found.res : null;
  const wantsLookup = !!lookup && d.name.trim().length >= 4;
  const looking = wantsLookup && !live;

  useEffect(() => {
    if (!lookup) return;
    const q = JSON.parse(inputKey) as {
      name: string;
      plan: string;
      code: string | null;
      startedOn: string;
      sip: number | null;
      units: number | null;
    };
    if (q.name.length < 4) return;
    const mine = ++turn.current;
    const timer = setTimeout(() => {
      lookup({
        name: q.name,
        plan: q.plan === 'direct' || q.plan === 'regular' ? q.plan : 'unknown',
        code: q.code ?? undefined,
        startedOn: q.startedOn || undefined,
        sipMonthly: q.sip,
        units: q.units,
      })
        .then((res) => {
          if (mine === turn.current && res) setFound({ key: inputKey, res });
        })
        .catch(() => undefined);
    }, 600);
    return () => clearTimeout(timer);
  }, [inputKey, lookup]);

  // what the lookup works out is put in the empty boxes (never over what was typed); the plan follows the scheme
  useEffect(() => {
    if (!live) return;
    const e = live.estimate;
    const patch: Partial<AddFundDraft> = {};
    for (const k of AUTO_FIELDS) {
      const v = e?.[k] ?? null;
      if (typedKeys.has(k)) continue;
      if (v !== null) {
        patch[k] = String(v);
        auto.current.add(k);
      } else if (auto.current.has(k)) {
        patch[k] = '';
        auto.current.delete(k);
      }
    }
    if (live.scheme?.plan && d.plan === 'unknown' && !typedKeys.has('plan'))
      patch.plan = live.scheme.plan === 'Direct' ? 'direct' : 'regular';
    if (Object.keys(patch).length > 0) fill(patch);
    // only a new lookup fills: typing in a box must not run this again
  }, [live]);

  const scheme = live?.scheme ?? null;
  const r = useMemo(() => buildAddFund(d, today, scheme?.code ?? null), [d, today, scheme]);
  const dirty = JSON.stringify(d) !== JSON.stringify(blank);
  const requestClose = () => (dirty && !result?.ok ? setAsking(true) : onClose());
  const reset = () => {
    setD({ ...blank, ownerId: d.ownerId });
    setTypedKeys(new Set());
    auto.current.clear();
    setFound(null);
    setPicked(null);
    setShowOthers(false);
    setQuery('');
    setHits([]);
  };
  const submit = () =>
    start(async () => {
      if (!r.payload) return;
      if (!add) {
        setResult({ ok: true, message: 'This is a sample: nothing is saved.' });
        return;
      }
      const res = await add(r.payload);
      setResult(res);
      if (res.ok) reset();
    });
  const person = styles[d.ownerId];
  const others = (live?.choices ?? []).filter((c) => c.scheme.code !== scheme?.code);
  const e = live?.estimate ?? null;
  const filled = AUTO_FIELDS.filter((k) => auto.current.has(k) && !typedKeys.has(k));
  return (
    <Sheet labelId="af-title" onRequestClose={requestClose} onClose={onClose}>
      <form
        className="qe-form"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (r.payload && !pending && !looking) submit();
        }}
      >
        <Head
          id="af-title"
          colour={person?.colour}
          kicker="Investments"
          title="Add a fund"
          sub="Type the fund's name: it is matched to its official scheme, and its price, type and plan are filled in for you. A fund statement under Import fills everything in by itself."
          onClose={requestClose}
        />
        <div className="qe-body">
          <div className="qe-grid">
            <label className="qe-f qe-wide">
              <span>Fund name</span>
              <input
                value={d.name}
                onChange={(ev) => {
                  setPicked(null);
                  setShowOthers(false);
                  set({ name: ev.target.value });
                }}
                maxLength={120}
                autoComplete="off"
                placeholder="as on your fund app"
              />
            </label>
            {wantsLookup && (
              <div className="qe-f qe-wide" data-testid="af-match" aria-live="polite">
                {looking && <p className="small muted">Looking for the official scheme…</p>}
                {live && scheme && (
                  <>
                    <p className="small">
                      <strong>{scheme.name}</strong>
                    </p>
                    <p className="small muted" data-testid="af-scheme-facts">
                      {[
                        scheme.index && !/index/i.test(scheme.kind) ? 'Index fund' : null,
                        scheme.kind || null,
                        scheme.detail,
                        live.nav
                          ? `latest price ${priceText(live.nav.nav)} on ${dayText(live.nav.date)}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <p className="small muted">
                      {live.reason}{' '}
                      {live.certainty === 'medium' ? 'Please check that it is the right one.' : ''}
                    </p>
                  </>
                )}
                {live && !scheme && live.state === 'ok' && (
                  <p className="small muted" data-testid="af-nomatch">
                    {live.note || 'No official scheme was found for that name.'}
                  </p>
                )}
                {live && live.state === 'no_list' && <p className="small muted">{live.note}</p>}
                {live && scheme && live.note && <p className="small muted">{live.note}</p>}
                {live && live.state === 'ok' && (others.length > 0 || search) && (
                  <button
                    type="button"
                    className="linkbtn small"
                    onClick={() => setShowOthers((x) => !x)}
                  >
                    {scheme ? 'Not this one?' : 'Choose the scheme'}
                  </button>
                )}
                {showOthers && (
                  <div className="small" data-testid="af-others">
                    <ul className="qe-problems" style={{ listStyle: 'none', paddingLeft: 0 }}>
                      {others.map((c) => (
                        <li key={c.scheme.code}>
                          <button
                            type="button"
                            className="linkbtn"
                            onClick={() => {
                              setPicked(c.scheme.code);
                              setShowOthers(false);
                            }}
                          >
                            {c.scheme.name}
                          </button>{' '}
                          <span className="muted">
                            {c.differences.length > 0 ? c.differences.join('; ') : c.scheme.detail}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {search && (
                      <>
                        <input
                          value={query}
                          onChange={(ev) => {
                            const v = ev.target.value;
                            setQuery(v);
                            if (v.trim().length < 3) {
                              setHits([]);
                              return;
                            }
                            search(v)
                              .then(setHits)
                              .catch(() => setHits([]));
                          }}
                          placeholder="Search the official list (words, ISIN or code)"
                          autoComplete="off"
                          aria-label="Search the official scheme list"
                        />
                        <ul style={{ listStyle: 'none', paddingLeft: 0 }}>
                          {hits.map((h) => (
                            <li key={h.code}>
                              <button
                                type="button"
                                className="linkbtn"
                                onClick={() => {
                                  setPicked(h.code);
                                  setShowOthers(false);
                                }}
                              >
                                {h.name}
                              </button>{' '}
                              <span className="muted">{h.detail}</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
            <label className="qe-f">
              <span>Whose</span>
              <select value={d.ownerId} onChange={(ev) => set({ ownerId: ev.target.value })}>
                <option value="">Choose</option>
                {owners.map((o) => (
                  <option key={o.id} value={o.id}>
                    {styles[o.id]?.name ?? o.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="qe-f">
              <span>Plan</span>
              <select value={d.plan} onChange={(ev) => set({ plan: ev.target.value })}>
                <option value="unknown">Not set</option>
                <option value="direct">Direct</option>
                <option value="regular">Regular</option>
              </select>
            </label>
            <label className="qe-f">
              <span>Started on (optional)</span>
              <input
                type="date"
                max={today}
                value={d.startedOn}
                onChange={(ev) => set({ startedOn: ev.target.value })}
              />
            </label>
            <label className="qe-f">
              <span>SIP a month (optional)</span>
              <input
                value={d.sip}
                onChange={(ev) =>
                  set({
                    sip: ev.target.value,
                    goals: resyncGoalSips(d.goals, num(typed(d.sip)), num(typed(ev.target.value))),
                  })
                }
                inputMode="decimal"
                autoComplete="off"
              />
            </label>
            <label className="qe-f">
              <span>Amount invested (₹)</span>
              <input
                value={d.invested}
                onChange={(ev) => set({ invested: ev.target.value })}
                inputMode="decimal"
                autoComplete="off"
              />
            </label>
            <label className="qe-f">
              <span>Units held (optional)</span>
              <input
                value={d.units}
                onChange={(ev) => set({ units: ev.target.value })}
                inputMode="decimal"
                autoComplete="off"
              />
            </label>
            <label className="qe-f">
              <span>Current value (₹)</span>
              <input
                value={d.value}
                onChange={(ev) => set({ value: ev.target.value })}
                inputMode="decimal"
                autoComplete="off"
              />
            </label>
            <GoalSplit
              rows={d.goals}
              goals={goals}
              onChange={(goals) => set({ goals })}
              hasSip={(typed(d.sip) ?? 0) > 0}
              sipMonthly={typed(d.sip)}
            />
          </div>
          {filled.length > 0 && e && (
            <p className="small muted" data-testid="af-estimate">
              {e.basis === 'sip'
                ? `Worked out from your SIP: ${e.instalments} instalment${e.instalments === 1 ? '' : 's'} since ${dayText(d.startedOn)}, each bought at its day's official price, valued at the latest price.`
                : e.basis === 'units'
                  ? 'The value is your units at the latest official price.'
                  : 'The amount invested is your SIP instalments since the start date.'}{' '}
              These are estimates: check them against your statement, and type over any figure.
            </p>
          )}
          {!lookup && (
            <p className="small muted qe-links">
              Afterwards, <Link href={matchHref}>match the fund</Link> to its official scheme so the
              price follows the market.
            </p>
          )}
          <Problems list={dirty ? r.problems : []} />
        </div>
        <Footer
          asking={asking}
          setAsking={setAsking}
          onClose={onClose}
          requestClose={requestClose}
          result={result}
          idle={
            looking
              ? 'Looking for the official scheme…'
              : lookup
                ? 'Fill in the name and whose it is: the rest follows from the official scheme.'
                : 'Fill in the name, whose it is, the amount invested and the value.'
          }
          pending={pending}
          canSave={!!r.payload && !looking}
          saveLabel="Add the fund"
        />
      </form>
    </Sheet>
  );
}

/* ------------------------------------------------------------------------------------------ add a transaction */

function TxnPanel({
  funds,
  start: startId,
  today,
  add,
  navOn,
  onClose,
}: {
  funds: { id: string; name: string; owner: string; sipMonthly?: number | null }[];
  start: string | null;
  today: string;
  add?: FundEditActions['addTxn'];
  navOn?: FundEditActions['navOn'];
  onClose: () => void;
}) {
  const blank: TxnDraft = {
    asset: startId ?? '',
    date: today,
    kind: 'purchase',
    amount: '',
    units: '',
    nav: '',
  };
  const [d, setD] = useState<TxnDraft>(blank);
  const [result, setResult] = useState<EditResult | null>(null);
  const [asking, setAsking] = useState(false);
  const [pending, run] = useTransition();
  const [price, setPrice] = useState<{ key: string; res: TxnNav } | null>(null);
  /** bumped after a transaction is added, so the price and the SIP amount are filled in again for the next one */
  const [round, setRound] = useState(0);
  const navTyped = useRef(false);
  const amountTyped = useRef(false);
  const amountAuto = useRef(false);
  const r = useMemo(() => buildTxn(d, today), [d, today]);
  const dirty = d.amount !== '' || d.units !== '' || d.nav !== '';
  const set = (patch: Partial<TxnDraft>) => {
    setResult(null);
    if (patch.nav !== undefined) navTyped.current = patch.nav !== '';
    if (patch.amount !== undefined) {
      amountTyped.current = patch.amount !== '';
      amountAuto.current = false;
    }
    setD((x) => ({ ...x, ...patch }));
  };
  const requestClose = () => (dirty && !result?.ok ? setAsking(true) : onClose());

  // the official price of the day, for the fund and date: filled in unless the person typed one
  const priceKey = `${d.asset}|${d.date}|${round}`;
  useEffect(() => {
    if (!navOn) return;
    navTyped.current = false;
    setD((x) => (x.nav === '' ? x : { ...x, nav: '' }));
    if (!d.asset || !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return;
    let current = true;
    const timer = setTimeout(() => {
      navOn(d.asset, d.date)
        .then((res) => {
          if (!current) return;
          setPrice({ key: priceKey, res });
          if (res.nav !== null && !navTyped.current) setD((x) => ({ ...x, nav: String(res.nav) }));
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [navOn, d.asset, d.date, priceKey]);
  const live = price && price.key === priceKey ? price.res : null;
  const lookingUp = !!navOn && !!d.asset && !live;

  // a SIP instalment is the fund's SIP amount, unless an amount was typed
  const sipOf = funds.find((f) => f.id === d.asset)?.sipMonthly ?? null;
  useEffect(() => {
    if (d.kind === 'sip' && sipOf && !amountTyped.current) {
      amountAuto.current = true;
      setD((x) => ({ ...x, amount: String(sipOf) }));
    } else if (amountAuto.current && !amountTyped.current) {
      amountAuto.current = false;
      setD((x) => ({ ...x, amount: '' }));
    }
  }, [d.asset, d.kind, sipOf, round]);

  const amountNow = positive(d.amount);
  const navNow = positive(d.nav);
  const worked =
    amountNow !== null && navNow !== null && d.units === ''
      ? Math.round((amountNow / navNow) * 10_000) / 10_000
      : null;
  // a purchase at a price the panel filled in from an earlier day than its price day: recorded now, priced when that day's is out
  const waits =
    BUY_KINDS.has(d.kind) &&
    d.units === '' &&
    !!live?.navDate &&
    live.nav !== null &&
    d.nav === String(live.nav) &&
    live.navDate < (d.priceOn || d.date);
  const submit = () =>
    run(async () => {
      if (!r.values) return;
      if (!add) {
        setResult({ ok: true, message: 'This is a sample: nothing is saved.' });
        return;
      }
      const res = await add(txnToSend(r.values, navTyped.current));
      setResult(res);
      if (res.ok) {
        navTyped.current = false;
        amountTyped.current = false;
        amountAuto.current = false;
        setD({ ...blank, asset: d.asset, kind: d.kind, date: d.date });
        setRound((n) => n + 1);
      }
    });
  return (
    <Sheet labelId="at-title" onRequestClose={requestClose} onClose={onClose}>
      <form
        className="qe-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (r.values && !pending) submit();
        }}
      >
        <Head
          id="at-title"
          kicker="Investments"
          title="Add a transaction"
          sub="A purchase, SIP instalment, switch or sale you made. The price of the day is filled in from the official prices, the units follow from the amount, and the amount invested follows."
          onClose={requestClose}
        />
        <div className="qe-body">
          <div className="qe-grid">
            <label className="qe-f qe-wide">
              <span>Fund</span>
              <select value={d.asset} onChange={(e) => set({ asset: e.target.value })}>
                <option value="">Choose the fund</option>
                {funds.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.owner})
                  </option>
                ))}
              </select>
            </label>
            <label className="qe-f">
              <span>Date</span>
              <input
                type="date"
                max={today}
                value={d.date}
                onChange={(e) => set({ date: e.target.value })}
              />
            </label>
            <label className="qe-f">
              <span>Type</span>
              <select value={d.kind} onChange={(e) => set({ kind: e.target.value })}>
                {TXN_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            {BUY_KINDS.has(d.kind) && (
              <label className="qe-f qe-wide" data-testid="txn-priceon">
                <span>Price day, if later (a payment after the cut-off)</span>
                <input
                  type="date"
                  min={d.date}
                  value={d.priceOn ?? ''}
                  onChange={(e) => set({ priceOn: e.target.value })}
                />
              </label>
            )}
            <label className="qe-f">
              <span>Amount (₹)</span>
              <input
                value={d.amount}
                onChange={(e) => set({ amount: e.target.value })}
                inputMode="decimal"
                autoComplete="off"
              />
            </label>
            <label className="qe-f">
              <span>Price per unit (₹)</span>
              <input
                value={d.nav}
                onChange={(e) => set({ nav: e.target.value })}
                inputMode="decimal"
                autoComplete="off"
              />
            </label>
            {navOn && d.asset && (
              <p className="qe-wide small muted" data-testid="txn-navnote" aria-live="polite">
                {lookingUp
                  ? 'Looking up the official price…'
                  : live
                    ? `${live.matched ? `Matched this fund to ${live.matched}. ` : ''}${
                        live.nav !== null ? `${priceText(live.nav)}: ${live.note}` : live.note
                      }`
                    : ''}
                {worked !== null &&
                  ` At this price ₹${amountNow!.toLocaleString('en-IN')} buys about ${worked.toLocaleString('en-IN', { maximumFractionDigits: 4 })} units.`}
                {waits &&
                  ` A purchase takes the price of ${d.priceOn || d.date}, or the next one after a weekend or holiday. If it is not out yet, the purchase is recorded now at this price and its units are corrected by themselves once it is published.`}
              </p>
            )}
            <label className="qe-f qe-wide">
              <span>Units (or leave empty to work them out from the price)</span>
              <input
                value={d.all && SELL_KINDS.has(d.kind) ? '' : d.units}
                onChange={(e) => set({ units: e.target.value })}
                inputMode="decimal"
                autoComplete="off"
                disabled={!!d.all && SELL_KINDS.has(d.kind)}
                placeholder={worked !== null ? String(worked) : ''}
              />
            </label>
            {SELL_KINDS.has(d.kind) && (
              <label className="qe-f qe-wide check" data-testid="txn-all">
                <span>
                  <input
                    type="checkbox"
                    checked={!!d.all}
                    onChange={(e) => set({ all: e.target.checked })}
                  />{' '}
                  Sold every unit: close the fund and stop its SIP from this date
                </span>
              </label>
            )}
          </div>
          <Problems list={dirty ? r.problems : []} />
        </div>
        <Footer
          asking={asking}
          setAsking={setAsking}
          onClose={onClose}
          requestClose={requestClose}
          result={result}
          idle="Enter the date and the amount: the day’s official price and the units fill in (type your own to change them)."
          pending={pending}
          canSave={!!r.values}
          saveLabel="Add the transaction"
        />
      </form>
    </Sheet>
  );
}
