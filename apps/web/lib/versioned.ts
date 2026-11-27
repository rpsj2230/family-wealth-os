import { cache } from 'react';
import { loadContext } from './data';

/**
 * Keeps what a page read and worked out, and reuses it on the next view, tab or person filter for as long as nothing in the database
 * has changed. The database moves one number (data_version, migration 20261103000600) after every write by anyone or any job, so a view
 * costs one tiny request when nothing changed and reads everything afresh as soon as anything did: what is shown is always what is on
 * file.
 *
 * Kept per signed-in person (what one may read is never handed to another), per day (figures move with the date), in this server's
 * memory only, for a few minutes at most and for a handful of entries. A result that was being worked out while the number moved is
 * not kept. Without the number (an older database), nothing is kept and every view reads afresh, as before.
 */

interface Entry {
  version: string;
  at: number;
  value: Promise<unknown>;
}

const store = new Map<string, Entry>();
/** entries kept, newest used last */
const MAX_ENTRIES = 40;
/** the longest anything is kept, whatever the number says */
const MAX_AGE_MS = 10 * 60_000;

type Supabase = Awaited<ReturnType<typeof loadContext>>['supabase'];

async function readVersion(supabase: Supabase): Promise<string | null> {
  try {
    const { data, error } = await supabase.rpc('data_version');
    return error || data === null || data === undefined ? null : String(data);
  } catch {
    return null;
  }
}

/** The number, once per page view. */
const versionNow = cache(async function versionNow(): Promise<string | null> {
  const { supabase } = await loadContext();
  return readVersion(supabase);
});

const log = (name: string, how: 'reused' | 'read', ms: number) => {
  // one line per loader and view, so the server's logs show what is slow; never any data
  if (process.env.NODE_ENV === 'production')
    // eslint-disable-next-line no-console -- a timing line for the server's logs
    console.info(`[page-data] ${name} ${how} ${Math.round(ms)} ms`);
};

/**
 * `load` once per data version: the same name and parts (the person shown, a period, …) reuse the result while the database is
 * unchanged. `parts` must hold everything the result depends on besides the database, the person signed in and the day.
 */
export async function versioned<T>(
  name: string,
  parts: readonly unknown[],
  load: () => Promise<T>,
): Promise<T> {
  const t0 = performance.now();
  // outside a signed-in page view (the daily summary job, a script) there is no person to keep it for: read afresh
  let version: string | null;
  let ctx: Awaited<ReturnType<typeof loadContext>>;
  try {
    [version, ctx] = await Promise.all([versionNow(), loadContext()]);
  } catch {
    return load();
  }
  if (!version) return load();
  const day = new Date().toISOString().slice(0, 10);
  const key = `${name}|${ctx.userId}|${day}|${JSON.stringify(parts)}`;
  const hit = store.get(key);
  if (hit && hit.version === version && Date.now() - hit.at < MAX_AGE_MS) {
    store.delete(key);
    store.set(key, hit);
    const v = (await hit.value) as T;
    log(name, 'reused', performance.now() - t0);
    return v;
  }
  const entry: Entry = { version, at: Date.now(), value: load() };
  store.set(key, entry);
  while (store.size > MAX_ENTRIES) store.delete(store.keys().next().value!);
  try {
    const v = (await entry.value) as T;
    log(name, 'read', performance.now() - t0);
    // something was written while this was being read: it may be half old, so it is not kept for the next view
    const after = await readVersion(ctx.supabase);
    if (after !== version && store.get(key) === entry) store.delete(key);
    return v;
  } catch (e) {
    if (store.get(key) === entry) store.delete(key);
    throw e;
  }
}

/** For tests: forget everything kept. */
export function forgetPageData() {
  store.clear();
}
