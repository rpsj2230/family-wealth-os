#!/usr/bin/env node
/* eslint-disable no-console -- a command-line tool: its output is the point */
// Makes the template (the clean copy for another household) from the files tracked on the checked-out commit.
//   node scripts/template/build.mjs <out-dir>
// <out-dir> must be new, empty, or a template made by this script before; it is emptied first. Prints counts only, never file text.
// It also writes supabase/empty-database.sql: every migration in one file that sets up a new database and updates one later.
import fs from 'node:fs';
import path from 'node:path';
import { EXCLUDE, INCLUDE, REPLACE, TRANSFORM } from './config.mjs';
import { ROOT, isText, namePatterns, swapNames, trackedFiles, walk } from './lib.mjs';

const OVERLAY = path.join(ROOT, 'scripts/template/files');

function prepare(out) {
  if (fs.existsSync(out)) {
    const entries = fs.readdirSync(out);
    const ours =
      fs.existsSync(path.join(out, 'DEPLOY.md')) &&
      fs.existsSync(path.join(out, 'supabase/empty-database.sql'));
    if (entries.length && !ours) {
      console.error(
        `Refused: ${out} is not empty and is not a template made by this script. Give a new folder.`,
      );
      process.exit(2);
    }
    fs.rmSync(out, { recursive: true, force: true });
  }
  fs.mkdirSync(out, { recursive: true });
}

const wanted = (file) =>
  INCLUDE.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p)) &&
  !EXCLUDE.some((re) => re.test(file));

function clean(file, text, tally, names) {
  let out = text;
  REPLACE.forEach((rule, i) => {
    if (rule.in && !rule.in.test(file)) return;
    const before = out;
    out =
      typeof rule.from === 'string'
        ? out.split(rule.from).join(rule.to)
        : out.replace(rule.from, () => rule.to);
    if (out !== before) tally.rules[i] = (tally.rules[i] ?? 0) + 1;
  });
  const swapped = swapNames(out, names);
  tally.names += swapped.count;
  out = swapped.text;
  if (TRANSFORM[file]) out = TRANSFORM[file](out);
  return out;
}

/**
 * Every migration in one SQL file. Each one runs only when the database has not had it yet (it is recorded in
 * supabase_migrations.schema_migrations, the table the Supabase command line uses too), so the same file sets up a new database
 * and later brings it up to date. One run is one transaction: if any part fails, nothing changes.
 */
export function emptyDatabase(migrationsDir) {
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
  if (!files.length) throw new Error('no migrations found');
  const newest = files[files.length - 1].split('_')[0];
  const parts = [
    `-- Family Wealth OS: the empty database. Every table, rule and function the app needs, and no data.
--
-- A new database:      Supabase → SQL Editor → New query → paste this whole file → Run.
-- After an update:     run the same file again. Only the changes the database does not have yet are made; the rest is skipped.
-- Is it up to date?    select max(version) from supabase_migrations.schema_migrations;   must show ${newest}
--
-- Made from supabase/migrations (${files.length} files, newest ${newest}) on every update of the template. Do not edit it by hand.
-- If a part fails, the error names it and that part changes nothing (in the SQL Editor, the whole run is undone).

create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text not null primary key);
alter table supabase_migrations.schema_migrations add column if not exists statements text[];
alter table supabase_migrations.schema_migrations add column if not exists name text;
`,
  ];
  for (const f of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, f), 'utf8');
    if (/\$fwos_(sql|step)\$/.test(sql)) throw new Error(`${f} uses a quoting tag this file needs`);
    const version = f.split('_')[0];
    const name = f.slice(version.length + 1, -4);
    parts.push(`
-- ${f}
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '${version}') then return; end if;
  raise notice 'applying ${f}';
  execute $fwos_sql$
${sql.trimEnd()}
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values ('${version}', '${name}');
end
$fwos_step$;
`);
  }
  return { sql: parts.join(''), count: files.length, newest };
}

function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.error('usage: node scripts/template/build.mjs <out-dir>');
    process.exit(2);
  }
  const out = path.resolve(arg);
  if (out === ROOT || out.startsWith(ROOT + path.sep)) {
    console.error('Refused: the template must be made outside this repository.');
    process.exit(2);
  }
  prepare(out);
  const names = namePatterns();
  const tally = { files: 0, changed: 0, names: 0, rules: {} };
  const seen = new Set();
  for (const { file, mode } of trackedFiles()) {
    if (!wanted(file)) continue;
    INCLUDE.forEach((p) => {
      if (p.endsWith('/') ? file.startsWith(p) : file === p) seen.add(p);
    });
    if (mode === '120000') continue; // no symbolic links in the template
    const src = path.join(ROOT, file);
    if (!fs.existsSync(src)) continue; // deleted in the working tree
    const dest = path.join(out, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const buf = fs.readFileSync(src);
    if (isText(buf)) {
      const text = buf.toString('utf8');
      const cleaned = clean(file, text, tally, names);
      if (cleaned !== text) tally.changed += 1;
      fs.writeFileSync(dest, cleaned);
    } else {
      fs.writeFileSync(dest, buf);
    }
    if (mode === '100755') fs.chmodSync(dest, 0o755);
    tally.files += 1;
  }
  // the template's own files (README, DEPLOY guide, neutral logo) last, over anything of the same name
  let overlaid = 0;
  for (const rel of walk(OVERLAY)) {
    const dest = path.join(out, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(OVERLAY, rel), dest);
    overlaid += 1;
  }
  const db = emptyDatabase(path.join(out, 'supabase/migrations'));
  fs.writeFileSync(path.join(out, 'supabase/empty-database.sql'), db.sql);

  const missing = INCLUDE.filter((p) => !seen.has(p));
  const rules = Object.entries(tally.rules)
    .map(([i, n]) => `#${i}:${n}`)
    .join(' ');
  console.log(
    `Template: ${tally.files} files from main (${tally.changed} cleaned: ${tally.names} names swapped; rules ${rules || 'none'}), ` +
      `${overlaid} template files, empty database from ${db.count} migrations (newest ${db.newest}).`,
  );
  if (missing.length) {
    console.log(`Not on main any more, so not copied: ${missing.join(', ')}`);
  }
}

main();
