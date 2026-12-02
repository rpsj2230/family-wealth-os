import Link from '@/components/Link';
import {
  type Clubbed,
  formatInr,
  formatInrCompact,
  formatPct,
  ORIGIN_LABEL,
  type OriginKind,
  chainCoverage,
  type Part,
  personStyles,
  startPoints,
  type Trail,
} from '@fwos/core';
import { ChainCompleteness, HoldingChain, type ChainContext } from '@/components/MoneyChainView';
import { PersonBadge } from '@/components/Person';
import { niceDate } from '@/lib/dates';
import './trail.css';

export interface TrailViewData {
  trails: Map<string, Trail>;
  holdings: {
    id: string;
    ownerId: string;
    kind: 'account' | 'deposit' | 'fund';
    statements: boolean;
  }[];
  remittances: { count: number; amount: number; proven: number; placed: number };
  ownershipFrom: string;
}

const CLUB_LABEL: Record<Clubbed['kind'], string> = {
  interest: 'Savings interest',
  deposit_interest: 'Deposit interest',
  fund_sale: 'Fund sales made from their money',
};

const signed = (n: number) => `${n >= 0 ? '+' : '−'}${formatInr(Math.abs(Math.round(n)))}`;
const fyOf = (date: string) => {
  const y = Number(date.slice(0, 4));
  const s = date.slice(5) >= '04-01' ? y : y - 1;
  return `${s}-${String((s + 1) % 100).padStart(2, '0')}`;
};

/** A holding's label inside its bank's group: the bank and the person are said by the group and the badge; a deposit's number once. */
function shortName(label: string | undefined, bank: string | undefined) {
  const parts = (label ?? 'A holding').split(' · ');
  if (bank && parts[0] === bank) parts.shift();
  if (parts.length > 1) parts.pop();
  const name = parts
    .join(' · ')
    .replace(/\s*\(from the statements\)/i, '')
    .replace(/(…\d{3,4})(.*?)\s+\1/, '$1$2');
  const at = name.search(/\s₹/);
  return at > 0 ? { title: name.slice(0, at), sub: name.slice(at + 1) } : { title: name, sub: '' };
}

/** A holding's make-up by where the money came from, each with whose money it was. */
export function Makeup({
  parts,
  labels,
  names,
}: {
  parts: Part[];
  labels: Record<string, string>;
  names: Record<string, string>;
}) {
  const total = parts.reduce((s, p) => s + p.amount, 0);
  const byKind = new Map<OriginKind, number>();
  for (const p of parts) byKind.set(p.kind, (byKind.get(p.kind) ?? 0) + p.amount);
  const kinds = [...byKind].sort((a, b) => b[1] - a[1]);
  return (
    <>
      <div className="tr-bar" aria-hidden="true">
        {kinds.map(([k, v]) => (
          <span key={k} className={`tr-cut tr-${k}`} style={{ width: `${(v / total) * 100}%` }} />
        ))}
      </div>
      <ul className="tr-parts plain">
        {parts.slice(0, 12).map((p, i) => (
          <li key={i}>
            <span className={`tr-swatch tr-${p.kind}`} aria-hidden="true" />
            <span className="tr-what">
              {ORIGIN_LABEL[p.kind]}
              {p.assetId && labels[p.assetId] ? ` (${labels[p.assetId]})` : ''}
              <span className="muted small"> · {names[p.person] ?? 'someone'}’s money</span>
            </span>
            <strong>{formatInrCompact(p.amount)}</strong>
            <span className="muted small">{formatPct(total > 0 ? p.amount / total : 0, 0)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * The money trail: what each account and deposit is made of by where the money came from (back to Singapore, however many hops), the
 * movements into it, and the money that moved from one person's account to another's.
 */
export function TrailView({
  data,
  chain,
  selected,
  labels,
  names,
  base = '/trail',
  sample = false,
  banks = {},
  order = {},
  bankOrder = {},
}: {
  data: TrailViewData;
  /** every line followed step by step: the selected holding's trail and the start of each line's money */
  chain: ChainContext;
  selected: string | null;
  labels: Record<string, string>;
  names: Record<string, string>;
  base?: string;
  sample?: boolean;
  /** each holding's bank (by name), to group the holdings as on the Accounts page */
  banks?: Record<string, string>;
  /** the Accounts page's order: each holding's place, and each bank's */
  order?: Record<string, number>;
  bankOrder?: Record<string, number>;
}) {
  const { trails, holdings, remittances } = data;
  const t = selected ? trails.get(selected) : undefined;
  // the selected holding followed step by step, when the statements reach it
  const hasChain =
    !!t && (chain.chain.into.get(t.assetId) ?? chain.chain.now.get(t.assetId) ?? []).length > 0;
  // every crossing once: on the holding it reached
  const crossings = [...trails.values()].flatMap((x) => x.crossings);
  const byYear = new Map<string, Map<string, number>>();
  for (const c of crossings) {
    const fy = fyOf(c.date);
    const dir = `${names[c.fromPerson] ?? 'Someone'} → ${names[c.toPerson] ?? 'someone'}`;
    const m = byYear.get(fy) ?? new Map<string, number>();
    m.set(dir, (m.get(dir) ?? 0) + c.amount);
    byYear.set(fy, m);
  }
  const dirs = [...new Set([...byYear.values()].flatMap((m) => [...m.keys()]))].sort();
  const since = data.ownershipFrom
    ? crossings
        .filter((c) => c.date >= data.ownershipFrom)
        .sort((a, b) => b.date.localeCompare(a.date))
    : [];
  // income earned on the other person's money, by year and by whose income it counts as
  const clubbed = [...trails.values()].flatMap((x) => x.clubbed);
  const clubRows = new Map<string, Record<Clubbed['kind'], number>>();
  for (const c of clubbed) {
    const k = `${fyOf(c.date)}|${c.person}|${c.holder}`;
    const r = clubRows.get(k) ?? { interest: 0, deposit_interest: 0, fund_sale: 0 };
    r[c.kind] += c.amount;
    clubRows.set(k, r);
  }
  const styles = personStyles(Object.entries(names).map(([id, name]) => ({ id, name })));
  // the holdings by bank, banks and rows in the order of the Accounts page; funds by themselves; the rest after
  const groupOf = (h: (typeof holdings)[number]) =>
    h.kind === 'fund' ? 'Funds' : (banks[h.id] ?? 'Other holdings');
  const rank = (g: string) =>
    g === 'Funds' ? Infinity - 1 : g === 'Other holdings' ? Infinity : (bankOrder[g] ?? 1e12);
  const groups = [...new Set(holdings.map(groupOf))].sort(
    (a, b) => rank(a) - rank(b) || a.localeCompare(b),
  );
  const byPlace = (a: (typeof holdings)[number], b: (typeof holdings)[number]) =>
    (order[a.id] ?? 1e12) - (order[b.id] ?? 1e12) ||
    (labels[a.id] ?? '').localeCompare(labels[b.id] ?? '');
  const selectedGroup = selected ? groupOf(holdings.find((h) => h.id === selected)!) : null;
  // who gave whom, in all, and each person's total given and received
  const people = Object.keys(names).filter((id) =>
    crossings.some((c) => c.fromPerson === id || c.toPerson === id),
  );
  const pair = new Map<string, number>();
  for (const c of crossings)
    pair.set(
      `${c.fromPerson}|${c.toPerson}`,
      (pair.get(`${c.fromPerson}|${c.toPerson}`) ?? 0) + c.amount,
    );
  const given = (p: string) => people.reduce((a, q) => a + (pair.get(`${p}|${q}`) ?? 0), 0);
  const received = (p: string) => people.reduce((a, q) => a + (pair.get(`${q}|${p}`) ?? 0), 0);
  // the years table's columns: each direction, largest first
  const dirTotal = (d: string) => [...byYear.values()].reduce((a, m) => a + (m.get(d) ?? 0), 0);
  const dirsBySize = [...dirs].sort((a, b) => dirTotal(b) - dirTotal(a));
  const yearTotal = (fy: string) => [...byYear.get(fy)!.values()].reduce((a, v) => a + v, 0);
  const grand = dirsBySize.reduce((a, d) => a + dirTotal(d), 0);

  return (
    <>
      <section className="card" aria-labelledby="tr-s">
        <h2 id="tr-s">Where the money came from</h2>
        <p className="muted small">
          Every bank statement line is followed in date order. Money leaving an account takes the
          account’s mix with it, so a deposit funded through several accounts still shows the money
          from Singapore at the start of the chain. Accounts with statements on file are traced in
          full; others only through the transfers from Singapore.
        </p>
        <p className="small" data-testid="tr-remit">
          Transfers from Singapore on file: <strong>{remittances.count}</strong>,{' '}
          {formatInrCompact(remittances.amount)} · proven by a statement {remittances.proven} ·
          placed in an account {remittances.placed}.
        </p>
      </section>

      <ChainCompleteness
        c={chain}
        coverage={chainCoverage(
          chain.chain,
          (id) => holdings.find((h) => h.id === id)?.kind ?? null,
        )}
        {...(sample ? {} : { exportHref: '/trail/export' })}
        answerHref={sample ? '/demo/reconcile' : '/transactions?tab=statements'}
        importHref={sample ? '/demo/import' : '/import'}
      />

      <section className="card" aria-labelledby="tr-h">
        <h2 id="tr-h">Choose a holding</h2>
        <p className="muted small">
          {holdings.length} holdings, by bank in the order of the Accounts page. Open a bank and
          pick one to see where its money came from.
        </p>
        <div className="tr-groups" data-testid="tr-holdings">
          {groups.map((g, gi) => {
            const list = holdings.filter((h) => groupOf(h) === g).sort(byPlace);
            const accounts = list.filter((h) => h.kind === 'account');
            const deposits = list.filter((h) => h.kind === 'deposit');
            const funds = list.filter((h) => h.kind === 'fund');
            const count = [
              accounts.length
                ? `${accounts.length} account${accounts.length === 1 ? '' : 's'}`
                : '',
              deposits.length
                ? `${deposits.length} deposit${deposits.length === 1 ? '' : 's'}`
                : '',
              funds.length ? `${funds.length} fund${funds.length === 1 ? '' : 's'}` : '',
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <details
                key={g}
                className="tr-bank"
                open={selectedGroup ? selectedGroup === g : gi === 0}
              >
                <summary>
                  <strong>{g}</strong> <span className="muted small">{count}</span>
                </summary>
                {[
                  ['Accounts', accounts],
                  ['Deposits', deposits],
                  ['Funds', funds],
                ].map(([title, hs]) =>
                  (hs as typeof holdings).length ? (
                    <div key={title as string} className="tr-kind">
                      {g !== 'Funds' && <h3 className="tr-kind-h">{title as string}</h3>}
                      <ul className="tr-tiles plain">
                        {(hs as typeof holdings).map((h) => {
                          const n = shortName(labels[h.id], banks[h.id]);
                          return (
                            <li key={h.id}>
                              <Link
                                href={`${base}?h=${h.id}`}
                                aria-current={h.id === selected ? 'page' : undefined}
                                className={`tr-tile${h.id === selected ? ' on' : ''}`}
                              >
                                <PersonBadge p={styles[h.ownerId]} size={20} />
                                <span className="tr-tile-name">
                                  {n.title}
                                  <span className="muted small">
                                    {n.sub ||
                                      (h.kind === 'account'
                                        ? h.statements
                                          ? 'statements on file'
                                          : 'transfers only'
                                        : '')}
                                  </span>
                                </span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null,
                )}
              </details>
            );
          })}
        </div>
      </section>

      {t && (
        <section className="card" aria-labelledby="tr-one" data-testid="tr-one">
          <h2 id="tr-one">{labels[t.assetId] ?? 'This holding'}</h2>
          {!hasChain && (
            <p className="muted small">
              {
                {
                  deposit: 'What the money that booked it was made of.',
                  fund: 'What the money that bought it is made of, less what its sales took back.',
                  account: 'What its balance is made of today.',
                }[holdings.find((h) => h.id === t.assetId)?.kind ?? 'account']
              }
            </p>
          )}
          {hasChain ? (
            <HoldingChain
              c={chain}
              assetId={t.assetId}
              kind={holdings.find((h) => h.id === t.assetId)?.kind ?? 'account'}
            />
          ) : (
            <Makeup parts={t.parts} labels={labels} names={names} />
          )}
          <h3 className="tr-h3">Money in, newest first</h3>
          <div className="tr-scroll">
            <table className="tbl lines small">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col" className="num">
                    Amount
                  </th>
                  <th scope="col">From</th>
                  <th scope="col">Made of</th>
                </tr>
              </thead>
              <tbody>
                {t.hops
                  .filter((h) => h.amount > 0)
                  .slice(0, 60)
                  .map((h, i) => {
                    // where the line's money started, as the step-by-step trail follows it; else the trail's mix
                    const top =
                      (h.lineId && chain.chain.nodes.has(h.lineId)
                        ? startPoints(chain.chain, h.lineId)[0]
                        : undefined) ?? [...h.parts].sort((a, b) => b.amount - a.amount)[0];
                    return (
                      <tr key={i}>
                        <td>
                          {!sample && h.lineId && !h.lineId.startsWith('remit:') ? (
                            <Link href={`/asset/${t.assetId}/line/${h.lineId}`}>
                              {niceDate(h.date)}
                            </Link>
                          ) : (
                            niceDate(h.date)
                          )}
                        </td>
                        <td className="num">{signed(h.amount)}</td>
                        <td>
                          {h.from && labels[h.from] ? (
                            sample ? (
                              labels[h.from]
                            ) : (
                              <Link href={`${base}?h=${h.from}`}>{labels[h.from]}</Link>
                            )
                          ) : (
                            <span className="muted">{h.narration.slice(0, 40) || '—'}</span>
                          )}
                        </td>
                        <td className="small">
                          {top
                            ? `${ORIGIN_LABEL[top.kind]} ${formatPct(top.amount / h.amount, 0)}`
                            : '—'}
                          {h.parts.length > 1 ? ' and more' : ''}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card" aria-labelledby="tr-x">
        <h2 id="tr-x">Money moved between you</h2>
        <p className="muted small">
          Money that left one person’s account and reached another’s, by financial year. What each
          of you held before{' '}
          {data.ownershipFrom ? niceDate(data.ownershipFrom) : 'the day set in Settings'} counts as
          theirs; from then on, money moved between you is listed below for clubbing.
        </p>
        {byYear.size === 0 ? (
          <p className="small">None found in the statements on file.</p>
        ) : (
          <>
            <h3 className="tr-h3">Who gave whom, in all</h3>
            <p className="muted small">
              Read across: what the person on the left sent to each of the others. The last column
              is all they sent; the last row is all each one received.
            </p>
            <div className="tr-scroll">
              <table className="tbl lines small tr-matrix" data-testid="tr-matrix">
                <thead>
                  <tr>
                    <th scope="col">From ↓ To →</th>
                    {people.map((q) => (
                      <th key={q} scope="col" className="num">
                        <PersonBadge p={styles[q]} name size={18} />
                      </th>
                    ))}
                    <th scope="col" className="num">
                      Sent in all
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {people.map((p) => (
                    <tr key={p}>
                      <th scope="row">
                        <PersonBadge p={styles[p]} name size={18} />
                      </th>
                      {people.map((q) => {
                        const v = pair.get(`${p}|${q}`) ?? 0;
                        return (
                          <td key={q} className={`num${p === q ? ' tr-self' : ''}`}>
                            {p === q ? '' : v ? formatInrCompact(v) : '–'}
                          </td>
                        );
                      })}
                      <td className="num">
                        <strong>{formatInrCompact(given(p))}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Received in all</th>
                    {people.map((q) => (
                      <td key={q} className="num">
                        <strong>{formatInrCompact(received(q))}</strong>
                      </td>
                    ))}
                    <td className="num">
                      <strong>{formatInrCompact(grand)}</strong>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <h3 className="tr-h3">By financial year</h3>
            <div className="tr-scroll">
              <table className="tbl lines small tr-years" data-testid="tr-years">
                <thead>
                  <tr>
                    <th scope="col">Year</th>
                    {dirsBySize.map((d) => {
                      const [from, to] = d.split(' → ');
                      return (
                        <th key={d} scope="col" className="num tr-dir">
                          <span>{from}</span>
                          <span className="muted">→ {to}</span>
                        </th>
                      );
                    })}
                    <th scope="col" className="num">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {[...byYear.keys()]
                    .sort()
                    .reverse()
                    .map((fy) => (
                      <tr key={fy}>
                        <th scope="row" className="tr-fy">
                          {fy}
                        </th>
                        {dirsBySize.map((d) => (
                          <td key={d} className="num">
                            {byYear.get(fy)!.get(d)
                              ? formatInrCompact(byYear.get(fy)!.get(d)!)
                              : '–'}
                          </td>
                        ))}
                        <td className="num">
                          <strong>{formatInrCompact(yearTotal(fy))}</strong>
                        </td>
                      </tr>
                    ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">TOTAL</th>
                    {dirsBySize.map((d) => (
                      <td key={d} className="num">
                        <strong>{formatInrCompact(dirTotal(d))}</strong>
                      </td>
                    ))}
                    <td className="num">
                      <strong>{formatInrCompact(grand)}</strong>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
        <h3 className="tr-h3">
          Since {data.ownershipFrom ? niceDate(data.ownershipFrom) : 'tracking starts'}: for
          clubbing
        </h3>
        {!data.ownershipFrom ? (
          <p className="small">
            Set the day to start counting in{' '}
            <Link href={sample ? '/demo/settings?tab=rules#trail' : '/settings?tab=rules#trail'}>
              Settings
            </Link>
            .
          </p>
        ) : since.length === 0 ? (
          <p className="small" data-testid="tr-since">
            Nothing has moved between you since then.
          </p>
        ) : (
          <ul className="plain small" data-testid="tr-since">
            {since.slice(0, 40).map((c, i) => (
              <li key={i}>
                {niceDate(c.date)} · {names[c.fromPerson]} → {names[c.toPerson]} ·{' '}
                {formatInr(Math.round(c.amount))} into {labels[c.assetId] ?? 'a holding'}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="tr-c">
        <h2 id="tr-c">Income to count in the giver’s hands (clubbing)</h2>
        <p className="muted small">
          Interest earned, and fund sales made, on money one of you gave the other since{' '}
          {data.ownershipFrom ? niceDate(data.ownershipFrom) : 'the day set in Settings'}. The
          income is in the receiver’s name but counts in the giver’s income for tax. For a fund sale
          the figure is the share of the sale made from the giver’s money; the profit on that share
          is theirs.
        </p>
        {!data.ownershipFrom ? (
          <p className="small">
            Nothing is counted until the day is set in{' '}
            <Link href={sample ? '/demo/settings?tab=rules#trail' : '/settings?tab=rules#trail'}>
              Settings
            </Link>
            .
          </p>
        ) : clubRows.size === 0 ? (
          <p className="small" data-testid="tr-club">
            No income has been earned on the other person’s money since then.
          </p>
        ) : (
          <div className="tr-scroll">
            <table className="tbl lines small" data-testid="tr-club">
              <thead>
                <tr>
                  <th scope="col">Year</th>
                  <th scope="col">Counts as whose income</th>
                  {(Object.keys(CLUB_LABEL) as Clubbed['kind'][]).map((k) => (
                    <th key={k} scope="col" className="num">
                      {CLUB_LABEL[k]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...clubRows]
                  .sort((a, b) => b[0].localeCompare(a[0]))
                  .map(([k, r]) => {
                    const [fy, person, holder] = k.split('|') as [string, string, string];
                    return (
                      <tr key={k}>
                        <th scope="row">{fy}</th>
                        <td>
                          {names[person] ?? 'Someone'}{' '}
                          <span className="muted">(in {names[holder] ?? 'someone'}’s name)</span>
                        </td>
                        {(Object.keys(CLUB_LABEL) as Clubbed['kind'][]).map((c) => (
                          <td key={c} className="num">
                            {r[c] > 0.5 ? formatInr(Math.round(r[c])) : '–'}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
