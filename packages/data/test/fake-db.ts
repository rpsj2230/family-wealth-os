import type { SupabaseClient } from '@supabase/supabase-js';

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

/**
 * A small in-memory stand-in for the Supabase client: just the calls the rate sync makes (select, insert, update and delete with
 * eq / in / like / order / limit). Rows are plain objects per table. Not a database: it exists so the sync logic can be tested
 * without one.
 */
export function fakeDb(
  seed: Record<string, Row[]> = {},
  /** what each database function answers (rpc), by name; every call is logged */
  rpcs: Record<string, (args: Row) => unknown> = {},
) {
  const tables: Record<string, Row[]> = Object.fromEntries(
    Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))]),
  );
  let seq = 0;
  const log: { table: string; op: string; value?: unknown }[] = [];
  const rows = (t: string) => (tables[t] ??= []);

  class Query implements PromiseLike<{ data: Row[] | null; error: null }> {
    private filters: Filter[] = [];
    private cap = Infinity;
    private skip = 0;
    private op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
    private conflict: { cols: string[]; ignore: boolean } | null = null;
    private payload: unknown;
    constructor(private readonly table: string) {}
    /** after an insert, update or delete: return the rows it wrote (as `.select()` does there) */
    private returning = false;
    select() {
      if (this.op !== 'select') this.returning = true;
      return this;
    }
    insert(v: Row | Row[]) {
      this.op = 'insert';
      this.payload = v;
      return this;
    }
    upsert(v: Row | Row[], o: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
      this.op = 'upsert';
      this.payload = v;
      this.conflict = {
        cols: (o.onConflict ?? 'id').split(',').map((c) => c.trim()),
        ignore: !!o.ignoreDuplicates,
      };
      return this;
    }
    update(v: Row) {
      this.op = 'update';
      this.payload = v;
      return this;
    }
    delete() {
      this.op = 'delete';
      return this;
    }
    eq(col: string, val: unknown) {
      this.filters.push((r) => r[col] === val);
      return this;
    }
    in(col: string, vals: unknown[]) {
      this.filters.push((r) => vals.includes(r[col]));
      return this;
    }
    like(col: string, pattern: string) {
      const re = new RegExp(
        `^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`,
      );
      this.filters.push((r) => typeof r[col] === 'string' && re.test(r[col] as string));
      return this;
    }
    neq(col: string, val: unknown) {
      this.filters.push((r) => r[col] !== val);
      return this;
    }
    lte(col: string, val: unknown) {
      this.filters.push((r) => String(r[col]) <= String(val));
      return this;
    }
    gte(col: string, val: unknown) {
      this.filters.push((r) => String(r[col]) >= String(val));
      return this;
    }
    gt(col: string, val: unknown) {
      this.filters.push((r) => String(r[col]) > String(val));
      return this;
    }
    /** `is(col, null)`: the column is empty */
    is(col: string, val: null) {
      this.filters.push((r) => (r[col] ?? null) === val);
      return this;
    }
    private sorts: { col: string; asc: boolean }[] = [];
    /** sorted as the database sorts (several calls: the first decides, the next break ties) */
    order(col: string, o: { ascending?: boolean } = {}) {
      this.sorts.push({ col, asc: o.ascending !== false });
      return this;
    }
    limit(n: number) {
      this.cap = n;
      return this;
    }
    range(from: number, to: number) {
      this.skip = from;
      this.cap = to - from + 1;
      return this;
    }
    private run(): { data: Row[] | null; error: null } {
      const t = rows(this.table);
      const hit = () => t.filter((r) => this.filters.every((f) => f(r)));
      log.push({ table: this.table, op: this.op, value: this.payload });
      if (this.op === 'insert') {
        const add = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
        const made = add.map((r) => ({ id: `${this.table}-${++seq}`, ...r }));
        t.push(...made);
        return { data: made.map((r) => ({ ...r })), error: null };
      }
      if (this.op === 'upsert') {
        const add = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
        const made: Row[] = [];
        for (const r of add) {
          const same = t.find((x) => this.conflict!.cols.every((c) => x[c] === r[c]));
          if (same) {
            if (!this.conflict!.ignore) Object.assign(same, r);
            continue;
          }
          const n = { id: `${this.table}-${++seq}`, ...r };
          t.push(n);
          made.push({ ...n });
        }
        return { data: made, error: null };
      }
      if (this.op === 'update') {
        const changed = hit();
        for (const r of changed) Object.assign(r, this.payload as Row);
        return { data: this.returning ? changed.map((r) => ({ ...r })) : null, error: null };
      }
      if (this.op === 'delete') {
        const gone = new Set(hit());
        tables[this.table] = t.filter((r) => !gone.has(r));
        return { data: [...gone], error: null };
      }
      const cmp = (a: Row, b: Row) => {
        for (const s of this.sorts) {
          const x = a[s.col] as string | number;
          const y = b[s.col] as string | number;
          if (x !== y) return (x < y ? -1 : 1) * (s.asc ? 1 : -1);
        }
        return 0;
      };
      return {
        data: (this.sorts.length ? hit().sort(cmp) : hit())
          .slice(this.skip, this.skip + this.cap)
          .map((r) => ({ ...r })),
        error: null,
      };
    }
    /** the first row, or null (maybeSingle); single is the same here */
    maybeSingle(): PromiseLike<{ data: Row | null; error: null }> {
      return Promise.resolve(this.run()).then((r) => ({ data: r.data?.[0] ?? null, error: null }));
    }
    single(): PromiseLike<{ data: Row | null; error: null }> {
      return this.maybeSingle();
    }
    then<A, B>(
      ok?: ((v: { data: Row[] | null; error: null }) => A | PromiseLike<A>) | null,
      bad?: ((e: unknown) => B | PromiseLike<B>) | null,
    ) {
      return Promise.resolve(this.run()).then(ok, bad);
    }
  }

  const calls: { name: string; args: Row }[] = [];
  const db = {
    from: (t: string) => new Query(t),
    rpc: (name: string, args: Row) => {
      calls.push({ name, args });
      const fn = rpcs[name];
      return Promise.resolve(
        fn
          ? { data: fn(args), error: null }
          : { data: null, error: { message: `no function ${name}` } },
      );
    },
  } as unknown as SupabaseClient;
  return { db, tables, rows, log, calls };
}
