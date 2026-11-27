// The database changes in supabase/migrations, as SQL that applies only what a database does not have yet. Each change runs once
// and is recorded in supabase_migrations.schema_migrations, the table the Supabase command line uses, so both see one history.
// Used by the template build (supabase/empty-database.sql) and by the database update before each production build of the site
// (apps/web/scripts/db-update.mjs). No dependencies.
import fs from 'node:fs';
import path from 'node:path';

/** Every migration file, oldest first: its version (the number before "_"), name and SQL. */
export function listMigrations(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const version = file.split('_')[0];
      const name = file.slice(version.length + 1, -4);
      return { file, version, name, sql: fs.readFileSync(path.join(dir, file), 'utf8') };
    });
}

/** The history table, made the way the Supabase command line makes it (it adds the same columns when it finds the table). */
export const HISTORY_SQL = `create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text not null primary key);
alter table supabase_migrations.schema_migrations add column if not exists statements text[];
alter table supabase_migrations.schema_migrations add column if not exists name text;
`;

const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** One change, wrapped so it runs only when the database has not had it yet, and records itself when it runs. */
export function migrationStep(m) {
  if (/\$fwos_(sql|step)\$/.test(m.sql))
    throw new Error(`${m.file} uses a quoting tag this file needs`);
  return `
-- ${m.file}
do $fwos_step$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = ${quote(m.version)}) then return; end if;
  raise notice 'applying ${m.file.replace(/'/g, "''")}';
  execute $fwos_sql$
${m.sql.trimEnd()}
$fwos_sql$;
  insert into supabase_migrations.schema_migrations (version, name) values (${quote(m.version)}, ${quote(m.name)});
end
$fwos_step$;
`;
}

/** The SQL that brings a database up to date with these changes: the history table, then each change in order. */
export const upgradeSql = (migrations) => HISTORY_SQL + migrations.map(migrationStep).join('');
