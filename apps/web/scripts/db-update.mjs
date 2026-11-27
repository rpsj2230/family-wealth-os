#!/usr/bin/env node
/* eslint-disable no-console -- a build step: what it prints is the build log */
// Brings the site's database up to date before each production build: it applies the changes in supabase/migrations that the
// database does not have yet, in one transaction (all of them or none), and records them where the Supabase command line does.
// Run by `pnpm build` (package.json) before `next build`; see docs/runbooks/database-updates.md.
//
// It runs when the build is a production build on Vercel (VERCEL_ENV=production) and a database login is set:
//   SUPABASE_DB_PASSWORD  the database password; the project comes from NEXT_PUBLIC_SUPABASE_URL and the pooler is found by
//                         itself, or
//   SUPABASE_DB_URL       a full connection string (Supabase → Connect → Session pooler).
// DB_UPDATE=off skips it; DB_UPDATE=on runs it outside a production build too (a run by hand). Preview builds never run it:
// their branch may hold changes that are not on main yet.
//
// When it runs and fails (the database cannot be reached, or a change fails), the build stops. The site keeps the version
// it had, and the database is left as it was. It prints counts, file names and the pooler's region, never a password.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { listMigrations, upgradeSql } from '../../../scripts/db/migrations.mjs';

const MIGRATIONS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../supabase/migrations',
);
/** Any fixed number: two builds at once take turns instead of applying the same change twice. */
const LOCK = 7406211903;
/** Supabase's regions, for finding the project's pooler when only the password is given. */
const REGIONS = [
  'ap-south-1',
  'ap-southeast-1',
  'ap-southeast-2',
  'ap-northeast-1',
  'ap-northeast-2',
  'us-east-1',
  'us-east-2',
  'us-west-1',
  'us-west-2',
  'ca-central-1',
  'sa-east-1',
  'eu-west-1',
  'eu-west-2',
  'eu-west-3',
  'eu-central-1',
  'eu-central-2',
  'eu-north-1',
];

const say = (line) => console.log(`Database update: ${line}`);

class Stop extends Error {}

/** Whether to run, and why not when it does not. */
export function decide(env) {
  const mode = (env.DB_UPDATE ?? '').trim().toLowerCase();
  if (mode === 'off') return { run: false, why: 'off (DB_UPDATE=off).' };
  if (mode !== 'on' && env.VERCEL_ENV !== 'production')
    return {
      run: false,
      why: `skipped: not a production build on Vercel (${env.VERCEL_ENV ? `VERCEL_ENV=${env.VERCEL_ENV}` : 'not on Vercel'}).`,
    };
  if (!env.SUPABASE_DB_URL && !env.SUPABASE_DB_PASSWORD)
    return {
      run: false,
      why: 'off: set SUPABASE_DB_PASSWORD in Vercel to make each production deploy update the database.',
    };
  return { run: true };
}

/** Connection settings from a postgres:// address. Encrypted unless the address says sslmode=disable or is this machine. */
export function fromUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Stop(
      'SUPABASE_DB_URL is not a connection string (postgresql://user:password@host:5432/postgres).',
    );
  }
  if (!/^postgres(ql)?:$/.test(u.protocol))
    throw new Stop('SUPABASE_DB_URL must start with postgresql://');
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname);
  const plain = u.searchParams.get('sslmode') === 'disable' || local;
  return {
    host: u.hostname.replace(/^\[|\]$/g, ''),
    port: Number(u.port || 5432),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')) || 'postgres',
    ssl: plain ? false : { rejectUnauthorized: false },
    label: local ? 'this machine' : u.hostname,
  };
}

/** The project's reference (the first part of https://<ref>.supabase.co), or null for any other address. */
export function projectRef(supabaseUrl) {
  try {
    const host = new URL(supabaseUrl).hostname;
    const m = /^([a-z0-9]{20})\.supabase\.(co|in)$/.exec(host);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/** Every pooler the project may sit behind (session mode, port 5432: it keeps a transaction on one connection). */
export function poolerCandidates(ref, password) {
  return REGIONS.flatMap((region) =>
    [0, 1].map((n) => ({
      host: `aws-${n}-${region}.pooler.supabase.com`,
      port: 5432,
      user: `postgres.${ref}`,
      password,
      database: 'postgres',
      ssl: { rejectUnauthorized: false },
      label: `the ${region} pooler`,
    })),
  );
}

/** An error's message with the password taken out, should a library ever repeat it. */
export function clean(message, password) {
  let m = String(message ?? 'unknown error');
  if (password) m = m.split(password).join('***');
  return m.replace(/postgres(ql)?:\/\/[^\s]+/g, 'postgresql://***').slice(0, 300);
}

async function open(settings) {
  const client = new pg.Client({
    ...settings,
    connectionTimeoutMillis: 15_000,
    application_name: 'fwos-db-update',
  });
  try {
    await client.connect();
    await client.query('select 1');
    return client;
  } catch (e) {
    client.end().catch(() => {});
    throw e;
  }
}

async function connect(env) {
  if (env.SUPABASE_DB_URL) {
    const s = fromUrl(env.SUPABASE_DB_URL.trim());
    try {
      return { client: await open(s), label: s.label };
    } catch (e) {
      throw new Stop(`could not connect to ${s.label}: ${clean(e.message, s.password)}`);
    }
  }
  const password = env.SUPABASE_DB_PASSWORD;
  const ref = projectRef(env.NEXT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL ?? '');
  if (!ref)
    throw new Stop(
      'NEXT_PUBLIC_SUPABASE_URL is not a https://<project>.supabase.co address, so the database cannot be found from the ' +
        'password alone. Set SUPABASE_DB_URL instead (Supabase → Connect → Session pooler).',
    );
  // every pooler at once: the project's own answers, the others refuse within a second or two
  const tries = poolerCandidates(ref, password).map((s) =>
    open(s).then((client) => ({ client, label: s.label })),
  );
  let won;
  try {
    won = await Promise.any(tries);
  } catch (all) {
    const errors = all.errors ?? [];
    if (errors.some((e) => e.code === '28P01' || /password authentication failed/i.test(e.message)))
      throw new Stop('the database password was refused: check SUPABASE_DB_PASSWORD in Vercel.');
    if (errors.length && errors.every((e) => /tenant or user not found/i.test(e.message)))
      throw new Stop(
        'no Supabase pooler knows this project: check NEXT_PUBLIC_SUPABASE_URL, or set SUPABASE_DB_URL.',
      );
    throw new Stop(`could not reach the database: ${clean(errors[0]?.message, password)}`);
  }
  // close the other connections, should any open after the first
  for (const t of tries)
    t.then(
      ({ client }) => client !== won.client && client.end().catch(() => {}),
      () => {},
    );
  return won;
}

async function main() {
  const env = process.env;
  const go = decide(env);
  if (!go.run) {
    say(go.why);
    return;
  }
  const migrations = listMigrations(MIGRATIONS);
  if (!migrations.length) throw new Stop(`no migrations found in ${MIGRATIONS}.`);
  const started = Date.now();
  const { client, label } = await connect(env);
  let current = null;
  client.on('notice', (n) => {
    const m = /^applying (.+)$/.exec(n.message ?? '');
    if (m) {
      current = m[1];
      say(`  applying ${m[1]}`);
    }
  });
  try {
    await client.query('begin');
    await client.query("set local statement_timeout = '5min'");
    await client.query("set local lock_timeout = '30s'");
    await client.query(`select pg_advisory_xact_lock(${LOCK})`);
    const has = await client.query(
      "select to_regclass('supabase_migrations.schema_migrations') is not null as present",
    );
    const applied = new Set(
      has.rows[0].present
        ? (
            await client.query('select version from supabase_migrations.schema_migrations')
          ).rows.map((r) => r.version)
        : [],
    );
    const known = new Set(migrations.map((m) => m.version));
    const pending = migrations.filter((m) => !applied.has(m.version));
    const newer = [...applied].filter((v) => !known.has(v)).length;
    if (!pending.length) {
      await client.query('rollback');
      say(
        `up to date (${migrations.length} changes, through ${label}, ${Date.now() - started} ms).` +
          (newer
            ? ` It also has ${newer} change(s) this version does not know: a newer version made them.`
            : ''),
      );
      return;
    }
    say(
      `${pending.length} of ${migrations.length} changes to apply, through ${label}` +
        (applied.size ? '' : ' (a new database: every change)') +
        '.',
    );
    await client.query(upgradeSql(pending));
    await client.query('commit');
    say(`done: ${pending.length} change(s) applied in ${Date.now() - started} ms.`);
  } catch (e) {
    await client.query('rollback').catch(() => {});
    if (e instanceof Stop) throw e;
    throw new Stop(
      `${current ? `${current} failed` : 'the update failed'}: ${clean(e.message, env.SUPABASE_DB_PASSWORD)}. ` +
        'Nothing was changed, so the database is as it was.',
    );
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // exit at once when done: a pooler that has not answered yet must not hold the build up
  main().then(
    () => process.exit(0),
    (e) => {
      say(
        e instanceof Stop
          ? e.message
          : `failed: ${clean(e?.message, process.env.SUPABASE_DB_PASSWORD)}`,
      );
      say(
        'the build stops here, so the site keeps the version it had. Fix the cause and redeploy, or set DB_UPDATE=off to build without it.',
      );
      process.exit(1);
    },
  );
}
