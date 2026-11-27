import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { listMigrations, migrationStep, upgradeSql } from '../../../scripts/db/migrations.mjs';
import { clean, decide, fromUrl, poolerCandidates, projectRef } from './db-update.mjs';

const REF = 'abcdefghijklmnopqrst';

describe('when the database update runs', () => {
  it('only on a production build on Vercel with a database login', () => {
    expect(decide({}).run).toBe(false);
    expect(decide({ VERCEL_ENV: 'preview', SUPABASE_DB_PASSWORD: 'x' })).toMatchObject({
      run: false,
      why: expect.stringContaining('VERCEL_ENV=preview'),
    });
    expect(decide({ VERCEL_ENV: 'production' })).toMatchObject({
      run: false,
      why: expect.stringContaining('SUPABASE_DB_PASSWORD'),
    });
    expect(decide({ VERCEL_ENV: 'production', SUPABASE_DB_PASSWORD: 'x' }).run).toBe(true);
    expect(decide({ VERCEL_ENV: 'production', SUPABASE_DB_URL: 'postgresql://a' }).run).toBe(true);
  });
  it('DB_UPDATE=off always skips; DB_UPDATE=on runs outside a production build', () => {
    expect(
      decide({ VERCEL_ENV: 'production', SUPABASE_DB_PASSWORD: 'x', DB_UPDATE: 'off' }).run,
    ).toBe(false);
    expect(decide({ DB_UPDATE: 'on', SUPABASE_DB_URL: 'postgresql://a' }).run).toBe(true);
    expect(decide({ DB_UPDATE: 'on' }).run).toBe(false);
  });
});

describe('the connection', () => {
  it('reads a connection string, with an encoded password, and encrypts it', () => {
    const s = fromUrl(
      `postgresql://postgres.${REF}:p%40ss%3Aw0rd@aws-0-ap-south-1.pooler.supabase.com:5432/postgres`,
    );
    expect(s).toMatchObject({
      host: 'aws-0-ap-south-1.pooler.supabase.com',
      port: 5432,
      user: `postgres.${REF}`,
      password: 'p@ss:w0rd',
      database: 'postgres',
      ssl: { rejectUnauthorized: false },
    });
  });
  it('does not encrypt this machine or an address that says sslmode=disable', () => {
    expect(fromUrl('postgresql://postgres:pw@localhost:5432/test').ssl).toBe(false);
    expect(fromUrl('postgres://u:pw@db.internal:6543/x?sslmode=disable')).toMatchObject({
      ssl: false,
      port: 6543,
      database: 'x',
    });
  });
  it('refuses what is not a Postgres address', () => {
    expect(() => fromUrl('not a url')).toThrow(/not a connection string/);
    expect(() => fromUrl('mysql://u:p@h/db')).toThrow(/postgresql:\/\//);
  });
  it('finds the project from its Supabase address, or not at all', () => {
    expect(projectRef(`https://${REF}.supabase.co`)).toBe(REF);
    expect(projectRef(`https://${REF}.supabase.co/`)).toBe(REF);
    expect(projectRef('https://api.example.com')).toBeNull();
    expect(projectRef('')).toBeNull();
  });
  it('tries the session pooler in every region, both generations', () => {
    const c = poolerCandidates(REF, 'pw');
    expect(c).toHaveLength(34);
    expect(
      c.every((s) => s.user === `postgres.${REF}` && s.port === 5432 && s.password === 'pw'),
    ).toBe(true);
    expect(c.map((s) => s.host)).toEqual(
      expect.arrayContaining([
        'aws-0-ap-south-1.pooler.supabase.com',
        'aws-1-ap-southeast-2.pooler.supabase.com',
        'aws-1-eu-central-2.pooler.supabase.com',
      ]),
    );
  });
  it('never repeats the password or a connection string in what it prints', () => {
    expect(clean('failed for s3cret!', 's3cret!')).toBe('failed for ***');
    expect(clean('bad postgresql://u:pw@h:5432/db here', 'x')).toBe('bad postgresql://*** here');
    expect(clean(undefined, 'x')).toBe('unknown error');
  });
});

describe('the database changes as SQL', () => {
  const dir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../supabase/migrations',
  );
  it('lists every migration once, oldest first', () => {
    const all = listMigrations(dir);
    expect(all.length).toBeGreaterThan(70);
    const versions = all.map((m) => m.version);
    expect(new Set(versions).size).toBe(versions.length);
    expect([...versions].sort()).toEqual(versions);
    expect(all[0]).toMatchObject({ version: '20261025000001', name: 'core' });
  });
  it('wraps each change so it runs once and records itself', () => {
    const sql = migrationStep({ file: "1_it's.sql", version: '1', name: "it's", sql: 'select 1;' });
    expect(sql).toContain("where version = '1') then return;");
    expect(sql).toContain("values ('1', 'it''s')");
    expect(sql).toContain('execute $fwos_sql$\nselect 1;\n$fwos_sql$;');
    expect(upgradeSql([])).toContain(
      'create table if not exists supabase_migrations.schema_migrations',
    );
  });
  it('refuses a migration that uses its own quoting tag', () => {
    expect(() =>
      migrationStep({ file: 'x.sql', version: '1', name: 'x', sql: '$fwos_sql$' }),
    ).toThrow(/quoting tag/);
  });
});
