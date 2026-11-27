/* eslint-disable no-console */
/**
 * Read-only: why net worth moved since a snapshot. Compares the latest stored daily snapshots (total and by kind of holding) with net
 * worth worked out now by the same engine, and lists what changed in the records since a time (SINCE, default the start of today UTC):
 * holdings whose status changed (merged, closed, …), readings added or set aside, loans and their repayments, deposit terms. The log
 * shows totals by kind only; the detail (holding names and amounts) goes to the file OUT, kept one day as the run's artifact.
 */
import { writeFileSync } from 'node:fs';
import { loadPortfolioData } from '@fwos/data';
import { connectDb, householdId, must } from './shared';

async function main() {
  const db = connectDb();
  const hh = await householdId(db);
  const since = process.env.SINCE || `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;
  const [snaps, loaded, audit, assets] = await Promise.all([
    db
      .from('snapshots')
      .select('taken_on, total, by_type, created_at, source')
      .eq('household_id', hh)
      .order('taken_on', { ascending: false })
      .limit(3),
    loadPortfolioData(db, { householdId: hh }),
    db
      .from('audit_events')
      .select('table_name, row_id, action, before, after, at')
      .eq('household_id', hh)
      .gte('at', since)
      .order('at'),
    db
      .from('assets')
      .select('id, type, nickname, label, status, identifier_last4, owner_id, institution_id')
      .eq('household_id', hh),
  ]);
  const ownersR = must(
    await db.from('owners').select('id, display_name').eq('household_id', hh),
    'owners',
  ) as {
    id: string;
    display_name: string;
  }[];
  const instR = must(
    await db.from('institutions').select('id, name').eq('household_id', hh),
    'institutions',
  ) as {
    id: string;
    name: string;
  }[];
  const ownerName = new Map(ownersR.map((o) => [o.id, o.display_name]));
  const instName = new Map(instR.map((i) => [i.id, i.name]));
  // the large bank lines since then: where money that left an account went (detail file only)
  const lines = must(
    await db
      .from('statement_lines')
      .select('asset_id, txn_on, amount, balance, narration')
      .eq('household_id', hh)
      .gte('txn_on', since.slice(0, 10))
      .or('amount.gte.100000,amount.lte.-100000')
      .order('txn_on'),
    'lines',
  ) as {
    asset_id: string;
    txn_on: string;
    amount: number;
    balance: number | null;
    narration: string;
  }[];
  const snapRows = must(snaps, 'snapshots') as {
    taken_on: string;
    total: number;
    by_type: Record<string, number>;
    created_at: string;
    source: string;
  }[];
  const events = must(audit, 'audit') as {
    table_name: string;
    row_id: string | null;
    action: string;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
    at: string;
  }[];
  const nameOf = new Map(
    (
      must(assets, 'assets') as unknown as {
        id: string;
        type: string;
        nickname: string;
        label: string | null;
        identifier_last4: string | null;
        owner_id: string;
        institution_id: string | null;
      }[]
    ).map((a) => [
      a.id,
      `${a.type}: ${instName.get(a.institution_id ?? '') ?? ''} ${a.label || a.nickname}${a.identifier_last4 ? ` …${a.identifier_last4}` : ''} (${ownerName.get(a.owner_id) ?? ''})`,
    ]),
  );
  const now = loaded.portfolio.netWorth;
  const L = (n: number) => `${(n / 1e5).toFixed(2)} L`;
  console.log(`Net worth now: ${L(now.total)}`);
  for (const s of snapRows)
    console.log(
      `Snapshot ${s.taken_on} (${s.source}, saved ${s.created_at.slice(0, 16)}): ${L(Number(s.total))}`,
    );
  const base = snapRows[0];
  const byType: Record<string, { then: number; now: number }> = {};
  if (base) {
    for (const [k, v] of Object.entries(base.by_type ?? {}))
      byType[k] = { then: Number(v), now: 0 };
    for (const [k, v] of Object.entries(now.byType))
      byType[k] = { then: byType[k]?.then ?? 0, now: Number(v) };
    console.log(`Change by kind since snapshot ${base.taken_on}:`);
    for (const [k, v] of Object.entries(byType).sort(
      (a, b) => Math.abs(b[1].now - b[1].then) - Math.abs(a[1].now - a[1].then),
    ))
      if (Math.abs(v.now - v.then) >= 1) console.log(`  ${k}: ${L(v.now - v.then)}`);
  }
  // what changed in the records
  const counts = new Map<string, number>();
  for (const e of events)
    counts.set(`${e.table_name} ${e.action}`, (counts.get(`${e.table_name} ${e.action}`) ?? 0) + 1);
  console.log(`Record changes since ${since}:`);
  for (const [k, n] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${n}`);
  const keep = new Set([
    'assets',
    'observations',
    'fixed_deposits',
    'receivables',
    'receivable_payments',
    'mf_positions',
  ]);
  const detail = events
    .filter((e) => keep.has(e.table_name))
    .map((e) => {
      const assetId = (e.after?.asset_id ??
        e.before?.asset_id ??
        (e.table_name === 'assets' ? e.row_id : null)) as string | null;
      const pick = (r: Record<string, unknown> | null) =>
        r &&
        Object.fromEntries(
          Object.entries(r).filter(([k]) =>
            [
              'status',
              'amount',
              'as_of',
              'superseded_by',
              'source',
              'principal',
              'rate',
              'maturity_on',
              'lent',
              'paid_on',
              'note',
              'notes',
              'units',
              'invested',
            ].includes(k),
          ),
        );
      return {
        at: e.at,
        table: e.table_name,
        action: e.action,
        holding: assetId ? (nameOf.get(assetId) ?? assetId) : null,
        before: pick(e.before),
        after: pick(e.after),
      };
    });
  writeFileSync(
    process.env.OUT || 'nw-diff.json',
    JSON.stringify(
      {
        since,
        now: { total: now.total, byType: now.byType },
        snapshots: snapRows,
        byType,
        detail,
        lines: lines.map((l) => ({ ...l, holding: nameOf.get(l.asset_id) ?? l.asset_id })),
      },
      null,
      1,
    ),
  );
  console.log(`Detail: ${detail.length} changes written to the artifact (kept one day).`);
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exit(1);
});
